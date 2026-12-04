/**
 * Connections and their activity feed. Connection settings live in ~/.agenters/connections.json (no tokens:
 * those are in the secret store as `conn:<id>:token`); the feed lives in the data dir (remote-events.json).
 * Each connection is checked on its own schedule; new events are broadcast as "remote".
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { GIT_HOSTS, readJson, redactString, writeJson, type ConnectionInfo, type GitHostKind, type RemoteEvent, type RepoPatrol, type SecretStore } from "@agenters/core";
import { BitbucketCloudHost, bitbucketInterval } from "./bitbucket.js";
import { GitHubHost } from "./github.js";
import type { FailureLog, GitHost, GitHostCredentials } from "./types.js";

interface StoredConnection {
  id: string;
  kind: GitHostKind;
  account: string;
  accountId: string;
  baseUrl: string;
  email?: string;
  repos: string[];
  createdAt: string;
  /** Per repo: report things after this time. */
  cursors: Record<string, string>;
  lastPoll?: { at: string; ok: boolean; error?: string };
  /** Local clone chosen for a repo ("owner/name" → folder), remembered for the next hand-off. */
  localPaths?: Record<string, string>;
  patrols?: Record<string, RepoPatrol>;
}

const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const MAX_EVENTS = 2000;
/** On the first check of a repo, show the last day as already-read context. */
const BACKFILL_MS = 24 * 3600_000;
/** Re-read a little before the cursor, in case clocks differ; duplicates are dropped by id. */
const OVERLAP_MS = 2 * 60_000;

export function createHost(kind: GitHostKind, creds: GitHostCredentials): GitHost {
  return kind === "github" ? new GitHubHost(creds) : new BitbucketCloudHost(creds);
}

/** "owner/name" with safe characters; "." and ".." parts would change the API path, so they're refused. */
export const isRepoName = (s: string) => REPO_RE.test(s) && s.split("/").every((p) => p !== "." && p !== "..");

export class ConnectionsService {
  private timer?: NodeJS.Timeout;
  private nextAt = new Map<string, number>();
  private polling = new Set<string>();

  constructor(
    private file: string,
    private eventsFile: string,
    private secrets: SecretStore,
    private broadcast: (type: string, data: unknown) => void,
    private log: (msg: string) => void,
    private hostFor: typeof createHost = createHost,
    private now: () => number = Date.now,
  ) {}

  /** Called with each check's new events from others (not the first backfill); automation hooks in here. */
  onFresh?: (events: RemoteEvent[]) => void;

  // ---- connections

  private readAll(): StoredConnection[] {
    return readJson<StoredConnection[]>(this.file, []);
  }

  private writeAll(list: StoredConnection[]) {
    writeJson(this.file, list);
  }

  private update(id: string, fn: (c: StoredConnection) => void) {
    const all = this.readAll();
    const c = all.find((x) => x.id === id);
    if (!c) return undefined;
    fn(c);
    this.writeAll(all);
    return c;
  }

  private info(c: StoredConnection): ConnectionInfo {
    const { cursors: _c, email: _e, localPaths: _l, ...rest } = c;
    return { ...rest, hasToken: this.secrets.get(this.account(c.id)) !== undefined };
  }

  private account(id: string) {
    return `conn:${id}:token`;
  }

  list(): ConnectionInfo[] {
    return this.readAll().map((c) => this.info(c));
  }

  get(id: string): ConnectionInfo | undefined {
    const c = this.readAll().find((x) => x.id === id);
    return c && this.info(c);
  }

  /** The host client for a saved connection (token from the secret store). */
  host(id: string): GitHost {
    const c = this.readAll().find((x) => x.id === id);
    if (!c) throw new Error("no such connection");
    const token = this.secrets.get(this.account(id));
    if (!token) throw new Error("this connection has no token; add it again");
    return this.hostFor(c.kind, { baseUrl: c.baseUrl, token, email: c.email });
  }

