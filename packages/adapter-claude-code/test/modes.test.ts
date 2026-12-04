import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatRun, ChatStreamEvent } from "@agenters/core";
import { CLAUDE_MODES, claudeChat } from "../src/chat.js";

const FAKE = path.join(import.meta.dirname, "fixtures/fake-claude-modes.mjs");

function start(permissionMode?: string) {
  process.env.AGENTERS_CLAUDE_BIN = FAKE;
  const events: ChatStreamEvent[] = [];
  const run = claudeChat.start({ cwd: process.cwd(), permissionMode });
  run.on((e) => events.push(e));
  const next = (pred: (e: ChatStreamEvent) => boolean) =>
    new Promise<ChatStreamEvent>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timed out; got ${JSON.stringify(events)}`)), 5000);
      const check = () => {
        const e = events.find(pred);
        if (e) return (clearTimeout(t), events.splice(events.indexOf(e), 1), resolve(e));
        setTimeout(check, 10);
      };
      check();
    });
  return { run, next };
}

describe("Claude Code permission modes", () => {
  let run: ChatRun | undefined;
  afterEach(() => {
    run?.close();
    delete process.env.AGENTERS_CLAUDE_BIN;
  });

  it("offers the interactive modes only, default first", () => {
    expect(CLAUDE_MODES.map((m) => m.id)).toEqual(["default", "acceptEdits", "plan", "auto"]);
  });

  it("starts in the chosen mode, reports it, and switches mid-chat", async () => {
    const c = start("plan");
    run = c.run;
    const started = await c.next((e) => e.type === "mode");
    expect(started).toEqual({ type: "mode", mode: "plan" });
    c.run.setMode!("acceptEdits");
    expect(await c.next((e) => e.type === "mode")).toEqual({ type: "mode", mode: "acceptEdits" });
    c.run.setMode!("nonsense");
    expect(await c.next((e) => e.type === "mode")).toMatchObject({ type: "mode", error: expect.stringContaining("must be one of") });
  });

  it("passes no flag for the default mode (the CLI flag would reject \"default\")", async () => {
    const c = start("default");
    run = c.run;
    expect(await c.next((e) => e.type === "mode")).toEqual({ type: "mode", mode: "default" });
  });
});
