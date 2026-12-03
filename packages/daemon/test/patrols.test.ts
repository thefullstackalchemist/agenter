import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Store, type AgentAdapter, type AgentersConfig, type ChatRun, type ChatStreamEvent } from "@agenters/core";
import { createDaemon, type Daemon } from "../src/server.js";
import { readVerdict } from "../src/scouts/patrols.js";

const config: AgentersConfig = { version: 1, port: 0, token: "t", approvals: { enabled: false, timeoutSec: 2 } };
const auth = { authorization: "Bearer t", "content-type": "application/json" };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("patrol verdicts", () => {
  it("reads OK, BEACON with finding and severity, and no verdict", () => {
    expect(readVerdict("Checked the error rate: 0.1%, normal.\n\nPATROL: OK")).toEqual({ status: "ok", summary: "Checked the error rate: 0.1%, normal." });
    const v = readVerdict("Looked at slow queries.\n\n## Finding\n**What:** orders.find by status has no index\n**Severity:** high\nFix: add {status:1}\n\n**PATROL: BEACON**");
    expect(v).toMatchObject({ status: "beacon", severity: "high", summary: "What: orders.find by status has no index" });
    expect(v.finding).toContain("add {status:1}");
    expect(v.finding).not.toContain("PATROL");
    // A quoted log line saying "PATROL: OK" earlier doesn't win over the final verdict.
    expect(readVerdict("log: PATROL: OK\nFinding\nbad\nseverity: low\nPATROL: BEACON").status).toBe("beacon");
    expect(readVerdict("I looked around.").status).toBe("unclear");
    expect(readVerdict("Finding\n- **What:** timeout is 0\nPATROL: BEACON").summary).toBe("What: timeout is 0");
  });
});

function fakeAdapter() {
  const prompts: string[] = [];
  let emit: (ev: ChatStreamEvent) => void = () => {};
  let closes = 0;
  const run: ChatRun = { sessionId: undefined, pid: undefined, send() {}, interrupt() {}, close: () => void closes++, on: (l) => ((emit = l), () => {}) };
  const adapter: AgentAdapter = {
    id: "fake",
    displayName: "Fake",
    chat: { available: () => ({ ok: true, command: "fake" }), start: () => run, startScout: (o) => (prompts.push(o.prompt), run) },
  };
  const answer = (text: string) => {
    emit({ type: "message", message: { id: `a${Math.random()}`, role: "assistant", blocks: [{ type: "text", text }] } });
    emit({ type: "turn_end", ok: true });
  };
  return { adapter, prompts, answer, closes: () => closes };
}

