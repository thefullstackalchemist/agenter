import { afterEach, describe, expect, it } from "vitest";
import { Store, type AgentAdapter, type AgentersConfig, type ChatRun } from "@agenters/core";
import { createDaemon, type Daemon } from "../src/server.js";

const config: AgentersConfig = { version: 1, port: 0, token: "t", approvals: { enabled: true, timeoutSec: 2 } };
const auth = { authorization: "Bearer t", "content-type": "application/json" };

let daemon: Daemon;
afterEach(() => daemon.close());

describe("API: agents and session activity", () => {
  it("describes agents with their brand (or a fallback) and command catalog", async () => {
    const branded: AgentAdapter = { id: "a", displayName: "Agent A", brand: { color: "#123456", icon: "data:image/png;base64,AA==" } };
    const plain: AgentAdapter = { id: "b", displayName: "Agent B" };
    daemon = createDaemon({ store: new Store(":memory:"), config: structuredClone(config), adapters: new Map([["a", branded], ["b", plain]]), log: () => {}, syncHistory: false, usagePollMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    const { agents } = await (await fetch(`${base}/api/agents`, { headers: auth })).json();
    expect(agents[0].brand).toEqual({ id: "a", displayName: "Agent A", color: "#123456", icon: "data:image/png;base64,AA==" });
    expect(agents[1].brand).toMatchObject({ id: "b", displayName: "Agent B" });
    expect(agents[1].commandCatalog).toBeNull();
  });

  it("sends each session's activity and filters to running ones with ?active=1", async () => {
    let started: (ev: { type: "started"; sessionId: string; cwd: string }) => void = () => {};
    const run: ChatRun = { sessionId: "x1", pid: undefined, send() {}, interrupt() {}, close() {}, on: (l) => ((started = l as never), () => {}) };
    const adapter: AgentAdapter = { id: "fake", displayName: "Fake", chat: { available: () => ({ ok: true, command: "fake" }), start: () => run } };
    const store = new Store(":memory:");
    const now = new Date().toISOString();
    store.upsertHistorySession({ id: "fake:old", agent: "fake", externalId: "old", cwd: process.cwd(), startedAt: now, lastSeen: now });
    daemon = createDaemon({ store, config: structuredClone(config), adapters: new Map([["fake", adapter]]), log: () => {}, syncHistory: false, usagePollMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    await fetch(`${base}/api/chat`, { method: "POST", headers: auth, body: JSON.stringify({ agent: "fake", cwd: process.cwd(), text: "hi" }) });
    started({ type: "started", sessionId: "x1", cwd: process.cwd() });

    const all = (await (await fetch(`${base}/api/sessions`, { headers: auth })).json()).sessions as { id: string; activity: string }[];
    expect(Object.fromEntries(all.map((s) => [s.id, s.activity]))).toEqual({ "fake:x1": "working", "fake:old": "ended" }); // imported history is stored as ended
    const active = (await (await fetch(`${base}/api/sessions?active=1`, { headers: auth })).json()).sessions as { id: string }[];
    expect(active.map((s) => s.id)).toEqual(["fake:x1"]);
  });
});
