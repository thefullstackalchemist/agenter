/**
 * Scouts: named, read-only specialists (a MongoDB scout, a Datadog scout, ...). Each conversation starts
 * fresh: the scout sees the project's files and its service, never earlier conversations.
 * These types are shared by the daemon and the UI.
 */

/** One input a scout kit asks for in its setup form. Secret fields go to the OS keychain, never to disk. */
export interface KitField {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  /** Multi-line input (e.g. KEY=value lines). */
  multiline?: boolean;
  /** Render as a select. */
  options?: { value: string; label: string }[];
  default?: string;
  /** Only relevant when another field has this value. */
  showIf?: { key: string; value: string };
}

/** A preset to build a scout from. */
export interface ScoutKitInfo {
  id: string;
  name: string;
  description: string;
  /** Short mark shown in lists (one or two letters). */
  letter: string;
  color: string;
  fields: KitField[];
  /** Default instructions, editable per scout. */
  instructions: string;
  /** Shown in the setup form: how to make the credentials read-only on the service itself. */
  safetyNote?: string;
}

/** How Agenters judges a connector tool. Only "read" and "unknown" tools can be allowed; "write" never. */
export type ToolSafety = "read" | "write" | "unknown";

export interface ScoutTool {
  name: string;
  description?: string;
  safety: ToolSafety;
  /** Why it was classified this way, e.g. "marked read-only by the server" or "name starts with delete". */
  reason: string;
}

export interface ScoutInfo {
  id: string;
  name: string;
  kit: string;
  /** Project folder the scout can read. */
  project: string;
  /** Agent that runs the scout (an adapter with read-only runs). */
  agent: string;
  instructions: string;
  /** Non-secret field values. */
  values: Record<string, string>;
  /** Which secret fields have a value stored (values are never sent to the UI). */
  secrets: Record<string, boolean>;
  /** Connector tools the scout may use (bare tool names; only read / unknown tools). */
  allowedTools: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ScoutConversationSummary {
  id: string;
  scoutId: string;
  title: string;
  startedAt: string;
  endedAt?: string;
  turns: number;
  /** True while the conversation's process is running. */
  active: boolean;
}

/** The harness model provider. The API key lives in the OS keychain; only whether one is set is exposed. */
export type ProviderKind = "openrouter" | "ollama";

export interface ProviderSettings {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  hasKey: boolean;
}

export const PROVIDER_DEFAULTS: Record<ProviderKind, { baseUrl: string; label: string; needsKey: boolean; local: boolean }> = {
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", label: "OpenRouter", needsKey: true, local: false },
  ollama: { baseUrl: "http://127.0.0.1:11434/v1", label: "Ollama", needsKey: false, local: true },
};

// ---- Patrols: scheduled scout checks that raise beacons

/** How often a patrol may run, in minutes. */
export const PATROL_INTERVALS = [15, 30, 60, 180, 360, 720, 1440] as const;

export type PatrolStatus = "ok" | "beacon" | "unclear" | "error";

export interface PatrolRun {
  at: string;
  status: PatrolStatus;
  /** The scout conversation that did the check (its log is kept like any other). */
  conversationId?: string;
  /** One line: the verdict, or why it failed. */
  summary?: string;
}

export interface PatrolInfo {
  id: string;
  scoutId: string;
  name: string;
  /** What to check, in plain words. */
  check: string;
  everyMinutes: number;
  enabled: boolean;
  createdAt: string;
  nextAt?: string;
  running?: boolean;
  /** Most recent first, at most 20. */
  runs: PatrolRun[];
}

export type Severity = "low" | "medium" | "high";

/** An anomaly a patrol raised. Repeats of an open beacon update it instead of raising a new one. */
export interface Beacon {
  id: string;
  patrolId: string;
  patrolName: string;
  scoutId: string;
  scoutName: string;
  /** Project folder the scout reads, where a fix would be made. */
  project: string;
  at: string;
  /** When it was last seen again by a later run. */
  lastSeenAt: string;
  repeats: number;
  severity?: Severity;
  /** The scout's Finding section (or its whole answer). */
  finding: string;
  conversationId: string;
  read?: boolean;
  /** Dismissed by the user, or cleared by a later run that found nothing wrong. The next anomaly raises a new beacon. */
  closedAt?: string;
  closedBy?: "user" | "patrol";
  handoff?: BeaconHandoff;
}

export interface BeaconHandoff {
  at: string;
  cwd: string;
  worktree: boolean;
  /** Local branch made for the fix (isolated copies only). */
  branch?: string;
  remote?: string;
  /** Commit the isolated copy started from. */
  baseSha?: string;
  pushedAt?: string;
}

// ---- Variants: parallel branches in perishable project copies

/** preparing: the copy is being made; failed: making it failed (see `error`). */
export type VariantStatus = "preparing" | "active" | "failed" | "converged" | "discarded";
/** Steps of making a variant, then starting its chat. */
export type VariantStep = "copying" | "cleaning" | "branch" | "starting";

export interface VariantInfo {
  id: string;
  /** The original project (git root) the variant belongs to; its chats are listed there. */
  project: string;
  /** The perishable copy. Gone once converged or discarded (reopening makes a new one). */
  path: string;
  /** Earlier copies of a reopened variant, so their chats still map to the project. */
  pastPaths?: string[];
  branch: string;
  /** Branch the project was on, and the commit the variant started from. */
  from?: string;
  baseSha: string;
  createdAt: string;
  status: VariantStatus;
  closedAt?: string;
  /** Remote branch it was pushed to on converge. */
  pushedTo?: string;
  /** The copy includes git-ignored files (node_modules, .env, builds). Without them it's faster to make, but needs a reinstall to run. */
  withIgnored?: boolean;
  /** While preparing (and starting its first chat): the current step. */
  step?: VariantStep;
  /** A first chat starts by itself once the copy is ready. Cleared when it has (see sessionId) or couldn't. */
  pendingChat?: boolean;
  /** The chat started for it. */
  sessionId?: string;
  /** Why making it, or starting its chat, failed. */
  error?: string;
  /** Live state of the copy, when asked for. */
  state?: { exists: boolean; dirty: string[]; ahead: number };
}
