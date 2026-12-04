import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { Store, type AgentAdapter, type AgentersConfig, type ChatRun } from "@agenters/core";
import { createDaemon, type Daemon } from "../src/server.js";

const auth = { authorization: "Bearer t", "content-type": "application/json" };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/** An OpenAI-compatible model that replies from a script and records what it was sent. */
async function fakeModel(script: unknown[]) {
  const requests: { messages: { role: string; content: string | null; tool_call_id?: string }[]; tools: { function: { name: string } }[] }[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push(JSON.parse(body));
      const message = script.shift() ?? { role: "assistant", content: "(no more script)" };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, requests, close: () => server.close() };
}
const call = (name: string, args: unknown, id = name) => ({ role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] });

describe("Agenters assistant", () => {
  let daemon: Daemon;
  let model: Awaited<ReturnType<typeof fakeModel>> | undefined;
  afterEach(() => (daemon?.close(), model?.close()));

  it("answers with tools, corrects bad ids, and acts only once approved", async () => {
    const script: unknown[] = [
      call("list_chats", { status: "working" }),
      { role: "assistant", content: "One chat is working: Fix login redirect." },
      call("send_to_chat", { chat_id: "c1", message: "add tests" }, "bad"),
      call("send_to_chat", { chat_id: "fake:s1", message: "also add tests" }, "good"),
      { role: "assistant", content: "Sent." },
    ];
    model = await fakeModel(script);
    const sent: string[] = [];
    const run: ChatRun = { sessionId: "s1", pid: undefined, send: (t) => void sent.push(t), interrupt() {}, close() {}, on: () => () => {} };
    const adapter: AgentAdapter = { id: "fake", displayName: "Fake", chat: { available: () => ({ ok: true, command: "fake" }), start: (o) => (sent.push(o.prompt ?? ""), run) } };
    const store = new Store(":memory:");
    store.upsertHistorySession({ id: "fake:s1", agent: "fake", externalId: "s1", cwd: process.cwd(), projectDir: process.cwd(), startedAt: new Date().toISOString(), lastSeen: new Date().toISOString() });
    store.renameSession("fake:s1", "Fix login redirect");
    store.setStatus("fake:s1", "running");
    const config: AgentersConfig = { version: 1, port: 0, token: "t", approvals: { enabled: false, timeoutSec: 2 }, provider: { kind: "ollama", baseUrl: model.url, model: "fake" } };
    daemon = createDaemon({ store, config, adapters: new Map([["fake", adapter]]), log: () => {}, syncHistory: false, usagePollMs: 0, connectionsTickMs: 0, patrolsTickMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    const api = async (method: string, p: string, body?: unknown) => {
      const r = await fetch(base + p, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };
    const idle = async () => {
      for (let i = 0; i < 200; i++) {
        const s = (await api("GET", "/api/assistant")).body;
        if (!s.busy) return s;
        await tick(20);
      }
      throw new Error("still busy");
    };

    // A question: a read-only tool runs, its result goes back to the model, the answer comes out.
    expect((await api("POST", "/api/assistant", { text: "what's running?" })).status).toBe(200);
    let s = await idle();
    expect(s.error).toBeUndefined();
    expect(model.requests[0]!.tools.map((t) => t.function.name)).toEqual(expect.arrayContaining(["list_chats", "start_chat", "send_to_chat", "ask_scout"]));
    const toolResult = model.requests[1]!.messages.find((m) => m.role === "tool")!;
    expect(JSON.parse(toolResult.content!)).toEqual([expect.objectContaining({ id: "fake:s1", title: "Fix login redirect", status: "working" })]);
    expect(s.messages.at(-1)).toMatchObject({ role: "assistant", blocks: [{ type: "text", text: "One chat is working: Fix login redirect." }] });

    // An action: a made-up id is answered with a hint; the real one waits for approval, then runs.
    await api("POST", "/api/assistant", { text: "tell the login chat to also add tests" });
    let pending: { id: string; sessionId: string; summary: string }[] = [];
    for (let i = 0; i < 100 && !pending.length; i++) (await tick(20), (pending = (await api("GET", "/api/approvals")).body.approvals));
    const bad = model.requests[3]!.messages.find((m) => m.tool_call_id === "bad")!;
    expect(JSON.parse(bad.content!).error).toMatch(/Unknown chat "c1".*find_chats/);
    expect(pending).toEqual([expect.objectContaining({ sessionId: "agenters", summary: "Send to “Fix login redirect”: “also add tests”" })]);
    expect(sent).toEqual([]); // nothing sent before approval
    await api("POST", `/api/approvals/${pending[0]!.id}`, { decision: "allow" });
    s = await idle();
    expect(sent).toEqual(["also add tests"]);
    expect(s.messages.at(-1).blocks[0].text).toBe("Sent.");

    // A reply that only announces a tool call gets one reminder (to the model only), then the tool runs.
    model.requests.length = 0;
    script.push(
      { role: "assistant", content: "Let me check the chats in that project." },
      call("list_chats", {}, "after-nudge"),
      { role: "assistant", content: "One chat: Fix login redirect." },
    );
    await api("POST", "/api/assistant", { text: "anything in the login project?" });
    s = await idle();
    expect(model.requests).toHaveLength(3);
    expect(model.requests[1]!.messages.at(-1)).toMatchObject({ role: "system", content: expect.stringMatching(/didn't call a tool/) });
    expect(model.requests[2]!.messages.at(-1)).toMatchObject({ role: "tool" }); // only once
    expect(s.messages.at(-1).blocks[0].text).toBe("One chat: Fix login redirect.");
    expect(JSON.stringify(s.messages)).not.toMatch(/didn't call a tool/);
    // A plain answer isn't nudged.
    model.requests.length = 0;
    script.push({ role: "assistant", content: "Hi! Ask me about your chats." });
    await api("POST", "/api/assistant", { text: "hi" });
    await idle();
    expect(model.requests).toHaveLength(1);

    // Without a model: a clear message.
    delete config.provider;
    expect((await api("POST", "/api/assistant", { text: "hi" })).body.error).toMatch(/Settings → Harness model/);
  });
});
