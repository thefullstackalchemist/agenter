import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store, type AgentAdapter, type ChatRun, type ChatStartOptions, type RemoteEvent, type SecretStore } from "@agenters/core";
import { assistantTools, type ToolCtx } from "../src/assistant/tools.js";
import { ChatManager } from "../src/chats.js";
import { ConnectionsService } from "../src/githost/service.js";
import { setVariantResolver } from "../src/services/projects.js";
import { VariantService } from "../src/variants.js";

const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...a], { cwd, encoding: "utf8" }).trim();
const noSecrets: SecretStore = { kind: "file", get: () => undefined, set() {}, delete() {} };
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

describe("assistant repo tools", () => {
  it("lists pipeline failures, and fixes on a new branch in a variant", async () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "assistant-repo-")));
    const remote = path.join(tmp, "remote.git");
    g(tmp, "init", "--bare", "-q", remote);
    // The project folder is named differently from the repo, as often happens.
    const clone = path.join(tmp, "storefront");
    fs.mkdirSync(clone);
    g(clone, "init", "-q");
    fs.writeFileSync(path.join(clone, "a.txt"), "1\n");
    g(clone, "add", ".");
    g(clone, "commit", "-qm", "init");
    g(clone, "remote", "add", "origin", "https://github.com/o/shop.git");
    g(clone, "config", `url.${remote}.insteadOf`, "https://github.com/o/shop.git");
    g(clone, "push", "-q", "origin", "main", "main:refs/heads/feat/a");

    fs.writeFileSync(path.join(tmp, "connections.json"), JSON.stringify([{ id: "c1", kind: "github", account: "me", accountId: "1", baseUrl: "https://api.github.com", repos: ["o/shop"], createdAt: "", cursors: {} }]));
    const at = new Date().toISOString();
    const events: RemoteEvent[] = [
      { id: "ci1", connectionId: "c1", host: "github", repo: "o/shop", type: "ci.failed", at, url: "https://github.com/o/shop/actions/runs/1", ci: { name: "Tests", branch: "feat/a", result: "failure" } },
      { id: "pr1", connectionId: "c1", host: "github", repo: "o/shop", type: "pr.comment", at, url: "https://github.com/o/shop/pull/3", author: "alice", body: "Rename foo please.", pr: { number: 3, branch: "feat/a", base: "main", mine: true } },
    ];
    fs.writeFileSync(path.join(tmp, "events.json"), JSON.stringify(events));
    const connections = new ConnectionsService(path.join(tmp, "connections.json"), path.join(tmp, "events.json"), noSecrets, () => {}, () => {});
    const variants = new VariantService(path.join(tmp, "variants.json"), () => path.join(tmp, "variants"), () => {}, () => {});
    setVariantResolver((cwd) => variants.forPath(cwd)?.project);
    const store = new Store(":memory:");
    store.upsertHistorySession({ id: "fake:old", agent: "fake", externalId: "old", cwd: clone, projectDir: clone, startedAt: at, lastSeen: at });
    const starts: ChatStartOptions[] = [];
    const run: ChatRun = { sessionId: "s1", pid: undefined, send() {}, interrupt() {}, close() {}, on: () => () => {} };
    const adapter: AgentAdapter = { id: "fake", displayName: "Fake", chat: { available: () => ({ ok: true, command: "fake" }), start: (o) => (starts.push(o), run) } };
    const adapters = new Map([["fake", adapter]]);
    const chats = new ChatManager(adapters, store, () => {});
    const ctx = { store, connections, variants, chats, adapters, live: { forSession: () => null }, drivenSessions: new Set(), log: () => {} } as unknown as ToolCtx;
    const tools = assistantTools(ctx);
    const call = async (name: string, args: object) => JSON.parse(String(await tools[name]!.lc.invoke(args)));

    // "Does shop have any pipeline failures?"
    expect(await call("repo_events", { repo: "shop", kind: "ci_failed" })).toEqual([expect.objectContaining({ id: "ci1", type: "ci.failed", pipeline: "Tests", branch: "feat/a" })]);
    await expect(call("repo_events", { repo: "nope" })).rejects.toThrow(/isn't a watched repo or a project. Watched repos: o\/shop.*Settings → Connections/);
    // Asked by the project's name: matched to the repo through the clone's remote.
    expect(await call("repo_events", { repo: "storefront", kind: "ci_failed" })).toEqual([expect.objectContaining({ id: "ci1" })]);

    // "Fix the comment": what you approve says where it runs; your checkout and the PR branch stay as they are.
    const summary = await tools.fix_failure!.describe!({ event_id: "pr1" });
    expect(summary).toMatch(/^Have Fake fix alice's comment on PR #3 in o\/shop, on a new branch fix-review\/feat\/a-\w+ \(from feat\/a\)$/);
    expect(await call("fix_failure", { event_id: "pr1" })).toMatchObject({ started: true, variant: expect.stringMatching(/^fix-review\/feat\/a-/) });
    await until(() => starts.length > 0);
    const h = connections.getEvent("pr1")!.handoff!;
    expect(h).toMatchObject({ newBranch: true, worktree: true, pushTo: expect.stringMatching(/^fix-review\//) });
    expect(starts[0]).toMatchObject({ cwd: h.cwd });
    expect(starts[0]!.prompt).toContain("> Rename foo please.");
    expect(g(h.cwd, "rev-parse", "--abbrev-ref", "HEAD")).toBe(h.pushTo);
    expect(g(clone, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    chats.closeAll();
  });
});
