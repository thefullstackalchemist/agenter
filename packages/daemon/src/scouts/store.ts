/**
 * Scout definitions (one JSON file each, no secrets), their secrets (keychain, `scout:<id>:<field>`) and the
 * logs of past conversations (JSONL per conversation, for the user to read; never given back to a scout).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { redact, type ChatMessage, type ScoutConversationSummary, type ScoutInfo, type SecretStore } from "@agenters/core";
import { activeFields, kitById, parseKeyValues, withDefaults } from "./kits.js";
import { scrub } from "./probe.js";

export interface ScoutFile {
  id: string;
  name: string;
  kit: string;
  project: string;
  agent: string;
  instructions: string;
  values: Record<string, string>;
  allowedTools: string[];
  createdAt: string;
  updatedAt: string;
}

const ID_RE = /^[a-z0-9-]{1,64}$/;
const PRIVATE = process.platform === "win32" ? undefined : 0o600;

type LogLine =
  | { type: "meta"; scoutId: string; title: string; startedAt: string }
  | { type: "message"; message: ChatMessage }
  | { type: "end"; at: string };

/** Pieces of a secret worth scrubbing: the value, each KEY=value value, and a URL's password. */
export function secretFragments(value: string): string[] {
  const out = [value, ...Object.values(parseKeyValues(value))];
  const m = /^[a-z+]+:\/\/[^:/@\s]+:([^@\s]+)@/i.exec(value);
  if (m) out.push(m[1]!, decodeURIComponent(m[1]!));
  return out.filter((s) => s.length >= 4);
}

export class ScoutStore {
  constructor(
    private dir: string,
    private logsDir: string,
    private secrets: SecretStore,
  ) {}

  private file(id: string) {
    if (!ID_RE.test(id)) throw new Error("bad scout id");
    return path.join(this.dir, `${id}.json`);
  }

  list(): ScoutInfo[] {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    return names
      .map((f) => this.get(f.slice(0, -5)))
      .filter((s): s is ScoutInfo => !!s)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  read(id: string): ScoutFile | undefined {
    try {
      return JSON.parse(fs.readFileSync(this.file(id), "utf8")) as ScoutFile;
    } catch {
      return undefined;
    }
  }

  get(id: string): ScoutInfo | undefined {
    const s = this.read(id);
    if (!s) return undefined;
    const kit = kitById(s.kit);
    const secrets: Record<string, boolean> = {};
    for (const f of kit?.fields ?? []) if (f.secret) secrets[f.key] = this.secrets.get(this.account(id, f.key)) !== undefined;
    return { ...s, secrets };
  }

  private account(id: string, field: string) {
    return `scout:${id}:${field}`;
  }

  /** Non-secret values plus secrets, for starting the connector. Never send this to the UI. */
  resolvedValues(id: string): Record<string, string> {
    const s = this.read(id);
    const kit = s && kitById(s.kit);
    if (!s || !kit) return {};
    const out = withDefaults(kit, { ...s.values });
    for (const f of kit.fields) {
      if (!f.secret) continue;
      const v = this.secrets.get(this.account(id, f.key));
      if (v !== undefined) out[f.key] = v;
    }
    return out;
  }

  /** Every secret string of this scout, for scrubbing output. */
  secretValues(id: string, extra: Record<string, string> = {}): string[] {
    const kit = kitById(this.read(id)?.kit ?? "");
    const all = { ...this.resolvedValues(id), ...extra };
    return (kit?.fields ?? []).filter((f) => f.secret && all[f.key]).flatMap((f) => secretFragments(all[f.key]!));
  }

  /** Create or update. `secrets`: string sets a value, null removes it, missing keeps it. */
  save(input: Omit<ScoutFile, "id" | "createdAt" | "updatedAt"> & { id?: string; secrets?: Record<string, string | null> }): ScoutInfo {
    const kit = kitById(input.kit);
    if (!kit) throw new Error(`unknown kit: ${input.kit}`);
    const prev = input.id ? this.read(input.id) : undefined;
    const id = prev?.id ?? this.newId(input.name);
    const secretKeys = new Set(kit.fields.filter((f) => f.secret).map((f) => f.key));
    const known = new Set(kit.fields.map((f) => f.key));
    // Only known, non-secret fields go to disk.
    const values = Object.fromEntries(Object.entries(input.values).filter(([k, v]) => known.has(k) && !secretKeys.has(k) && typeof v === "string"));
    const now = new Date().toISOString();
    const file: ScoutFile = {
      id,
      name: input.name.trim().slice(0, 80) || kit.name,
      kit: kit.id,
      project: input.project,
      agent: input.agent,
      instructions: input.instructions.slice(0, 20_000),
      values,
      allowedTools: input.allowedTools,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    for (const [k, v] of Object.entries(input.secrets ?? {})) {
      if (!secretKeys.has(k)) continue;
      if (v === null || v === "") this.secrets.delete(this.account(id, k));
      else this.secrets.set(this.account(id, k), v);
    }
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file(id)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(file, null, 2) + "\n", { mode: PRIVATE });
    fs.renameSync(tmp, this.file(id));
    return this.get(id)!;
  }

  /** Required fields that have no value (secrets checked in the keychain). */
  missing(id: string): string[] {
    const s = this.read(id);
    const kit = s && kitById(s.kit);
    if (!s || !kit) return [];
    const v = this.resolvedValues(id);
    return activeFields(kit, v).filter((f) => f.required && !v[f.key]?.trim()).map((f) => f.label);
  }

  delete(id: string): boolean {
    const s = this.read(id);
    if (!s) return false;
    for (const f of kitById(s.kit)?.fields ?? []) if (f.secret) this.secrets.delete(this.account(id, f.key));
    fs.rmSync(this.file(id), { force: true });
    fs.rmSync(path.join(this.logsDir, id), { recursive: true, force: true });
    return true;
  }

  private newId(name: string) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "scout";
    let id = slug;
    for (let n = 2; fs.existsSync(path.join(this.dir, `${id}.json`)); n++) id = `${slug}-${n}`;
    return id;
  }

