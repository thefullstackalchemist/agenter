import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listLiveClaude, stopLiveClaude } from "../src/index.js";

let dir: string;
const children: ReturnType<typeof spawn>[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "agenters-live-"));
  process.env.CLAUDE_CONFIG_DIR = dir;
  fs.mkdirSync(path.join(dir, "sessions"));
});
afterEach(() => {
  delete process.env.CLAUDE_CONFIG_DIR;
  for (const c of children) c.kill("SIGKILL");
  fs.rmSync(dir, { recursive: true, force: true });
});

const sleeper = () => {
  const c = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
  children.push(c);
  return c.pid!;
};

describe("live Claude processes", () => {
  it("lists only registry entries whose process is alive", () => {
    const pid = sleeper();
    fs.writeFileSync(path.join(dir, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: "abc", cwd: "/repo", kind: "interactive", startedAt: 1 }));
    fs.writeFileSync(path.join(dir, "sessions", "999999.json"), JSON.stringify({ pid: 999999, sessionId: "dead" }));
    fs.writeFileSync(path.join(dir, "sessions", "junk.json"), "not json");
    expect(listLiveClaude()).toEqual([{ agent: "claude-code", pid, externalSessionId: "abc", cwd: "/repo", kind: "interactive", startedAt: new Date(1).toISOString() }]);
  });

  it("stops a registered process ('Continue here') but refuses pids not in the registry", async () => {
    const registered = sleeper();
    const stranger = sleeper();
    fs.writeFileSync(path.join(dir, "sessions", `${registered}.json`), JSON.stringify({ pid: registered, sessionId: "abc" }));
    expect(await stopLiveClaude(registered, 5000)).toBe(true);
    expect(await stopLiveClaude(stranger, 500)).toBe(false);
    expect(() => process.kill(stranger, 0)).not.toThrow(); // still alive
  });
});
