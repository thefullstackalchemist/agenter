import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { platform, Store, type AgentersConfig } from "@agenters/core";
import { createDaemon, type Daemon } from "../src/server.js";
import { BitbucketCloudHost, bitbucketInterval } from "../src/githost/bitbucket.js";
import { GitHubHost } from "../src/githost/github.js";
import { ConnectionsService } from "../src/githost/service.js";

type Routes = Record<string, unknown | ((req: http.IncomingMessage) => unknown)>;

/** Tiny fake API: exact path+query → JSON. Sends ETags and honours If-None-Match. */
async function fakeApi(routes: Routes, opts: { auth?: string } = {}) {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url!);
    if (opts.auth && req.headers.authorization !== opts.auth) return res.writeHead(401).end("{}");
    const route = routes[req.url!] ?? routes[req.url!.split("?")[0]!.replace(/\/(issues|pulls)\/comments$/, "/$1/comments?*")];
    if (route === undefined) return res.writeHead(404).end("{}");
    const body = JSON.stringify(typeof route === "function" ? route(req) : route);
    const etag = `"${Buffer.from(body).length}-${body.length}"`;
    if (req.headers["if-none-match"] === etag) return res.writeHead(304).end();
    res.writeHead(200, { "content-type": "application/json", etag }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, hits, close: () => server.close() };
}

const SINCE = "2026-12-01T10:00:00Z";
const me = { login: "me", id: 7 };
const bob = { login: "bob", id: 9 };

const ghRoutes = (since = SINCE): Routes => ({
  "/user": me,
  "/repos/o/r/pulls?state=open&sort=updated&direction=desc&per_page=30": [
    { number: 12, title: "Add search", updated_at: "2026-12-01T11:00:00Z", html_url: "https://github.com/o/r/pull/12", head: { ref: "feat/search", sha: "abc" }, base: { ref: "main" }, user: me, requested_reviewers: [] },
    { number: 13, title: "Fix bug", updated_at: "2026-12-01T09:00:00Z", html_url: "https://github.com/o/r/pull/13", head: { ref: "fix", sha: "def" }, base: { ref: "main" }, user: bob, requested_reviewers: [me] },
  ],
  [`/repos/o/r/issues/comments?since=${encodeURIComponent(since)}&sort=updated&direction=desc&per_page=50`]: [
    { id: 1, html_url: "https://github.com/o/r/pull/12#issuecomment-1", body: "Please rename this. token ghp_abcdefghijklmnopqrstuvwxyz0123456789", created_at: "2026-12-01T10:30:00Z", user: bob, issue_url: "https://api.github.com/repos/o/r/issues/12" },
    { id: 2, html_url: "https://github.com/o/r/issues/5#issuecomment-2", body: "an issue, not a PR", created_at: "2026-12-01T10:31:00Z", user: bob, issue_url: ".../issues/5" },
    { id: 3, html_url: "https://github.com/o/r/pull/12#issuecomment-3", body: "old comment, edited today", created_at: "2026-11-01T10:00:00Z", user: bob, issue_url: ".../issues/12" },
    { id: 4, html_url: "https://github.com/o/r/pull/12#issuecomment-4", body: "my own reply", created_at: "2026-12-01T10:40:00Z", user: me, issue_url: ".../issues/12" },
  ],
  [`/repos/o/r/pulls/comments?since=${encodeURIComponent(since)}&sort=updated&direction=desc&per_page=50`]: [
    { id: 10, html_url: "https://github.com/o/r/pull/12#discussion_r10", body: "nit: off by one", created_at: "2026-12-01T10:35:00Z", user: bob, pull_request_url: ".../pulls/12", path: "src/a.ts", line: 42 },
  ],
  "/repos/o/r/pulls/12/reviews?per_page=50": [
    { id: 20, state: "CHANGES_REQUESTED", body: "See comments", submitted_at: "2026-12-01T10:36:00Z", html_url: "u", user: bob },
    { id: 21, state: "COMMENTED", body: "", submitted_at: "2026-12-01T10:36:00Z", html_url: "u", user: bob },
  ],
  "/repos/o/r/pulls/13/reviews?per_page=50": [],
  "/repos/o/r/pulls/12": { number: 12, updated_at: "2026-12-01T11:00:00Z", mergeable: false, mergeable_state: "dirty", head: { ref: "feat/search", sha: "abc" }, base: { ref: "main" } },
  "/repos/o/r/actions/runs?per_page=20": {
    workflow_runs: [
      { id: 100, run_attempt: 1, name: "CI", status: "completed", conclusion: "failure", head_branch: "feat/search", updated_at: "2026-12-01T10:50:00Z", html_url: "https://github.com/o/r/actions/runs/100", pull_requests: [] },
      { id: 101, name: "CI", status: "completed", conclusion: "cancelled", head_branch: "x", updated_at: "2026-12-01T10:50:00Z", html_url: "u" },
      { id: 102, name: "CI", status: "in_progress", conclusion: null, head_branch: "x", updated_at: "2026-12-01T10:50:00Z", html_url: "u" },
    ],
  },
});

