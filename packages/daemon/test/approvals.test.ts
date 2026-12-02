import { describe, expect, it } from "vitest";
import { Approvals, type ApprovalAnswer } from "../src/approvals.js";

describe("Approvals", () => {
  const subject = (sessionId: string, tool: string, canRemember = true) => ({ sessionId, agent: "fake", tool, summary: `${tool}: x`, canRemember });

  it("'tool' scope also answers that chat's open requests for the same tool, and nothing else", async () => {
    const a = new Approvals(() => {});
    const signal = new AbortController().signal;
    const answers: Record<string, ApprovalAnswer | undefined> = {};
    const wait = (k: string, s: ReturnType<typeof subject>) => a.wait(s, 60, signal).then((x) => (answers[k] = x));
    const done = [wait("bash1", subject("s1", "Bash")), wait("bash2", subject("s1", "Bash")), wait("edit", subject("s1", "Edit")), wait("other", subject("s2", "Bash"))];
    const first = a.list().find((x) => x.tool === "Bash" && x.sessionId === "s1")!;
    a.decide(first.id, "allow", undefined, "tool");
    await Promise.resolve();
    expect(Object.keys(answers).sort()).toEqual(["bash1", "bash2"]);
    expect(a.list().map((x) => `${x.sessionId}:${x.tool}`).sort()).toEqual(["s1:Edit", "s2:Bash"]);
    a.releaseAll();
    await Promise.all(done);
  });

  it("'once' and hook approvals (canRemember false) never cascade", async () => {
    const a = new Approvals(() => {});
    const signal = new AbortController().signal;
    void a.wait(subject("s1", "Bash", false), 60, signal);
    void a.wait(subject("s1", "Bash", false), 60, signal);
    a.decide(a.list()[0]!.id, "allow", undefined, "all");
    expect(a.list()).toHaveLength(1);
    a.releaseAll();
  });
});