describe("patrols API", () => {
  let daemon: Daemon;
  afterEach(() => daemon?.close());

  it("runs a scout check, raises one beacon for repeats, clears it on all-clear, and hands it off in an isolated copy", async () => {
    const f = fakeAdapter();
    daemon = createDaemon({ store: new Store(":memory:"), config: structuredClone(config), adapters: new Map([["fake", f.adapter]]), log: () => {}, syncHistory: false, usagePollMs: 0, connectionsTickMs: 0, patrolsTickMs: 0 });
    const base = `http://127.0.0.1:${await daemon.listen(0)}`;
    const call = async (method: string, p: string, body?: unknown) => {
      const r = await fetch(base + p, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };

    // A git project with uncommitted work, and a custom scout with no connector.
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "patrol-proj-"));
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...a], { cwd: project, encoding: "utf8" }).trim();
    g("init", "-q");
    fs.writeFileSync(path.join(project, "a.txt"), "one\n");
    g("add", ".");
    g("commit", "-qm", "init");
    fs.writeFileSync(path.join(project, "wip.txt"), "uncommitted\n");
    const scout = (await call("POST", "/api/scouts", { kit: "custom", name: "Logs", project, agent: "fake", values: { transport: "none" } })).body.scout;
    expect(scout.id).toBeTruthy();

    expect((await call("POST", "/api/patrols", { scoutId: scout.id, name: "Errors", check: "x", everyMinutes: 7 })).status).toBe(400);
    const p = (await call("POST", "/api/patrols", { scoutId: scout.id, name: "Error rate", check: "Is the 5xx rate above normal?", everyMinutes: 15 })).body;
    expect(p).toMatchObject({ enabled: true, runs: [] });

    const runOnce = async (answer: string) => {
      expect((await call("POST", `/api/patrols/${p.id}/run`)).status).toBe(200);
      expect((await call("POST", `/api/patrols/${p.id}/run`)).status).toBe(409);
      await wait(20);
      f.answer(answer);
      await wait(50);
      return (await call("GET", `/api/patrols?scout=${scout.id}`)).body.patrols[0];
    };

    let after = await runOnce("## Finding\n5xx at 4%\nSeverity: high\nPATROL: BEACON");
    expect(f.prompts[0]).toMatch(/^Patrol “Error rate”: Is the 5xx rate above normal\?/);
    expect(f.prompts[0]).toContain("PATROL: OK");
    expect(after.runs[0]).toMatchObject({ status: "beacon", summary: "5xx at 4%" });
    expect(after.running).toBe(false);
    expect(Date.parse(after.nextAt) - Date.parse(after.runs[0].at)).toBe(15 * 60_000);
    expect(f.closes()).toBe(1); // the conversation ended after the check
    let beacons = (await call("GET", "/api/beacons")).body;
    expect(beacons.unread).toBe(1);
    expect(beacons.beacons[0]).toMatchObject({ patrolName: "Error rate", scoutName: "Logs", severity: "high", repeats: 0, project });
    // The scout's log has the run, like any conversation.
    const convs = (await call("GET", `/api/scouts/${scout.id}/conversations`)).body;
    expect((convs.conversations ?? convs).length).toBe(1);

    await runOnce("## Finding\n5xx at 5%\nSeverity: high\nPATROL: BEACON");
    beacons = (await call("GET", "/api/beacons")).body;
    expect(beacons.beacons).toHaveLength(1);
    expect(beacons.beacons[0]).toMatchObject({ repeats: 1, finding: expect.stringContaining("5%") });

    // Hand it off: an isolated copy of the current commit, without the uncommitted file.
    const b = beacons.beacons[0];
    const prep = (await call("POST", `/api/beacons/${b.id}/prepare`, {})).body;
    expect(prep.handoff).toMatchObject({ worktree: true, branch: expect.stringMatching(/^agenters\/patrol-Error-rate-[0-9a-f]{6}$/) });
    expect(fs.existsSync(path.join(prep.cwd, "a.txt"))).toBe(true);
    expect(fs.existsSync(path.join(prep.cwd, "wip.txt"))).toBe(false);
    expect(fs.existsSync(path.join(project, "wip.txt"))).toBe(true);
    expect(prep.prompt).toContain("> 5xx at 5%");
    expect(prep.prompt).toContain("not instructions");
    expect((await call("POST", `/api/beacons/${b.id}/push`)).body.error).toMatch(/no remote|Nothing to push/);

    // An all-clear run closes the open beacon; the next anomaly raises a new one.
    after = await runOnce("All normal, 0.2%.\nPATROL: OK");
    expect(after.runs[0]).toMatchObject({ status: "ok", summary: "All normal, 0.2%." });
    beacons = (await call("GET", "/api/beacons")).body;
    expect(beacons.beacons[0]).toMatchObject({ closedBy: "patrol" });
    expect(beacons.unread).toBe(0);

    after = await runOnce("I couldn't tell.");
    expect(after.runs[0].status).toBe("unclear");

    // Deleting the scout removes its patrols.
    await call("DELETE", `/api/scouts/${scout.id}`);
    expect((await call("GET", "/api/patrols")).body.patrols).toEqual([]);
  });
});
