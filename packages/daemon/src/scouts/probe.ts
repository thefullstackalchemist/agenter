/**
 * Test a scout's connector and list its tools, without any model: speaks just enough MCP
 * (initialize → notifications/initialized → tools/list) over stdio or streamable HTTP.
 * Spec: https://modelcontextprotocol.io/specification (2025-06-18).
 */
import { spawn } from "node:child_process";
import { VERSION } from "../version.js";
import type { McpServerSpec } from "./kits.js";
import type { RawTool } from "./safety.js";

const PROTOCOL = "2025-06-18";
const CLIENT = { name: "agenters", version: VERSION };

export interface ProbeResult {
  ok: boolean;
  tools: RawTool[];
  server?: string;
  error?: string;
}

type Rpc = (method: string, params?: unknown) => Promise<unknown>;

async function listTools(rpc: Rpc, notify: (method: string) => Promise<void>): Promise<{ tools: RawTool[]; server?: string }> {
  const init = (await rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT })) as { serverInfo?: { name?: string; version?: string } };
  await notify("notifications/initialized");
  const tools: RawTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = (await rpc("tools/list", cursor ? { cursor } : {})) as { tools?: RawTool[]; nextCursor?: string };
    for (const t of r.tools ?? []) if (t && typeof t.name === "string") tools.push({ name: t.name, description: t.description, annotations: t.annotations });
    if (!r.nextCursor) break;
    cursor = r.nextCursor;
  }
  const s = init.serverInfo;
  return { tools, server: s?.name ? `${s.name}${s.version ? ` ${s.version}` : ""}` : undefined };
}

function probeStdio(spec: Extract<McpServerSpec, { type: "stdio" }>, timeoutMs: number, env: NodeJS.ProcessEnv): Promise<ProbeResult> {
  return new Promise((resolve) => {
    let done = false;
    let stderr = "";
    let buf = "";
    let nextId = 1;
    const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
    const proc = spawn(spec.command, spec.args, { env: { ...env, ...spec.env }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const finish = (r: ProbeResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const p of pending.values()) p.fail(new Error("closed"));
      proc.stdin.end();
      proc.kill();
      resolve(r);
    };
    const fail = (msg: string) => finish({ ok: false, tools: [], error: msg + (stderr.trim() ? `\n${stderr.trim().slice(-1500)}` : "") });
    const timer = setTimeout(() => fail(`The connector didn't answer within ${Math.round(timeoutMs / 1000)}s.`), timeoutMs);
    proc.on("error", (e) => fail(`Couldn't start \`${spec.command}\`: ${e.message}`));
    proc.on("exit", (code) => fail(`The connector exited (code ${code}) before listing its tools.`));
    proc.stderr.setEncoding("utf8").on("data", (c: string) => (stderr = (stderr + c).slice(-8000)));
    proc.stdout.setEncoding("utf8").on("data", (c: string) => {
      buf += c;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const m = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
          const p = typeof m.id === "number" ? pending.get(m.id) : undefined;
          if (!p) continue;
          pending.delete(m.id!);
          if (m.error) p.fail(new Error(m.error.message ?? "error"));
          else p.ok(m.result);
        } catch {
          /* servers sometimes log to stdout; ignore non-JSON lines */
        }
      }
    });
    const write = (o: object) => proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
    const rpc: Rpc = (method, params) =>
      new Promise((ok, failRpc) => {
        const id = nextId++;
        pending.set(id, { ok, fail: failRpc });
        write({ id, method, params });
      });
    listTools(rpc, async (method) => void write({ method })).then(
      (r) => finish({ ok: true, ...r }),
      (e: Error) => fail(e.message),
    );
  });
}

/** Read a JSON-RPC response from a JSON body or an SSE stream (streamable HTTP may answer either way). */
async function readRpcResponse(r: Response, id: number): Promise<unknown> {
  const type = r.headers.get("content-type") ?? "";
  const text = await r.text();
  const messages: { id?: number; result?: unknown; error?: { message?: string } }[] = [];
  if (type.includes("text/event-stream")) {
    for (const frame of text.split(/\r?\n\r?\n/)) {
      const data = frame.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
      if (data) messages.push(JSON.parse(data));
    }
  } else if (text.trim()) {
    const parsed = JSON.parse(text);
    messages.push(...(Array.isArray(parsed) ? parsed : [parsed]));
  }
  const m = messages.find((x) => x.id === id);
  if (!m) throw new Error("no response from the server");
  if (m.error) throw new Error(m.error.message ?? "error");
  return m.result;
}

async function probeHttp(spec: Extract<McpServerSpec, { type: "http" }>, timeoutMs: number): Promise<ProbeResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let session: string | undefined;
  let nextId = 1;
  const headers = () => ({
    ...spec.headers,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL,
    ...(session ? { "mcp-session-id": session } : {}),
  });
  const post = async (body: object) => {
    const r = await fetch(spec.url, { method: "POST", headers: headers(), body: JSON.stringify({ jsonrpc: "2.0", ...body }), signal });
    if (!r.ok && r.status !== 202) {
      const detail = (await r.text().catch(() => "")).slice(0, 300);
      throw new Error(r.status === 401 || r.status === 403 ? `The server refused the credentials (HTTP ${r.status}).` : `HTTP ${r.status}${detail ? `: ${detail}` : ""}`);
    }
    session = r.headers.get("mcp-session-id") ?? session;
    return r;
  };
  try {
    const rpc: Rpc = async (method, params) => {
      const id = nextId++;
      return readRpcResponse(await post({ id, method, params }), id);
    };
    const r = await listTools(rpc, async (method) => void (await post({ method })));
    return { ok: true, ...r };
  } catch (e) {
    const err = e as Error;
    return { ok: false, tools: [], error: err.name === "TimeoutError" ? `The server didn't answer within ${Math.round(timeoutMs / 1000)}s.` : err.message };
  }
}

export function probeConnector(spec: McpServerSpec, opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<ProbeResult> {
  const timeoutMs = opts.timeoutMs ?? 90_000; // first `npx -y` run downloads the package
  return spec.type === "stdio" ? probeStdio(spec, timeoutMs, opts.env ?? process.env) : probeHttp(spec, timeoutMs);
}

/** Remove known secret values from text (connector errors sometimes echo a connection string). */
export function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("[REDACTED]");
  return out;
}
