import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as claudeCode from "../src/index.js";

describe("collectClaudeAccess", () => {
  it("lists dirs, rules, MCP servers and env NAMES only", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agenters-access-"));
    const project = path.join(tmp, "proj");
    fs.mkdirSync(path.join(project, ".claude"), { recursive: true });
    const user = path.join(tmp, "user-settings.json");
    fs.writeFileSync(user, JSON.stringify({ permissions: { allow: ["Bash(npm test)"], additionalDirectories: ["/shared/libs"] }, env: { OPENAI_API_KEY: "sk-secret-value" } }));
    fs.writeFileSync(path.join(project, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: ["Read(./.env)"] } }));
    fs.writeFileSync(path.join(project, ".mcp.json"), JSON.stringify({ mcpServers: { docs: { type: "http", url: "https://mcp.example.com/x?key=SECRET", headers: { Authorization: "Bearer zzz" } } } }));
    const claudeJson = path.join(tmp, "claude.json");
    fs.writeFileSync(claudeJson, JSON.stringify({ mcpServers: { gh: { command: "/usr/local/bin/npx", args: ["gh-mcp"], env: { GITHUB_TOKEN: "ghp_x" } } }, projects: { [project]: { mcpServers: {}, disabledMcpServers: ["gh"] } } }));

    const entries = claudeCode.collectClaudeAccess({ cwd: project }, { userSettings: user, managedSettings: path.join(tmp, "nope.json"), claudeJson });
    const text = JSON.stringify(entries);
    expect(text).not.toMatch(/sk-secret-value|SECRET|zzz|ghp_x/);
    expect(entries).toEqual(
      expect.arrayContaining([
        { kind: "dir", value: project.replace(/\\/g, "/"), source: "cwd" },
        { kind: "dir", value: path.resolve(os.homedir(), "/shared/libs").replace(/\\/g, "/"), source: "user settings", detail: "additionalDirectories" },
        { kind: "permission_rule", value: "allow Bash(npm test)", source: "user settings" },
        { kind: "permission_rule", value: "deny Read(./.env)", source: "project settings" },
        { kind: "env", value: "OPENAI_API_KEY", source: "user settings" },
        { kind: "env", value: "GITHUB_TOKEN", source: "mcp:gh" },
        { kind: "mcp", value: "gh", source: "user (~/.claude.json)", detail: "stdio: npx · disabled" },
        { kind: "mcp", value: "docs", source: "project (.mcp.json)", detail: "http: https://mcp.example.com" },
      ]),
    );
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
