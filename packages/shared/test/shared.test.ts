import { describe, expect, it } from "vitest";
import { baseName, isActive, sessionActivity, shortPath, stopwatch, timeAgo, usageLabel, usageLevel, usageResets } from "../src/index.js";

const now = Date.parse("2026-12-02T12:00:00Z");
const ago = (min: number) => new Date(now - min * 60_000).toISOString();

describe("sessionActivity", () => {
  const base = { status: "idle", lastSeen: ago(1), live: false, chatBusy: false };
  it("a busy chat is working, whatever the stored status says", () => {
    expect(sessionActivity({ ...base, status: "ended", chatBusy: true }, now)).toBe("working");
  });
  it("fresh running / waiting statuses win over a live terminal", () => {
    expect(sessionActivity({ ...base, status: "running", live: true }, now)).toBe("working");
    expect(sessionActivity({ ...base, status: "waiting", live: true }, now)).toBe("waiting");
  });
  it("old running / waiting statuses fall back to terminal, then stale", () => {
    expect(sessionActivity({ ...base, status: "running", lastSeen: ago(45), live: true }, now)).toBe("terminal");
    expect(sessionActivity({ ...base, status: "running", lastSeen: ago(45) }, now)).toBe("stale");
  });
  it("idle and ended pass through", () => {
    expect(sessionActivity({ ...base, status: "idle", lastSeen: ago(500) }, now)).toBe("idle");
    expect(sessionActivity({ ...base, status: "ended" }, now)).toBe("ended");
  });
  it("isActive covers working, waiting and terminal only", () => {
    expect(["working", "waiting", "terminal", "idle", "stale", "ended"].filter((a) => isActive(a as never))).toEqual(["working", "waiting", "terminal"]);
  });
});

describe("usage helpers", () => {
  it("shortens labels", () => {
    expect(usageLabel("Current session")).toBe("Session");
    expect(usageLabel("Current week (all models)")).toBe("Week");
    expect(usageLabel("Current week (Opus)")).toBe("Week (Opus)");
  });
  it("levels at 70 and 90", () => {
    expect([10, 70, 89, 90].map(usageLevel)).toEqual(["low", "mid", "mid", "high"]);
  });
  it("drops the time zone from reset times", () => {
    expect(usageResets("Dec 2 at 7:40pm (Asia/Calcutta)")).toBe("Dec 2 at 7:40pm");
  });
});

describe("format helpers", () => {
  it("timeAgo", () => {
    expect(timeAgo(ago(0.2), now)).toBe("just now");
    expect(timeAgo(ago(5), now)).toBe("5m ago");
    expect(timeAgo(ago(180), now)).toBe("3h ago");
    expect(timeAgo(ago(60 * 48), now)).toBe("2d ago");
  });
  it("stopwatch", () => {
    expect(stopwatch(42_000)).toBe("0:42");
    expect(stopwatch(3_729_000)).toBe("1:02:09");
  });
  it("baseName and shortPath handle both separators", () => {
    expect(baseName("/code/app/")).toBe("app");
    expect(baseName("C:\\code\\app")).toBe("app");
    expect(baseName(null)).toBe("");
    expect(shortPath("/Users/me/code/app")).toBe("~/code/app");
  });
});