  /** Verify the credentials, then save. One connection per account and host. */
  async add(kind: GitHostKind, creds: { token: string; email?: string; baseUrl?: string }): Promise<ConnectionInfo> {
    const baseUrl = (creds.baseUrl?.trim() || GIT_HOSTS[kind].defaultBaseUrl).replace(/\/+$/, "");
    if (!/^https:\/\//.test(baseUrl)) throw new Error("the API address must use https://");
    const who = await this.hostFor(kind, { baseUrl, token: creds.token, email: creds.email }).verify();
    const all = this.readAll();
    const existing = all.find((c) => c.kind === kind && c.accountId === who.accountId && c.baseUrl === baseUrl);
    const id = existing?.id ?? crypto.randomBytes(6).toString("hex");
    this.secrets.set(this.account(id), creds.token);
    if (existing) Object.assign(existing, { account: who.account, email: creds.email, lastPoll: undefined });
    else all.push({ id, kind, account: who.account, accountId: who.accountId, baseUrl, email: creds.email, repos: [], createdAt: new Date().toISOString(), cursors: {} });
    this.writeAll(all);
    this.nextAt.set(id, 0);
    this.changed();
    return this.get(id)!;
  }

  setRepos(id: string, repos: string[]): ConnectionInfo | undefined {
    const clean = [...new Set(repos)].filter(isRepoName).slice(0, 50);
    const c = this.update(id, (c) => {
      c.repos = clean;
      for (const r of Object.keys(c.cursors)) if (!clean.includes(r)) delete c.cursors[r];
    });
    if (!c) return undefined;
    this.nextAt.set(id, 0); // check the new list soon
    this.changed();
    return this.info(c);
  }

  /** Set or clear one repo's auto-fix rule. Only watched repos can have one. */
  setPatrol(id: string, repo: string, rule: RepoPatrol | null): ConnectionInfo | undefined {
    const c = this.update(id, (c) => {
      if (!c.repos.includes(repo)) throw new Error(`${repo} isn't watched by this connection`);
      const rest = { ...c.patrols };
      delete rest[repo];
      c.patrols = rule ? { ...rest, [repo]: rule } : rest;
    });
    if (!c) return undefined;
    this.changed();
    return this.info(c);
  }

  patrolFor(id: string, repo: string): RepoPatrol | undefined {
    return this.readAll().find((c) => c.id === id)?.patrols?.[repo];
  }

  remove(id: string): boolean {
    const all = this.readAll();
    const next = all.filter((c) => c.id !== id);
    if (next.length === all.length) return false;
    this.writeAll(next);
    this.secrets.delete(this.account(id));
    this.writeEvents(this.readEvents().filter((e) => e.connectionId !== id));
    this.nextAt.delete(id);
    this.changed();
    return true;
  }

  private changed() {
    this.broadcast("connections", { connections: this.list() });
  }

  rememberClone(id: string, repo: string, folder: string) {
    this.update(id, (c) => void (c.localPaths = { ...c.localPaths, [repo]: folder }));
  }

  rememberedClone(id: string, repo: string): string | undefined {
    return this.readAll().find((c) => c.id === id)?.localPaths?.[repo];
  }

  // ---- activity feed

  getEvent(id: string): RemoteEvent | undefined {
    return this.readEvents().find((e) => e.id === id);
  }

  /** Record (or update) the hand-off of an event to a coding agent. */
  setHandoff(id: string, handoff: RemoteEvent["handoff"]) {
    this.updateEvent(id, (e) => Object.assign(e, { handoff, read: true, autoSkipped: undefined }));
  }

  updateEvent(id: string, fn: (e: RemoteEvent) => void) {
    const list = this.readEvents();
    const e = list.find((x) => x.id === id);
    if (!e) return;
    fn(e);
    this.writeEvents(list);
    this.broadcast("remote.read", { unread: this.unreadCount() });
  }

  /** For a failed CI event: the failed steps and the end of their log (secrets redacted), or why it couldn't be fetched. */
  async failureLog(ev: RemoteEvent): Promise<{ log?: FailureLog; logError?: string }> {
    if (ev.type !== "ci.failed") return {};
    try {
      const log = await this.host(ev.connectionId).failureLog?.(ev.repo, ev);
      return { log: log && { steps: log.steps, log: redactString(log.log) } };
    } catch (e) {
      return { logError: (e as Error).message };
    }
  }

  private readEvents(): RemoteEvent[] {
    return readJson<RemoteEvent[]>(this.eventsFile, []);
  }

  private writeEvents(list: RemoteEvent[]) {
    writeJson(this.eventsFile, list.slice(0, MAX_EVENTS), { pretty: false });
  }

  events(filter: { repo?: string; type?: string; unread?: boolean; limit?: number } = {}): RemoteEvent[] {
    return this.readEvents()
      .filter((e) => (!filter.repo || e.repo === filter.repo) && (!filter.type || e.type.startsWith(filter.type)) && (!filter.unread || !e.read))
      .slice(0, Math.min(filter.limit ?? 200, 1000));
  }

  unreadCount(): number {
    return this.readEvents().filter((e) => !e.read && !e.self).length;
  }

  markRead(ids: string[] | "all"): number {
    const list = this.readEvents();
    let n = 0;
    for (const e of list) if (!e.read && (ids === "all" || ids.includes(e.id))) (e.read = true), n++;
    if (n) this.writeEvents(list);
    this.broadcast("remote.read", { unread: this.unreadCount() });
    return n;
  }

  /** Add events not seen before (newest first). Returns the ones that were new. */
  private ingest(incoming: RemoteEvent[], read: boolean): RemoteEvent[] {
    const list = this.readEvents();
    const seen = new Set(list.map((e) => e.id));
    const fresh = incoming
      .filter((e) => !seen.has(e.id) && (seen.add(e.id), true))
      .map((e) => ({ ...e, body: e.body && redactString(e.body), read: read || e.self || undefined }));
    if (!fresh.length) return [];
    this.writeEvents([...fresh, ...list].sort((a, b) => b.at.localeCompare(a.at)));
    return fresh;
  }

  // ---- polling

  private intervalMs(c: StoredConnection) {
    return (c.kind === "bitbucket-cloud" ? bitbucketInterval(c.repos.length) : 60) * 1000;
  }

  /** Check one connection's repos now. */
  async poll(id: string): Promise<{ added: number; error?: string }> {
    if (this.polling.has(id)) return { added: 0 };
    const c = this.readAll().find((x) => x.id === id);
    if (!c) return { added: 0, error: "no such connection" };
    this.polling.add(id);
    const started = this.now();
    let added = 0;
    let error: string | undefined;
    try {
      const host = this.host(id);
      for (const repo of c.repos) {
        const cursor = c.cursors[repo];
        const since = new Date(cursor ? Date.parse(cursor) - OVERLAP_MS : started - BACKFILL_MS).toISOString();
        const events = await host.poll(repo, { connectionId: id, accountId: c.accountId, since });
        const fresh = this.ingest(events, !cursor);
        added += fresh.length;
        const notify = cursor ? fresh.filter((e) => !e.self) : [];
        if (notify.length) {
          this.broadcast("remote", { events: notify, unread: this.unreadCount() });
          this.onFresh?.(notify);
        }
        this.update(id, (x) => void (x.cursors[repo] = new Date(started).toISOString()));
      }
    } catch (e) {
      error = (e as Error).message;
      this.log(`connection ${c.kind}/${c.account}: ${error}`);
    } finally {
      this.polling.delete(id);
    }
    const updated = this.update(id, (x) => void (x.lastPoll = { at: new Date().toISOString(), ok: !error, error }));
    // Failing connections back off (5x), so a revoked token doesn't hammer the host.
    if (updated) this.nextAt.set(id, Date.now() + this.intervalMs(updated) * (error ? 5 : 1));
    this.changed();
    return { added, error };
  }

  /** Check due connections every 15s. `everyMs` 0 turns polling off (tests). */
  start(everyMs = 15_000) {
    if (!everyMs) return;
    this.timer = setInterval(() => {
      for (const c of this.readAll()) if (c.repos.length && Date.now() >= (this.nextAt.get(c.id) ?? 0)) void this.poll(c.id);
    }, everyMs);
    this.timer.unref();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
  }
}
