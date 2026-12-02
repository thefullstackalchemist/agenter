import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { platform, Store, type AgentAdapter, type AgentersConfig, type ChatRun, type ChatStreamEvent, type ScoutRunOptions } from "@agenters/core";
import { createDaemon, type Daemon } from "../src/server.js";
import { classifyTool, sanitizeAllowed } from "../src/scouts/safety.js";
import { kitById, parseKeyValues, splitCommand } from "../src/scouts/kits.js";
import { probeConnector, scrub } from "../src/scouts/probe.js";
import { secretFragments } from "../src/scouts/store.js";

const FAKE_MCP = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-mcp.mjs");
const config: AgentersConfig = { version: 1, port: 0, token: "t", approvals: { enabled: false, timeoutSec: 2 } };
const auth = { authorization: "Bearer t", "content-type": "application/json" };

describe("tool safety", () => {
  it("never lets a writing tool through, whatever else the name says", () => {
    expect(classifyTool({ name: "find", annotations: { readOnlyHint: true } }).safety).toBe("read");
    expect(classifyTool({ name: "list-collections" }).safety).toBe("read");
    expect(classifyTool({ name: "atlas-create-cluster" }).safety).toBe("write");
    expect(classifyTool({ name: "get_and_delete" }).safety).toBe("write");
    expect(classifyTool({ name: "updateDocs", annotations: { readOnlyHint: true } }).safety).toBe("write");
    expect(classifyTool({ name: "anything", annotations: { destructiveHint: true } }).safety).toBe("write");
    expect(classifyTool({ name: "summarize" }).safety).toBe("unknown");
    expect(classifyTool({ name: "get_monitors" }, kitById("datadog")).safety).toBe("read");
    expect(classifyTool({ name: "unmute_host" }, kitById("datadog")).safety).toBe("write");
    expect(classifyTool({ name: "platform_core_execute_esql" }, kitById("elastic")).safety).toBe("read");
  });

  it("drops write tools and bad names from a saved allow list", () => {
    expect(sanitizeAllowed(["find", "delete-many", "summarize", "mcp__x__y; rm", "find"])).toEqual(["find", "summarize"]);
  });
});

describe("kits", () => {
  it("builds connectors with read-only flags and pinned versions", () => {
    const mongo = kitById("mongodb")!.connector({ connectionString: "mongodb://u:p@h/db" });
    expect(mongo).toMatchObject({ type: "stdio", command: "npx", env: { MDB_MCP_CONNECTION_STRING: "mongodb://u:p@h/db", MDB_MCP_READ_ONLY: "true" } });
    expect((mongo as { args: string[] }).args).toContain("--readOnly");
    expect((mongo as { args: string[] }).args.some((a) => /@\d+\.\d+\.\d+$/.test(a))).toBe(true);
    expect(kitById("elastic")!.connector({ mode: "kibana", kibanaUrl: "https://kb.example/", apiKey: "k" })).toEqual({ type: "http", url: "https://kb.example/api/agent_builder/mcp", headers: { Authorization: "ApiKey k" } });
    expect(kitById("custom")!.connector({ transport: "none" })).toBeNull();
    expect(kitById("custom")!.connector({ transport: "stdio", command: `node "/a b/s.js" --read-only`, env: "A=1\n# c\nB = two" })).toEqual({ type: "stdio", command: "node", args: ["/a b/s.js", "--read-only"], env: { A: "1", B: "two" } });
  });

  it("parses helpers", () => {
    expect(parseKeyValues("X=1\n\nY=a=b")).toEqual({ X: "1", Y: "a=b" });
    expect(splitCommand(`a 'b c' "d"`)).toEqual(["a", "b c", "d"]);
    expect(secretFragments("mongodb+srv://reader:p%40ss@x/db")).toEqual(expect.arrayContaining(["mongodb+srv://reader:p%40ss@x/db", "p%40ss", "p@ss"]));
    expect(scrub("failed: mongodb://u:hunter22@x", ["hunter22"])).toBe("failed: mongodb://u:[REDACTED]@x");
  });
});

