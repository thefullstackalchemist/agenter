/**
 * Running Claude Code processes, from ~/.claude/sessions/<pid>.json.
 * Undocumented internal registry: each file holds { pid, sessionId, cwd, startedAt, kind, ... }.
 * Treated as best-effort; a missing or changed format just means "no live info".
 */
import fs from "node:fs";
import path from "node:path";
import type { LiveProcess } from "@agenters/core";
import { platform, toStoredPath } from "@agenters/core";
import { claudeConfigDir } from "./paths.js";
import { AGENT_ID } from "./normalize.js";

export function sessionsRegistryDir(): string {
  return path.join(claudeConfigDir(), "sessions");
}

export function listLiveClaude(dir = sessionsRegistryDir()): LiveProcess[] {
  const out: LiveProcess[] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return out;
  }
  for (const f of files) {
    try {
      const o = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Record<string, unknown>;
      const pid = Number(o.pid);
      if (!Number.isInteger(pid) || pid <= 0 || typeof o.sessionId !== "string") continue;
      if (!platform.isProcessAlive(pid)) continue;
      out.push({
        agent: AGENT_ID,
        pid,
        externalSessionId: o.sessionId,
        cwd: typeof o.cwd === "string" ? toStoredPath(o.cwd) : undefined,
        startedAt: typeof o.startedAt === "number" ? new Date(o.startedAt).toISOString() : undefined,
        kind: typeof o.kind === "string" ? o.kind : undefined,
      });
    } catch {
      /* skip unreadable entries */
    }
  }
  return out;
}

/** Ask a Claude Code process to exit (SIGTERM runs its SessionEnd hooks). Only pids from the registry. */
export async function stopLiveClaude(pid: number, timeoutMs = 8000): Promise<boolean> {
  if (!listLiveClaude().some((p) => p.pid === pid)) return !platform.isProcessAlive(pid);
  platform.terminate(pid);
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!platform.isProcessAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return !platform.isProcessAlive(pid);
}