describe("GitHub host", () => {
  it("reports PR comments, reviews, review requests and finished CI runs; skips issues, old edits and noise", async () => {
    const api = await fakeApi(ghRoutes(), { auth: "Bearer tok" });
    const gh = new GitHubHost({ baseUrl: api.url, token: "tok" });
    expect(await gh.verify()).toEqual({ account: "me", accountId: "7" });
    const events = await gh.poll("o/r", { connectionId: "c1", accountId: "7", since: SINCE });
    const summary = events.map((e) => `${e.type}:${e.pr?.number ?? "-"}:${e.self ? "self" : e.author ?? ""}`);
    expect(summary).toEqual(["pr.review_requested:13:bob", "pr.comment:12:bob", "pr.comment:12:self", "pr.comment:12:bob", "pr.review:12:bob", "pr.conflict:12:", "ci.failed:12:"]);
    expect(events.find((e) => e.type === "pr.conflict")).toMatchObject({ id: "gh:c1:conflict:o/r#12:abc", pr: { base: "main", mine: true } });
    expect(events.find((e) => e.id === "gh:c1:rc:10")).toMatchObject({ file: { path: "src/a.ts", line: 42 }, pr: { title: "Add search", branch: "feat/search", mine: true } });
    expect(events.find((e) => e.type === "pr.review")!.body).toBe("Changes requested: See comments");
    expect(events.find((e) => e.type === "ci.failed")).toMatchObject({ ci: { name: "CI", branch: "feat/search", result: "failure" } });

    // Second identical poll: every request is conditional and answered 304 from the cache.
    const before = api.hits.length;
    await gh.poll("o/r", { connectionId: "c1", accountId: "7", since: SINCE });
    expect(api.hits.length - before).toBe(6);
    api.close();
  });

  it("explains a rejected token", async () => {
    const api = await fakeApi(ghRoutes(), { auth: "Bearer right" });
    await expect(new GitHubHost({ baseUrl: api.url, token: "wrong" }).verify()).rejects.toThrow(/rejected the token/);
    api.close();
  });
});

