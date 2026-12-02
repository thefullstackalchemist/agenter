import { describe, expect, it } from "vitest";
import { mergeMessages, parseSpecial, toItems, toolSummary } from "../src/chat/model";
import { slashItems, filterSlash } from "../src/chat/SlashMenu";
import { attentionKeys, leadBrand, trackWorking } from "../src/island/logic";
import type { ChatMessage } from "../src/api";

const msg = (id: string, role: "user" | "assistant", blocks: ChatMessage["blocks"]): ChatMessage => ({ id, role, ts: "2026-12-02T12:00:00Z", blocks });
const tool = (id: string, name: string, input: Record<string, unknown> = {}) => ({ type: "tool_use" as const, id, name, input });

describe("toItems", () => {
  it("folds consecutive tool calls and thinking between texts into one steps item", () => {
    const items = toItems([
      msg("u1", "user", [{ type: "text", text: "do it" }]),
      msg("a1", "assistant", [{ type: "thinking", text: "hmm" }, tool("t1", "Read"), tool("t2", "Bash")]),
      msg("u2", "user", [{ type: "tool_result", toolUseId: "t1", content: "ok", isError: false }]),
      msg("a2", "assistant", [tool("t3", "Edit"), { type: "text", text: "done" }]),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["msg", "steps", "text"]);
    const steps = items[1] as Extract<(typeof items)[number], { kind: "steps" }>;
    expect(steps.tools.map((t) => t.name)).toEqual(["Read", "Bash", "Edit"]);
    expect(steps.thinking).toEqual(["hmm"]);
  });
});

describe("mergeMessages", () => {
  it("drops a local echo once the transcript has the same user text, keeps live assistant messages", () => {
    const transcript = [msg("u1", "user", [{ type: "text", text: "hello" }])];
    const live = [msg("local-1", "user", [{ type: "text", text: "hello " }]), msg("a1", "assistant", [{ type: "text", text: "hi" }]), msg("u1", "user", [])];
    expect(mergeMessages(transcript, live).map((m) => m.id)).toEqual(["u1", "a1"]);
  });
});

describe("parseSpecial", () => {
  it("reads shell commands, slash commands and hides caveats", () => {
    expect(parseSpecial("<bash-input>ls</bash-input>")).toEqual({ kind: "shell", command: "ls", stdout: undefined, stderr: undefined });
    expect(parseSpecial("<bash-stdout>\x1b[32mok\x1b[0m</bash-stdout><bash-stderr></bash-stderr>")).toMatchObject({ kind: "shell", stdout: "ok" });
    expect(parseSpecial("<command-name>/compact</command-name><command-args>keep it</command-args>")).toEqual({ kind: "command", name: "/compact", args: "keep it" });
    expect(parseSpecial("<local-command-caveat>x</local-command-caveat>")).toBe("hide");
    expect(parseSpecial("just text")).toBeNull();
  });
});

describe("toolSummary", () => {
  it("prefers description for shell tools and short paths for file tools", () => {
    expect(toolSummary(tool("1", "Bash", { command: "npm test", description: "Run tests" }))).toBe("Run tests");
    expect(toolSummary(tool("2", "Read", { file_path: "/Users/me/app/x.ts" }))).toBe("~/app/x.ts");
  });
});

describe("slashItems", () => {
  const catalog = { descriptions: { compact: "Summarize", review: "Review" }, hidden: ["heapdump"], defaults: ["compact"] };
  it("uses the adapter's defaults until the agent reports its commands", () => {
    expect(slashItems(null, catalog).map((i) => i.name)).toEqual(["compact"]);
  });
  it("hides internal commands, marks skills, sorts described commands first", () => {
    const items = slashItems({ slashCommands: ["zeta", "heapdump", "_x", "compact", "my-skill"], skills: ["my-skill"] }, catalog);
    expect(items.map((i) => `${i.kind}:${i.name}`)).toEqual(["command:compact", "command:zeta", "skill:my-skill"]);
    expect(filterSlash(items, "ze").map((i) => i.name)).toEqual(["zeta"]);
  });
});

describe("island logic", () => {
  const state = (sessions: { id: string; activity: "working" | "waiting" | "terminal" }[], approvals: string[] = []) => ({
    daemonUp: true,
    agents: [{ id: "a", displayName: "A", color: "#000" }, { id: "b", displayName: "B", color: "#fff" }],
    sessions: sessions.map((s) => ({ ...s, name: s.id, project: "p", agent: s.id === "x" ? "b" : "a" })),
    approvals: approvals.map((id) => ({ id, sessionId: "x", agent: "b", title: "", detail: "", project: "" })),
    usage: { limits: [] },
  });
  it("flashes only for new work, waits and approvals", () => {
    const first = attentionKeys(state([{ id: "s", activity: "working" }]), new Set());
    expect(first.fresh).toBe(true);
    expect(attentionKeys(state([{ id: "s", activity: "working" }]), first.keys).fresh).toBe(false);
    expect(attentionKeys(state([{ id: "s", activity: "terminal" }]), first.keys).fresh).toBe(false);
    expect(attentionKeys(state([{ id: "s", activity: "working" }], ["p1"]), first.keys).fresh).toBe(true);
  });
  it("tracks when each chat started working", () => {
    const since = new Map<string, number>();
    trackWorking(state([{ id: "s", activity: "working" }]), since, 100);
    trackWorking(state([{ id: "s", activity: "working" }]), since, 200);
    expect(since.get("s")).toBe(100);
    trackWorking(state([]), since, 300);
    expect(since.size).toBe(0);
  });
  it("shows the mark of the agent that needs you", () => {
    expect(leadBrand(state([{ id: "s", activity: "working" }], ["p1"])).id).toBe("b");
    expect(leadBrand(state([{ id: "s", activity: "working" }])).id).toBe("a");
  });
});