describe("connector probe", () => {
  it("lists tools over stdio, skipping non-JSON output", async () => {
    const r = await probeConnector({ type: "stdio", command: process.execPath, args: [FAKE_MCP], env: {} }, { timeoutMs: 10_000 });
    expect(r.ok).toBe(true);
    expect(r.server).toBe("fake 1.0");
    expect(r.tools.map((t) => t.name)).toEqual(["find", "delete-many", "mute_host", "summarize", "get_and_delete"]);
  });

  it("reports a server error", async () => {
    const r = await probeConnector({ type: "stdio", command: process.execPath, args: [FAKE_MCP], env: { FAKE_FAIL: "bob" } }, { timeoutMs: 10_000 });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("auth failed for bob") });
  });

  it("reports a command that doesn't exist", async () => {
    const r = await probeConnector({ type: "stdio", command: "agenters-no-such-command", args: [], env: {} }, { timeoutMs: 5_000 });
    expect(r.ok).toBe(false);
  });

  it("speaks streamable HTTP (SSE answers and session ids) and passes headers", async () => {
    const seen: string[] = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push(String(req.headers.authorization));
        const m = JSON.parse(body);
        if (m.id === undefined) return res.writeHead(202).end();
        const result = m.method === "initialize" ? { serverInfo: { name: "remote" } } : { tools: [{ name: "search", annotations: { readOnlyHint: true } }] };
        res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "s1" });
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: m.id, result })}\n\n`);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const r = await probeConnector({ type: "http", url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: "ApiKey k" } }, { timeoutMs: 5_000 });
    server.close();
    expect(r).toMatchObject({ ok: true, server: "remote", tools: [{ name: "search" }] });
    expect(new Set(seen)).toEqual(new Set(["ApiKey k"]));
  });
});

/** A scout-capable adapter that records how it was started and lets the test drive events. */
function fakeAdapter() {
  const calls: ScoutRunOptions[] = [];
  const sent: string[] = [];
  let emit: (ev: ChatStreamEvent) => void = () => {};
  let closed = false;
  const run: ChatRun = { sessionId: undefined, pid: undefined, send: (t) => void sent.push(t), interrupt() {}, close: () => void (closed = true), on: (l) => ((emit = l), () => {}) };
  const adapter: AgentAdapter = {
    id: "fake",
    displayName: "Fake",
    chat: {
      available: () => ({ ok: true, command: "fake" }),
      start: () => run,
      startScout: (o) => {
        calls.push(o);
        return run;
      },
    },
  };
  return { adapter, calls, sent, emit: (ev: ChatStreamEvent) => emit(ev), isClosed: () => closed };
}

describe("scouts API", () => {
  let daemon: Daemon;
  afterEach(() => daemon?.close());

  async function boot(adapter: AgentAdapter) {
    daemon = createDaemon({ store: new Store(":memory:"), config: structuredClone(config), adapters: new Map([["fake", adapter]]), log: () => {}, syncHistory: false, usagePollMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    const call = async (method: string, p: string, body?: unknown) => {
      const r = await fetch(base + p, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };
    return call;
  }

  it("saves secrets outside the scout file, never returns them, and runs read-only with a private connector config", async () => {
    const f = fakeAdapter();
    const call = await boot(f.adapter);
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "scout-proj-"));
    const created = await call("POST", "/api/scouts", {
      kit: "mongodb",
      name: "Mongo prod",
      project,
      values: { connectionString: "should-not-be-stored-here" },
      secrets: { connectionString: "mongodb://reader:s3cretpw@db.example/app" },
      allowedTools: ["find", "aggregate", "delete-many", "drop-database"],
    });
    expect(created.status).toBe(200);
    const scout = created.body.scout;
    expect(scout).toMatchObject({ id: "mongo-prod", secrets: { connectionString: true }, allowedTools: ["find", "aggregate"], values: {} });
    const onDisk = fs.readFileSync(path.join(process.env.AGENTERS_HOME!, "scouts", "mongo-prod.json"), "utf8");
    expect(onDisk).not.toContain("s3cretpw");
    expect(onDisk).not.toContain("should-not-be-stored-here");
    expect(JSON.stringify((await call("GET", "/api/scouts")).body)).not.toContain("s3cretpw");

    const asked = await call("POST", "/api/scouts/mongo-prod/ask", { text: "Which indexes are unused?" });
    expect(asked.status).toBe(200);
    const conv = asked.body.conversationId;
    const opts = f.calls[0]!;
    expect(opts).toMatchObject({ cwd: project, prompt: "Which indexes are unused?", allowedTools: ["find", "aggregate"] });
    expect(opts.instructions).toContain("You can only read");
    const cfg = fs.readFileSync(opts.mcpConfigFile!, "utf8");
    expect(JSON.parse(cfg).mcpServers.scout.env.MDB_MCP_CONNECTION_STRING).toBe("mongodb://reader:s3cretpw@db.example/app");
    if (process.platform !== "win32") expect(fs.statSync(opts.mcpConfigFile!).mode & 0o077).toBe(0);

    // Output that echoes the password is scrubbed in the log.
    f.emit({ type: "message", message: { id: "a1", role: "assistant", blocks: [{ type: "text", text: "connected as reader:s3cretpw" }] } });
    f.emit({ type: "turn_end", ok: true });
    // Follow-up goes to the same process.
    expect((await call("POST", "/api/scouts/mongo-prod/ask", { text: "And the slow ones?", conversationId: conv })).status).toBe(200);
    expect(f.sent).toEqual(["And the slow ones?"]);

    const log = await call("GET", `/api/scouts/mongo-prod/conversations/${conv}`);
    expect(log.body.summary).toMatchObject({ title: "Which indexes are unused?", active: true, turns: 2 });
    expect(JSON.stringify(log.body)).not.toContain("s3cretpw");

    // Ending removes the connector config; the conversation can't be continued, only a new one started.
    expect((await call("POST", `/api/scouts/mongo-prod/conversations/${conv}/stop`)).body.ok).toBe(true);
    expect(f.isClosed()).toBe(true);
    expect(fs.existsSync(opts.mcpConfigFile!)).toBe(false);
    expect((await call("POST", "/api/scouts/mongo-prod/ask", { text: "more?", conversationId: conv })).status).toBe(409);
    expect((await call("GET", "/api/scouts/mongo-prod/conversations")).body.conversations).toHaveLength(1);

    // Deleting removes the secret too.
    await call("DELETE", "/api/scouts/mongo-prod");
    expect(platform.createSecretStore(path.join(process.env.AGENTERS_HOME!, "secrets.json")).get("scout:mongo-prod:connectionString")).toBeUndefined();
  });

  it("refuses to start a scout whose required settings are missing", async () => {
    const call = await boot(fakeAdapter().adapter);
    await call("POST", "/api/scouts", { kit: "datadog", name: "DD", project: os.tmpdir(), secrets: { apiKey: "x" } });
    const r = await call("POST", "/api/scouts/dd/ask", { text: "errors?" });
    expect(r).toMatchObject({ status: 400, body: { error: expect.stringContaining("Application key") } });
  });

  it("probes a custom connector and classifies its tools", async () => {
    const call = await boot(fakeAdapter().adapter);
    const r = await call("POST", "/api/scouts/probe", { kit: "custom", values: { transport: "stdio", command: `"${process.execPath}" "${FAKE_MCP}"` } });
    expect(r.body.ok).toBe(true);
    expect(Object.fromEntries(r.body.tools.map((t: { name: string; safety: string }) => [t.name, t.safety]))).toEqual({
      find: "read",
      "delete-many": "write",
      mute_host: "write",
      summarize: "unknown",
      get_and_delete: "write",
    });
  });

  it("scrubs secrets out of probe errors", async () => {
    const call = await boot(fakeAdapter().adapter);
    const r = await call("POST", "/api/scouts/probe", { kit: "custom", values: { transport: "stdio", command: `"${process.execPath}" "${FAKE_MCP}"` }, secrets: { env: "FAKE_FAIL=topsecretvalue" } });
    expect(r.body.ok).toBe(false);
    expect(r.body.error).toContain("[REDACTED]");
    expect(r.body.error).not.toContain("topsecretvalue");
  });
});

describe("settings: model provider", () => {
  let daemon: Daemon;
  afterEach(() => daemon?.close());

  it("tests OpenRouter-style providers, stores the key outside config and never returns it", async () => {
    const fake = http.createServer((req, res) => {
      const ok = req.headers.authorization === "Bearer sk-or-good";
      if (req.url === "/v1/key") return res.writeHead(ok ? 200 : 401, { "content-type": "application/json" }).end(JSON.stringify({ data: { label: "dev", limit_remaining: 4.5 } }));
      if (req.url === "/v1/models") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "z/model" }, { id: "a/model" }] }));
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    const provider = `http://127.0.0.1:${(fake.address() as { port: number }).port}/v1`;
    const configFile = path.join(process.env.AGENTERS_HOME!, "config-provider-test.json");
    daemon = createDaemon({ store: new Store(":memory:"), config: structuredClone(config), configFile, adapters: new Map(), log: () => {}, syncHistory: false, usagePollMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    const call = async (method: string, p: string, body?: unknown) => (await fetch(base + p, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) })).json();

    expect(await call("POST", "/api/settings/provider/test", { kind: "openrouter", baseUrl: provider, apiKey: "sk-or-bad" })).toMatchObject({ ok: false, error: expect.stringContaining("rejected") });
    expect(await call("POST", "/api/settings/provider/test", { kind: "openrouter", baseUrl: provider, apiKey: "sk-or-good" })).toEqual({ ok: true, models: ["a/model", "z/model"], detail: "key “dev” · $4.50 left" });
    const saved = await call("PUT", "/api/settings/provider", { kind: "openrouter", baseUrl: provider, model: "a/model", apiKey: "sk-or-good" });
    expect(saved.provider).toEqual({ kind: "openrouter", baseUrl: provider, model: "a/model", hasKey: true });
    expect(fs.readFileSync(configFile, "utf8")).not.toContain("sk-or-good");
    expect(JSON.stringify(await call("GET", "/api/settings"))).not.toContain("sk-or-good");
    // A saved key is used when the form leaves it blank.
    expect((await call("POST", "/api/settings/provider/test", { kind: "openrouter", baseUrl: provider })).ok).toBe(true);
    // Keys never go over plain http to a remote host.
    expect((await call("POST", "/api/settings/provider/test", { kind: "openrouter", baseUrl: "http://example.com/v1", apiKey: "x" })).error).toMatch(/https/);
    fake.close();
  });

  it("explains when Ollama isn't running", async () => {
    daemon = createDaemon({ store: new Store(":memory:"), config: structuredClone(config), adapters: new Map(), log: () => {}, syncHistory: false, usagePollMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    const r = await (await fetch(`${base}/api/settings/provider/test`, { method: "POST", headers: auth, body: JSON.stringify({ kind: "ollama", baseUrl: "http://127.0.0.1:1/v1" }) })).json();
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Ollama isn't running") });
  });
});
