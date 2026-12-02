import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as claudeCode from "../src/index.js";
import { platform } from "@agenters/core";
const ClaudeCodeAdapter = class { constructor() { return claudeCode.claudeHooks; } } as unknown as new () => typeof claudeCode.claudeHooks;

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agenters-settings-"));
  process.env.AGENTERS_HOME = path.join(tmp, "agenters");
});
afterEach(() => {
  delete process.env.AGENTERS_HOME;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const userHooks = {
  model: "opus",
  permissions: { allow: ["Bash(npm test)"] },
  hooks: {
    PostToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "/my/format.sh" }] }],
    Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
  },
};

describe("Claude settings merge", () => {
  it("adds hooks, preserves existing ones, backs up, and is idempotent", () => {
    const adapter = new ClaudeCodeAdapter();
    const configDir = path.join(tmp, "claude");
    fs.mkdirSync(configDir);
    const file = path.join(configDir, "settings.json");
    fs.writeFileSync(file, JSON.stringify(userHooks));

    const r1 = adapter.installHooks({ configDir, hookScriptPath: "/h/agenters-hook.cjs" });
    expect(r1.changed).toBe(true);
    expect(r1.backupPath && JSON.parse(fs.readFileSync(r1.backupPath, "utf8"))).toEqual(userHooks);
    const s1 = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(s1.model).toBe("opus");
    expect(s1.permissions).toEqual(userHooks.permissions);
    expect(s1.hooks.PostToolUse[0]).toEqual(userHooks.hooks.PostToolUse[0]);
    expect(s1.hooks.PostToolUse).toHaveLength(2);
    expect(s1.hooks.PostToolUse[1].hooks[0]).toMatchObject({ type: "command", async: true, command: expect.stringContaining("agenters-hook") });
    expect(s1.hooks.PermissionRequest[0].hooks[0].async).toBeUndefined();
    for (const ev of claudeCode.CLAUDE_HOOK_EVENTS) expect(s1.hooks[ev]).toBeDefined();

    const r2 = adapter.installHooks({ configDir, hookScriptPath: "/h/agenters-hook.cjs" });
    expect(r2.changed).toBe(false);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(s1);

    const r3 = adapter.uninstall({ configDir });
    expect(r3.changed).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(userHooks);
    expect(adapter.uninstall({ configDir }).changed).toBe(false);
  });

  it("creates settings.json when missing and removes the hooks key on uninstall", () => {
    const adapter = new ClaudeCodeAdapter();
    const configDir = path.join(tmp, "fresh");
    adapter.installHooks({ configDir, hookScriptPath: "/h/agenters-hook.cjs" });
    expect(adapter.isInstalled(configDir)).toBe(true);
    adapter.uninstall({ configDir });
    expect(JSON.parse(fs.readFileSync(path.join(configDir, "settings.json"), "utf8"))).toEqual({});
  });

  it("refuses to overwrite a settings file it cannot parse", () => {
    const adapter = new ClaudeCodeAdapter();
    const configDir = path.join(tmp, "bad");
    fs.mkdirSync(configDir);
    fs.writeFileSync(path.join(configDir, "settings.json"), "{ not json");
    expect(() => adapter.installHooks({ configDir, hookScriptPath: "/h/agenters-hook.cjs" })).toThrow();
    expect(fs.readFileSync(path.join(configDir, "settings.json"), "utf8")).toBe("{ not json");
  });

  it("keeps a user's handler that shares a group with ours", () => {
    const merged = { hooks: { Stop: [{ hooks: [{ type: "command", command: "say hi" }, { type: "command", command: "node /x/agenters-hook.cjs claude-code" }] }] } };
    expect(claudeCode.removeAgentersHooks(merged)).toEqual({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say hi" }] }] } });
  });
});

describe("buildHookCommand", () => {
  it("quotes paths with spaces per platform and prefixes env on POSIX", async () => {
    expect(platform.buildHookCommand("node", "/Users/a b/.agenters/hooks/agenters-hook.cjs", "claude-code", "darwin")).toBe(
      "node '/Users/a b/.agenters/hooks/agenters-hook.cjs' claude-code",
    );
    expect(platform.buildHookCommand("node", "C:\\Users\\a b\\agenters-hook.cjs", "claude-code", "win32")).toBe('node "C:\\Users\\a b\\agenters-hook.cjs" claude-code');
    expect(platform.buildHookCommand("/Applications/Agenters.app/Contents/MacOS/Agenters", "/h/agenters-hook.cjs", "claude-code", "darwin", { ELECTRON_RUN_AS_NODE: "1" })).toBe(
      "ELECTRON_RUN_AS_NODE=1 /Applications/Agenters.app/Contents/MacOS/Agenters /h/agenters-hook.cjs claude-code",
    );
  });
});
