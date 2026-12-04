import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { agentersPaths } from "./paths.js";
import { privateFileMode } from "./platform/index.js";
import type { ProviderKind } from "@agenters/shared";

/** The harness model. The API key is in the secret store under `provider:<kind>`. */
export interface ProviderConfig {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
}

export interface AgentersConfig {
  version: 1;
  port: number;
  /** Random bearer token. Required on every daemon request. */
  token: string;
  approvals: {
    /** When true and an approver (the desktop app) is connected, PermissionRequest hooks wait for Approve/Deny. */
    enabled: boolean;
    /** How long a PermissionRequest waits before falling back to Claude Code's own prompt. Max 100. */
    timeoutSec: number;
  };
  /** Extra agent plug-ins: npm module names or absolute paths to modules default-exporting an AgentAdapter. */
  plugins?: string[];
  provider?: ProviderConfig;
  /** Where variants (perishable project copies) are made. Default: ~/.agenters/variants. */
  variantsRoot?: string;
}

export const DEFAULT_PORT = 47821;
/**
 * Written into the PermissionRequest hook entry. Must stay above the longest hold: terminal sessions wait
 * at most approvals.timeoutSec (≤100s); chats driven from Agenters wait up to DRIVEN_APPROVAL_TIMEOUT_SEC.
 */
export const DRIVEN_APPROVAL_TIMEOUT_SEC = 590;
export const PERMISSION_HOOK_TIMEOUT_SEC = 600;

export function newToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function loadConfig(file = agentersPaths().configFile): AgentersConfig | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<AgentersConfig>;
    if (typeof raw.token !== "string" || typeof raw.port !== "number") return undefined;
    return {
      version: 1,
      port: raw.port,
      token: raw.token,
      approvals: {
        enabled: raw.approvals?.enabled ?? false,
        timeoutSec: Math.min(Math.max(raw.approvals?.timeoutSec ?? 25, 1), 100),
      },
      plugins: Array.isArray(raw.plugins) ? raw.plugins.filter((p): p is string => typeof p === "string") : undefined,
      provider: parseProvider(raw.provider),
      variantsRoot: typeof raw.variantsRoot === "string" && path.isAbsolute(raw.variantsRoot) ? raw.variantsRoot : undefined,
    };
  } catch {
    return undefined;
  }
}

function parseProvider(v: unknown): ProviderConfig | undefined {
  const p = v as Partial<ProviderConfig> | undefined;
  if (!p || (p.kind !== "openrouter" && p.kind !== "ollama") || typeof p.baseUrl !== "string" || typeof p.model !== "string") return undefined;
  return { kind: p.kind, baseUrl: p.baseUrl, model: p.model };
}

export function saveConfig(cfg: AgentersConfig, file = agentersPaths().configFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: privateFileMode() });
  fs.renameSync(tmp, file);
}

/** Load config.json, creating it with a fresh random token if missing. */
export function ensureConfig(file = agentersPaths().configFile): AgentersConfig {
  const existing = loadConfig(file);
  if (existing) return existing;
  const cfg: AgentersConfig = {
    version: 1,
    port: Number(process.env.AGENTERS_PORT) || DEFAULT_PORT,
    token: newToken(),
    approvals: { enabled: false, timeoutSec: 25 },
  };
  saveConfig(cfg, file);
  return cfg;
}
