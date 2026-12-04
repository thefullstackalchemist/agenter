/**
 * Agenters' entries in Cursor's user hooks file, ~/.cursor/hooks.json ({ version: 1, hooks: { event: [{ command }] } }).
 * Only informational events: Cursor treats a permission hook's empty or invalid reply as a block, and Agenters'
 * hook must never block the agent. Other entries in the file are kept as they are.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HooksCapability, InstallOptions, InstallResult } from "@agenters/core";
import { agentersPaths, platform } from "@agenters/core";
import { AGENT_ID, normalizeCursorEvent } from "./normalize.js";

export const CURSOR_HOOK_EVENTS = ["sessionStart", "sessionEnd", "afterAgentThought", "afterShellExecution", "afterMCPExecution", "afterFileEdit", "afterAgentResponse", "stop"] as const;
const MARKER = "agenters-hook";

type Entry = { command?: string; [k: string]: unknown };
type HooksFile = { version?: number; hooks?: Record<string, Entry[]>; [k: string]: unknown };

const hooksPath = (configDir = path.join(os.homedir(), ".cursor")) => path.join(configDir, "hooks.json");
const ours = (e: Entry) => typeof e?.command === "string" && e.command.includes(MARKER);

function read(file: string): HooksFile {
  if (!fs.existsSync(file) || !fs.readFileSync(file, "utf8").trim()) return {};
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")); // invalid JSON throws: never overwrite a file we can't parse
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed as HooksFile;
}

function write(file: string, data: HooksFile): string | undefined {
  let backupPath: string | undefined;
  if (fs.existsSync(file)) {
    fs.mkdirSync(agentersPaths().backupsDir, { recursive: true });
    backupPath = path.join(agentersPaths().backupsDir, `cursor-hooks.${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    fs.copyFileSync(file, backupPath);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.agenters-${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return backupPath;
}

function without(data: HooksFile): HooksFile {
  const hooks: Record<string, Entry[]> = {};
  for (const [ev, list] of Object.entries(data.hooks ?? {})) {
    const kept = (list ?? []).filter((e) => !ours(e));
    if (kept.length) hooks[ev] = kept;
  }
  return { ...data, hooks };
}

export const cursorHooks: HooksCapability = {
  location: (configDir) => hooksPath(configDir),
  present: () => fs.existsSync(path.join(os.homedir(), ".cursor")),
  installHooks(opts: InstallOptions): InstallResult {
    const file = hooksPath(opts.configDir);
    const current = read(file);
    const command = platform.buildHookCommand(opts.nodeCommand ?? "node", opts.hookScriptPath, AGENT_ID, undefined, opts.nodeEnv);
    const next = without(current);
    next.version = current.version ?? 1;
    for (const ev of CURSOR_HOOK_EVENTS) next.hooks![ev] = [...(next.hooks![ev] ?? []), { command }];
    const changed = JSON.stringify(current) !== JSON.stringify(next);
    const backupPath = changed ? write(file, next) : undefined;
    return { settingsPath: file, backupPath, changed, events: [...CURSOR_HOOK_EVENTS] };
  },
  uninstall(opts = {}) {
    const file = hooksPath(opts.configDir);
    const current = read(file);
    if (!Object.values(current.hooks ?? {}).some((l) => l?.some(ours))) return { settingsPath: file, changed: false, events: [] };
    return { settingsPath: file, backupPath: write(file, without(current)), changed: true, events: [...CURSOR_HOOK_EVENTS] };
  },
  isInstalled(configDir?: string) {
    try {
      const h = read(hooksPath(configDir)).hooks ?? {};
      return CURSOR_HOOK_EVENTS.every((ev) => h[ev]?.some(ours));
    } catch {
      return false;
    }
  },
  normalize: normalizeCursorEvent,
};