  // ---- conversation logs

  private logFile(scoutId: string, convId: string) {
    if (!ID_RE.test(scoutId) || !/^[a-zA-Z0-9-]{8,64}$/.test(convId)) throw new Error("bad id");
    return path.join(this.logsDir, scoutId, `${convId}.jsonl`);
  }

  newConversationId() {
    return crypto.randomUUID();
  }

  /** Append to a conversation log. Content is redacted (known secret patterns) and scrubbed (this scout's values). */
  log(scoutId: string, convId: string, line: LogLine, secrets: string[]) {
    const f = this.logFile(scoutId, convId);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const safe = scrub(JSON.stringify(redact(line)), secrets.map((s) => JSON.stringify(s).slice(1, -1)));
    fs.appendFileSync(f, safe + "\n", { mode: PRIVATE });
  }

  private readLog(scoutId: string, convId: string): LogLine[] {
    try {
      return fs
        .readFileSync(this.logFile(scoutId, convId), "utf8")
        .split("\n")
        .filter(Boolean)
        .flatMap((l) => {
          try {
            return [JSON.parse(l) as LogLine];
          } catch {
            return [];
          }
        });
    } catch {
      return [];
    }
  }

  conversation(scoutId: string, convId: string): { summary: ScoutConversationSummary; messages: ChatMessage[] } | undefined {
    const lines = this.readLog(scoutId, convId);
    const meta = lines.find((l): l is Extract<LogLine, { type: "meta" }> => l.type === "meta");
    if (!meta) return undefined;
    const messages = lines.flatMap((l) => (l.type === "message" ? [l.message] : []));
    const end = lines.find((l): l is Extract<LogLine, { type: "end" }> => l.type === "end");
    return {
      summary: { id: convId, scoutId, title: meta.title, startedAt: meta.startedAt, endedAt: end?.at, turns: messages.filter((m) => m.role === "user" && m.blocks.some((b) => b.type === "text")).length, active: false },
      messages,
    };
  }

  conversations(scoutId: string): ScoutConversationSummary[] {
    if (!ID_RE.test(scoutId)) return [];
    let files: string[] = [];
    try {
      files = fs.readdirSync(path.join(this.logsDir, scoutId)).filter((f) => f.endsWith(".jsonl"));
    } catch {
      return [];
    }
    return files
      .flatMap((f) => {
        const c = this.conversation(scoutId, f.slice(0, -6));
        return c ? [c.summary] : [];
      })
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}
