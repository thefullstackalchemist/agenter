import { describe, expect, it } from "vitest";
import type { RemoteEvent } from "@agenters/shared";
import { describe as describeRemote, worthNotifying } from "../src/remote-notify.js";

const ev = (o: Partial<RemoteEvent>): RemoteEvent => ({ id: "x", connectionId: "c", host: "github", repo: "o/r", type: "pr.comment", at: "2026-12-01T00:00:00Z", url: "u", ...o });

describe("code-host notifications", () => {
  it("notifies only what needs you", () => {
    expect(worthNotifying(ev({ type: "pr.review_requested" }))).toBe(true);
    expect(worthNotifying(ev({ type: "pr.comment", pr: { number: 1, mine: true } }))).toBe(true);
    expect(worthNotifying(ev({ type: "pr.comment", pr: { number: 1, mine: false } }))).toBe(false);
    expect(worthNotifying(ev({ type: "pr.comment", pr: { number: 1, mine: true }, self: true }))).toBe(false);
    expect(worthNotifying(ev({ type: "ci.failed", pr: { number: 1, mine: false } }))).toBe(false);
    expect(worthNotifying(ev({ type: "ci.failed" }))).toBe(true);
    expect(worthNotifying(ev({ type: "ci.passed" }))).toBe(false);
  });
  it("words them plainly", () => {
    expect(describeRemote(ev({ type: "ci.failed", ci: { name: "CI", branch: "main", result: "failure" } }))).toEqual({ title: "Pipeline failed: o/r", body: "CI on main" });
    expect(describeRemote(ev({ author: "bob", body: "rename this", pr: { number: 12, title: "Add search" } }))).toEqual({ title: "bob commented on #12 Add search", body: "rename this" });
  });
});
