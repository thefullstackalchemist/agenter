import { describe, expect, it } from "vitest";
import { claudeHooks as adapter } from "../src/index.js";
const base = { session_id: "abc123", transcript_path: "/Users/me/.claude/projects/x/abc123.jsonl", cwd: "/Users/me/app", permission_mode: "default" };
const TS = "2026-12-02T10:00:00.000Z";

describe("ClaudeCodeAdapter.normalize", () => {
  it("SessionStart creates an idle session with cwd access and title", () => {
    const ev = adapter.normalize({ ...base, hook_event_name: "SessionStart", source: "startup", model: "claude-opus-5-5", session_title: "Fix login" }, TS);
    expect(ev).toMatchObject({
      agent: "claude-code",
      sessionId: "claude-code:abc123",
      externalSessionId: "abc123",
      ts: TS,
      type: "session.start",
      cwd: "/Users/me/app",
      session: { kind: "session", status: "idle", name: "Fix login", transcriptPath: base.transcript_path },
    });
    expect(ev.summary).toBe("Session started (startup) · claude-opus-5-5");
    expect(ev.access).toEqual([{ kind: "dir", value: "/Users/me/app", source: "cwd" }]);
    expect(ev.session.lineage).toBeUndefined();
  });

  it("SessionStart from /clear or fork is marked for lineage", () => {
    expect(adapter.normalize({ ...base, hook_event_name: "SessionStart", source: "clear" }).session.lineage).toBe("clear");
    expect(adapter.normalize({ ...base, hook_event_name: "SessionStart", source: "fork" }).session.lineage).toBe("fork");
    expect(adapter.normalize({ ...base, hook_event_name: "SessionStart", source: "resume" }).session.lineage).toBeUndefined();
  });

  it("stores Windows paths with forward slashes", () => {
    const ev = adapter.normalize({ ...base, cwd: "C:\\Users\\me\\app", hook_event_name: "SessionStart", source: "startup" });
    expect(ev.cwd).toBe("C:/Users/me/app");
  });

  it("UserPromptSubmit suggests a name from the prompt and marks running", () => {
    const ev = adapter.normalize({ ...base, hook_event_name: "UserPromptSubmit", prompt: "Add   dark mode\nto the settings page" });
    expect(ev.type).toBe("prompt");
    expect(ev.summary).toBe("Add dark mode to the settings page");
    expect(ev.session).toMatchObject({ name: "Add dark mode to the settings page", status: "running" });
  });

  it("PostToolUse on Bash is a tool call; on Edit/Write it is a file edit", () => {
    const bash = adapter.normalize({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: {}, tool_use_id: "t1" });
    expect(bash).toMatchObject({ type: "tool.call", tool: "Bash", summary: "Bash: npm test" });
    const edit = adapter.normalize({ ...base, hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "/Users/me/app/src/a.ts", old_string: "a", new_string: "b" } });
    expect(edit).toMatchObject({ type: "file.edit", tool: "Edit", summary: "Edit /Users/me/app/src/a.ts" });
  });

  it("PostToolUseFailure is recorded as tool.failed", () => {
    const ev = adapter.normalize({ ...base, hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: "false" }, error: "exit 1", is_interrupt: true });
    expect(ev).toMatchObject({ type: "tool.failed", summary: "Bash: false — failed (interrupted)" });
  });

  it("PermissionRequest is approvable, sets waiting, and surfaces suggested directories", () => {
    const ev = adapter.normalize({
      ...base,
      hook_event_name: "PermissionRequest",
      tool_name: "Bash",
      tool_input: { command: "rm -rf node_modules" },
      permission_suggestions: [{ type: "addDirectories", directories: ["/tmp/x"], destination: "session" }],
    });
    expect(ev).toMatchObject({ type: "permission.request", approvable: true, session: { status: "waiting" } });
    expect(ev.summary).toBe("Permission requested: Bash: rm -rf node_modules");
    expect(ev.access).toEqual([{ kind: "dir", value: "/tmp/x", source: "permission suggestion", detail: "suggested, not granted" }]);
  });

  it("approvalOutput matches the documented PermissionRequest decision shape", () => {
    const ev = adapter.normalize({ ...base, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: {} });
    expect(adapter.approvalOutput(ev, "allow")).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
    expect(adapter.approvalOutput(ev, "deny", "no")).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "no" } },
    });
  });

  it("Notification types map to status", () => {
    expect(adapter.normalize({ ...base, hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission" }).session.status).toBe("waiting");
    expect(adapter.normalize({ ...base, hook_event_name: "Notification", notification_type: "idle_prompt", message: "waiting" }).session.status).toBe("idle");
  });

  it("SubagentStart/Stop log in the parent and create/finish a linked child row", () => {
    const start = adapter.normalize({ ...base, hook_event_name: "SubagentStart", agent_id: "agent-1", agent_type: "Explore" });
    expect(start).toMatchObject({
      sessionId: "claude-code:abc123",
      type: "subagent.start",
      child: { sessionId: "claude-code:abc123/agent:agent-1", name: "Explore", status: "running" },
    });
    const stop = adapter.normalize({ ...base, hook_event_name: "SubagentStop", agent_id: "agent-1", agent_type: "Explore", agent_transcript_path: "/t/sub.jsonl", stop_hook_active: false });
    expect(stop.child).toMatchObject({ status: "ended", transcriptPath: "/t/sub.jsonl" });
  });

  it("tool events fired inside a subagent attach to the subagent row", () => {
    const ev = adapter.normalize({ ...base, hook_event_name: "PostToolUse", agent_id: "agent-1", agent_type: "Explore", tool_name: "Read", tool_input: { file_path: "/a" } });
    expect(ev).toMatchObject({ sessionId: "claude-code:abc123/agent:agent-1", parentSessionId: "claude-code:abc123", session: { kind: "subagent" } });
  });

  it("MCP tool calls record the MCP server as access", () => {
    const ev = adapter.normalize({ ...base, hook_event_name: "PostToolUse", tool_name: "mcp__github__create_issue", tool_input: { title: "x" } });
    expect(ev.access).toEqual([{ kind: "mcp", value: "github", source: "used in session" }]);
  });

  it("Stop, SessionEnd, PostCompact and unknown events", () => {
    expect(adapter.normalize({ ...base, hook_event_name: "Stop" })).toMatchObject({ type: "stop", session: { status: "idle" } });
    expect(adapter.normalize({ ...base, hook_event_name: "SessionEnd", reason: "clear" })).toMatchObject({ type: "session.end", summary: "Session ended (clear)", session: { status: "ended" } });
    expect(adapter.normalize({ ...base, hook_event_name: "PostCompact", trigger: "manual" }).type).toBe("compact");
    expect(adapter.normalize({ ...base, hook_event_name: "SomethingNew" })).toMatchObject({ type: "unknown", summary: "SomethingNew" });
  });

  it("never throws on garbage", () => {
    expect(() => adapter.normalize({})).not.toThrow();
    expect(adapter.normalize({ tool_input: "nope", cwd: 5 } as never).sessionId).toBe("claude-code:unknown");
  });
});