const bbAuth = `Basic ${Buffer.from("me@example.com:atl").toString("base64")}`;
const bbMe = { account_id: "acc-me", display_name: "Me", nickname: "me" };
const bbBob = { account_id: "acc-bob", display_name: "Bob" };
const bbRoutes: Routes = {
  "/2.0/user": bbMe,
  "/2.0/repositories?role=member&pagelen=100&sort=-updated_on": { values: [{ full_name: "ws/app", is_private: true, updated_on: "2026-12-01T00:00:00Z" }] },
  "/2.0/repositories/ws/app/pullrequests?state=OPEN&pagelen=30&sort=-updated_on": {
    values: [
      { id: 5, title: "Speed up search", updated_on: "2026-12-01T11:00:00Z", author: bbBob, source: { branch: { name: "speed" } }, links: { html: { href: "https://bitbucket.org/ws/app/pull-requests/5" } } },
      { id: 6, title: "Stale", updated_on: "2026-11-20T11:00:00Z", author: bbBob, source: { branch: { name: "stale" } }, links: { html: { href: "x" } } },
    ],
  },
  "/2.0/repositories/ws/app/pullrequests/5": {
    id: 5, title: "Speed up search", updated_on: "2026-12-01T11:00:00Z", author: bbBob, source: { branch: { name: "speed" } }, links: { html: { href: "https://bitbucket.org/ws/app/pull-requests/5" } },
    reviewers: [bbMe],
    participants: [{ user: bbBob, role: "PARTICIPANT", approved: false, state: "changes_requested", participated_on: "2026-12-01T10:20:00Z" }],
  },
  "/2.0/repositories/ws/app/pullrequests/5/comments?pagelen=50&sort=-created_on": {
    values: [
      { id: 50, created_on: "2026-12-01T10:30:00Z", content: { raw: "Use an index here" }, user: bbBob, inline: { path: "db/q.ts", to: 9 }, links: { html: { href: "https://bitbucket.org/ws/app/pull-requests/5#comment-50" } } },
      { id: 51, created_on: "2026-12-01T10:31:00Z", deleted: true, content: { raw: "" }, user: bbBob, links: {} },
      { id: 52, created_on: "2026-11-01T10:31:00Z", content: { raw: "old" }, user: bbBob, links: {} },
    ],
  },
  "/2.0/repositories/ws/app/pipelines/?pagelen=20&sort=-created_on": {
    values: [
      { uuid: "{p1}", build_number: 77, completed_on: "2026-12-01T10:45:00Z", state: { name: "COMPLETED", result: { name: "FAILED" } }, target: { ref_name: "speed" } },
      { uuid: "{p2}", build_number: 78, state: { name: "IN_PROGRESS" }, target: { ref_name: "speed" } },
      { uuid: "{p3}", build_number: 76, completed_on: "2026-12-01T10:10:00Z", state: { name: "COMPLETED", result: { name: "STOPPED" } }, target: { ref_name: "speed" } },
    ],
  },
};

describe("Bitbucket Cloud host", () => {
  it("uses email + API token and reports comments, verdicts, review requests and pipelines", async () => {
    const api = await fakeApi(bbRoutes, { auth: bbAuth });
    const bb = new BitbucketCloudHost({ baseUrl: `${api.url}/2.0`, token: "atl", email: "me@example.com" });
    expect(await bb.verify()).toEqual({ account: "me", accountId: "acc-me" });
    expect(await bb.listRepos()).toEqual([{ fullName: "ws/app", private: true, updatedAt: "2026-12-01T00:00:00Z" }]);
    const events = await bb.poll("ws/app", { connectionId: "b1", accountId: "acc-me", since: SINCE });
    expect(events.map((e) => `${e.type}:${e.pr?.number ?? "-"}`)).toEqual(["pr.review_requested:5", "pr.review:5", "pr.comment:5", "ci.failed:5"]);
    expect(events.find((e) => e.type === "pr.comment")).toMatchObject({ body: "Use an index here", file: { path: "db/q.ts", line: 9 } });
    expect(events.find((e) => e.type === "ci.failed")).toMatchObject({ ci: { branch: "speed", result: "failed" } });
    expect(api.hits).not.toContain("/2.0/repositories/ws/app/pullrequests/6"); // not updated since: no detail fetch
    api.close();
  });

  it("spaces checks to stay within Bitbucket's hourly allowance", () => {
    expect(bitbucketInterval(1)).toBe(80);
    expect(bitbucketInterval(10)).toBe(792);
  });
});

