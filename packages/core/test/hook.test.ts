import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUNDLED_HOOK_SCRIPT } from "../src/index.js";

let home: string;
beforeEach(() => (home = fs.mkdtempSync(path.join(os.tmpdir(), "agenters-hook-"))));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const run = (input: string) =>
  spawnSync(process.execPath, [BUNDLED_HOOK_SCRIPT, "claude-code"], { input, env: { ...process.env, AGENTERS_HOME: home }, encoding: "utf8", timeout: 10000 });

describe("hook script fails open", () => {
  it("exits 0 silently with no config", () => {
    const r = run(JSON.stringify({ hook_event_name: "Stop", session_id: "x" }));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("exits 0 silently and quickly when the daemon is down", () => {
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ port: 1, token: "t", approvals: { enabled: true, timeoutSec: 30 } }));
    const t0 = Date.now();
    const r = run(JSON.stringify({ hook_event_name: "PermissionRequest", session_id: "x", tool_name: "Bash", tool_input: {} }));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("exits 0 on invalid JSON input", () => {
    expect(run("not json").status).toBe(0);
  });

  it("forwards the payload with the token and prints only a valid decision", async () => {
    let received: { auth?: string; body?: string } = {};
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        received = { auth: req.headers.authorization, body };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ hookOutput: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "no" } } } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ port, token: "tok", approvals: { enabled: true, timeoutSec: 5 } }));
    const { spawn } = await import("node:child_process");
    const out = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
      const p = spawn(process.execPath, [BUNDLED_HOOK_SCRIPT, "claude-code"], { env: { ...process.env, AGENTERS_HOME: home } });
      let stdout = "";
      p.stdout.on("data", (c) => (stdout += c));
      p.on("close", (code) => resolve({ code, stdout }));
      p.stdin.end(JSON.stringify({ hook_event_name: "PermissionRequest", session_id: "x", tool_name: "Bash", tool_input: { command: "ls" } }));
    });
    server.close();
    expect(out.code).toBe(0);
    expect(received.auth).toBe("Bearer tok");
    expect(JSON.parse(received.body!)).toMatchObject({ agent: "claude-code", payload: { tool_name: "Bash" } });
    expect(JSON.parse(out.stdout)).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "no" } } });
  });
});
