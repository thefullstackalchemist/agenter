/** Identifier of a supported coding agent. Only "claude-code" exists in phase 1. */
export type AgentId = "claude-code" | (string & {});

export type SessionStatus = "idle" | "running" | "waiting" | "ended";
export type SessionKind = "session" | "subagent";

export type EventType =
  | "session.start"
  | "session.end"
  | "session.renamed"
  | "prompt"
  | "tool.call"
  | "tool.failed"
  | "file.edit"
  | "permission.request"
  | "permission.denied"
  | "approval.decision"
  | "notification"
  | "subagent.start"
  | "subagent.stop"
  | "stop"
  | "compact"
  | "memory.loaded"
  | "unknown";

export type AccessKind = "dir" | "mcp" | "permission_rule" | "env";

export interface AccessEntry {
  kind: AccessKind;
  /** Directory path, MCP server name, permission rule ("allow Bash(npm test)") or env var NAME. Never a secret value. */
  value: string;
  /** Where it came from, e.g. "cwd", "user settings", ".mcp.json". */
  source: string;
  /** Non-secret extra info, e.g. "stdio: npx" for an MCP server. */
  detail?: string;
}

/** Hints the store uses to create or update the session row an event belongs to. */
export interface SessionHint {
  kind: SessionKind;
  /** Suggested name. Applied only when the session has no name yet; names are never overwritten. */
  name?: string;
  status?: SessionStatus;
  transcriptPath?: string;
  agentType?: string;
  /** Set on a session that started from /clear or a fork, so the store can link `forked_from`. */
  lineage?: "clear" | "fork";
  /** Session scratch / temp directory, when the agent reports one. */
  scratchpadDir?: string;
}

/** Agent-agnostic event produced by an adapter's normalize(). */
export interface AgenterEvent {
  agent: AgentId;
  /** Internal session row id this event is attached to (a subagent row when the event ran inside a subagent). */
  sessionId: string;
  /** The agent's own session id. */
  externalSessionId: string;
  /** Parent row id when `sessionId` is a subagent row. */
  parentSessionId?: string;
  /** ISO 8601 timestamp. */
  ts: string;
  type: EventType;
  tool?: string;
  summary: string;
  /** Working directory, forward-slash normalized. */
  cwd?: string;
  session: SessionHint;
  /** A subagent row this event creates or finishes (SubagentStart / SubagentStop). */
  child?: { sessionId: string; name?: string; status: SessionStatus; agentType?: string; transcriptPath?: string };
  /** Access facts visible in this event. */
  access?: AccessEntry[];
  /** True when the user could answer this event with Approve / Deny. */
  approvable?: boolean;
  /** Raw payload. Redacted by the store before it is written. */
  payload: unknown;
}

/** What the hook script sends to the daemon. */
export interface RawHookEnvelope {
  agent: AgentId;
  /** ISO timestamp taken in the hook process. */
  receivedAt: string;
  payload: Record<string, unknown>;
  /** True when the agent process was started by Agenters (chat), so permission requests wait for the UI. */
  driven?: boolean;
}

export type ApprovalDecision = "allow" | "deny";

export interface InstallResult {
  settingsPath: string;
  backupPath?: string;
  changed: boolean;
  events: string[];
}

export interface CollectAccessContext {
  cwd: string;
  /** Project root; defaults to cwd. */
  projectDir?: string;
}

export interface SessionRow {
  id: string;
  agent: string;
  external_id: string;
  kind: SessionKind;
  name: string | null;
  cwd: string | null;
  git_branch: string | null;
  started_at: string;
  last_seen: string;
  status: SessionStatus;
  forked_from: string | null;
  parent_session_id: string | null;
  transcript_path: string | null;
  agent_type: string | null;
  /** Git root of cwd, or cwd. Used to group sessions into projects. */
  project_dir: string | null;
  scratchpad_dir: string | null;
  /** How Agenters learned about the session: live hooks, imported history, or a chat it started. */
  origin: "hook" | "history" | "agenters";
}

export interface EventRow {
  id: number;
  session_id: string;
  ts: string;
  type: EventType;
  tool: string | null;
  summary: string;
  payload_json: string;
}

export interface AccessRow {
  session_id: string;
  kind: AccessKind;
  value: string;
  source: string;
  detail: string | null;
  first_seen: string;
}