describe("connections service", () => {
  it("keeps tokens out of its files, backfills quietly, then notifies only new events from others", async () => {
    const routes = ghRoutes();
    // Comment lists are matched without their ?since=… query (it depends on the clock).
    for (const k of Object.keys(routes)) if (/\/(issues|pulls)\/comments\?/.test(k)) routes[k.replace(/\?.*$/, "?*")] = routes[k];
    const api = await fakeApi(routes, { auth: "Bearer tok" });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conn-"));
    const secrets = platform.createSecretStore(path.join(dir, "secrets.json"));
    const sent: { type: string; data: { events?: { id: string }[] } }[] = [];
    // Force https-only check aside by injecting the fake host's base.
    let now = Date.parse("2026-12-01T11:00:00Z");
    const svc = new ConnectionsService(path.join(dir, "connections.json"), path.join(dir, "events.json"), secrets, (type, data) => sent.push({ type, data: data as never }), () => {}, (_kind, creds) => new GitHubHost({ ...creds, baseUrl: api.url }), () => now);
    const c = await svc.add("github", { token: "tok" });
    expect(c).toMatchObject({ account: "me", hasToken: true, repos: [] });
    expect(fs.readFileSync(path.join(dir, "connections.json"), "utf8")).not.toContain("tok\"");
    svc.setRepos(c.id, ["o/r", "bad name", "../etc"]);
    expect(svc.get(c.id)!.repos).toEqual(["o/r"]);

    // First check: everything from the last day, marked read, no notification.
    const first = await svc.poll(c.id);
    expect(first.error, api.hits.join("\n")).toBeUndefined();
    expect(first.added).toBe(7);
    expect(sent.filter((s) => s.type === "remote")).toHaveLength(0);
    expect(svc.unreadCount()).toBe(0);
    expect(JSON.stringify(svc.events())).not.toContain("ghp_abcdef"); // bodies are redacted

    // Later check finds nothing new: same ids are dropped.
    now += 60_000;
    expect((await svc.poll(c.id)).added).toBe(0);

    // A new comment from someone else is reported and counted unread; the user's own isn't.
    (routes[Object.keys(routes).find((k) => k.startsWith("/repos/o/r/issues/comments?*"))!] as unknown[]).unshift(
      { id: 30, html_url: "https://github.com/o/r/pull/12#issuecomment-30", body: "LGTM after the rename", created_at: "2026-12-01T11:00:30Z", user: bob, issue_url: ".../issues/12" },
      { id: 31, html_url: "https://github.com/o/r/pull/12#issuecomment-31", body: "done", created_at: "2026-12-01T11:00:40Z", user: me, issue_url: ".../issues/12" },
    );
    now += 60_000;
    expect((await svc.poll(c.id)).added).toBe(2);
    const notified = sent.filter((s) => s.type === "remote").flatMap((s) => s.data.events!.map((e) => e.id));
    expect(notified).toEqual(["gh:" + c.id + ":ic:30"]);
    expect(svc.unreadCount()).toBe(1);
    svc.markRead("all");
    expect(svc.unreadCount()).toBe(0);
    expect(svc.get(c.id)!.lastPoll).toMatchObject({ ok: true });

    svc.remove(c.id);
    expect(secrets.get(`conn:${c.id}:token`)).toBeUndefined();
    expect(svc.events()).toEqual([]);
    api.close();
  });
});

describe("connections API", () => {
  let daemon: Daemon;
  afterEach(() => daemon?.close());
  it("refuses plain-http API addresses and reports bad tokens", async () => {
    const config: AgentersConfig = { version: 1, port: 0, token: "t", approvals: { enabled: false, timeoutSec: 2 } };
    daemon = createDaemon({ store: new Store(":memory:"), config, adapters: new Map(), log: () => {}, syncHistory: false, usagePollMs: 0, connectionsTickMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    const post = async (body: unknown) => (await fetch(`${base}/api/connections`, { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    expect((await post({ kind: "github", token: "x", baseUrl: "http://example.com" })).error).toMatch(/https/);
    expect((await post({ kind: "bitbucket-cloud", token: "x" })).error).toMatch(/email/);
    const list = await (await fetch(`${base}/api/connections`, { headers: { authorization: "Bearer t" } })).json();
    expect(list.hosts.map((h: { kind: string }) => h.kind)).toEqual(["github", "bitbucket-cloud"]);
  });
});
