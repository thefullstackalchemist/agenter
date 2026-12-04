/**
 * Cursor's hook events (stdin JSON: hook_event_name, conversation_id, workspace_roots, …) as Agenters events.
 * Pure: no IO. Only informational hooks are installed (see hooks.ts), so nothing here asks for approval.
 */
import type { AgenterEvent, EventType, SessionStatus } from "@agenters/core";
import { toStoredPath } from "@agenters/core";
import { normalizeClaudeEvent } from "@agenters/adapter-claude-code";

export const AGENT_ID = "cursor";

const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const oneLine = (s: string, max = 160) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export const sessionRowId = (externalSessionId: string) => `${AGENT_ID}:${externalSessionId}`;

/**
 * Events come two ways: the Cursor app's own hooks (camelCase, e.g. afterFileEdit), and Cursor's CLI, which
 * runs Claude Code's hooks and sends Claude's format (PascalCase, e.g. PostToolUse).
 */
export function normalizeCursorEvent(raw: Record<string, unknown>, receivedAt?: string): AgenterEvent {
  const hook = str(raw.hook_event_name) ?? "unknown";
  if (/^[A-Z]/.test(hook)) return normalizeClaudeEvent(raw, receivedAt, AGENT_ID);
  const externalSessionId = str(raw.conversation_id) ?? str(raw.session_id) ?? "unknown";
  const root = Array.isArray(raw.workspace_roots) ? str(raw.workspace_roots[0]) : undefined;
  const cwdRaw = str(raw.cwd) ?? root;
  let type: EventType = "unknown";
  let summary = hook;
  let tool: string | undefined;
  let status: SessionStatus | undefined = "running";
  switch (hook) {
    case "sessionStart":
      type = "session.start";
      summary = "Session started";
      status = "idle";
      break;
    case "sessionEnd":
      type = "session.end";
      summary = "Session ended";
      status = "ended";
      break;
    case "afterAgentThought":
      type = "notification";
      summary = "Thinking";
      break;
    case "afterShellExecution":
      type = "tool.call";
      tool = "Shell";
      summary = `Shell: ${oneLine(str(raw.command) ?? "")}`;
      break;
    case "afterMCPExecution":
      type = "tool.call";
      tool = str(raw.tool_name) ?? "MCP";
      summary = `${tool}${str(raw.mcp_server_name) ? ` (${raw.mcp_server_name})` : ""}`;
      break;
    case "afterFileEdit":
      type = "file.edit";
      tool = "Edit";
      summary = `Edit ${str(raw.file_path) ? toStoredPath(raw.file_path as string) : ""}`.trim();
      break;
    case "afterAgentResponse":
      type = "notification";
      summary = oneLine(str(raw.text) ?? "Replied");
      break;
    case "stop":
      type = "stop";
      summary = str(raw.status) && raw.status !== "completed" ? `Stopped (${raw.status})` : "Turn finished";
      status = "idle";
      break;
    default:
      status = undefined;
  }
  return {
    agent: AGENT_ID,
    sessionId: sessionRowId(externalSessionId),
    externalSessionId,
    ts: receivedAt ?? new Date().toISOString(),
    type,
    tool,
    summary,
    cwd: cwdRaw ? toStoredPath(cwdRaw) : undefined,
    session: { kind: "session", status, transcriptPath: str(raw.transcript_path) },
    payload: raw,
  };
}
