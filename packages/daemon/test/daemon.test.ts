import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store, type AgentersConfig } from "@agenters/core";
import claudeCodeAdapter from "@agenters/adapter-claude-code";
const createAdapters = () => new Map([[claudeCodeAdapter.id, claudeCodeAdapter]]);
import { createDaemon, type Daemon } from "../src/server.js";

let daemon: Daemon;
let base: string;
const config: AgentersConfig = { version: 1, port: 0, token: "test-token", approvals: { enabled: true, timeoutSec: 2 } };
const auth = { authorization: "Bearer test-token" };

beforeEach(async () => {
  daemon = createDaemon({ store: new Store(":memory:"), config: structuredClone(config), adapters: createAdapters(), log: () => {}, syncHistory: false, usagePollMs: 0 });
  const port = await daemon.listen(0);
  base = `http://127.0.0.1:${port}`;
});
afterEach(() => daemon.close());

const post = (payload: object) =>
  fetch(`${base}/events`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ agent: "claude-code", receivedAt: new Date().toISOString(), payload }) });

describe("daemon", () => {
  it("rejects requests without the token", async () => {
    expect((await fetch(`${base}/api/sessions`)).status).toBe(401);
    expect((await fetch(`${base}/api/sessions`, { headers: { authorization: "Bearer nope" } })).status).toBe(401);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });

  it("ingests hook payloads and serves sessions, events, search and rename", async () => {
    expect((await post({ hook_event_name: "SessionStart", session_id: "s1", cwd: "/repo", source: "startup" })).status).toBe(200);
    await post({ hook_event_name: "PostToolUse", session_id: "s1", cwd: "/repo", tool_name: "Bash", tool_input: { command: "echo API_KEY=abcdef123 uniqueword" } });
    const { sessions } = await (await fetch(`${base}/api/sessions`, { headers: auth })).json();
    expect(sessions).toHaveLength(1);
    const id = encodeURIComponent(sessions[0].id);
    const { events } = await (await fetch(`${base}/api/sessions/${id}/events`, { headers: auth })).json();
    expect(events.map((e: { type: string }) => e.type)).toEqual(["session.start", "tool.call"]);
    expect(JSON.stringify(events)).not.toContain("abcdef123");
    const { hits } = await (await fetch(`${base}/api/search?q=uniqueword`, { headers: auth })).json();
    expect(hits).toHaveLength(1);
    const renamed = await (await fetch(`${base}/api/sessions/${id}`, { method: "PATCH", headers: auth, body: JSON.stringify({ name: "My session" }) })).json();
    expect(renamed.session.name).toBe("My session");
    const detail = await (await fetch(`${base}/api/sessions/${id}`, { headers: auth })).json();
    expect(detail.access.some((a: { kind: string; value: string }) => a.kind === "dir" && a.value === "/repo")).toBe(true);
  });

  it("answers immediately when no approver is connected", async () => {
    const t0 = Date.now();
    const body = await (await post({ hook_event_name: "PermissionRequest", session_id: "s1", tool_name: "Bash", tool_input: { command: "ls" } })).json();
    expect(body.hookOutput).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("holds a PermissionRequest for a connected approver and returns the decision", async () => {
    const ac = new AbortController();
    const stream = await fetch(`${base}/api/stream?approver=1&token=test-token`, { signal: ac.signal });
    const reader = stream.body!.getReader();
    const pending = post({ hook_event_name: "PermissionRequest", session_id: "s1", tool_name: "Bash", tool_input: { command: "rm x" } });
    let buf = "";
    let approvalId: string | undefined;
    while (!approvalId) {
      const { value } = await reader.read();
      buf += new TextDecoder().decode(value);
      const m = /event: approval\.pending\ndata: (.+)\n/.exec(buf);
      if (m) approvalId = JSON.parse(m[1]!).id;
    }
    const r = await fetch(`${base}/api/approvals/${approvalId}`, { method: "POST", headers: auth, body: JSON.stringify({ decision: "deny", message: "not now" }) });
    expect(r.status).toBe(200);
    const body = await (await pending).json();
    expect(body.hookOutput).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "not now" } } });
    ac.abort();
  });

  it("falls back (no decision) when the approval times out", async () => {
    const ac = new AbortController();
    await fetch(`${base}/api/stream?approver=1&token=test-token`, { signal: ac.signal });
    const body = await (await post({ hook_event_name: "PermissionRequest", session_id: "s1", tool_name: "Bash", tool_input: {} })).json();
    expect(body).toEqual({ ok: true });
    ac.abort();
  }, 10_000);
});
