/**
 * What a session is doing right now, from the user's point of view. Computed once, in the daemon, and sent
 * with every session so the UI, the menu-bar panel and the notch island all agree.
 */
export type SessionActivity = "working" | "waiting" | "terminal" | "idle" | "stale" | "ended";

/** Activities that mean "an agent is running for this session right now". */
export const ACTIVE_ACTIVITIES: readonly SessionActivity[] = ["working", "waiting", "terminal"];

export const ACTIVITY_LABEL: Record<SessionActivity, string> = {
  working: "Working",
  waiting: "Needs you",
  terminal: "In terminal",
  idle: "Idle",
  stale: "Stale",
  ended: "Ended",
};

/** A "running"/"waiting" status we haven't heard about for this long is treated as stale. */
export const STALE_AFTER_MS = 30 * 60_000;

export interface ActivityInput {
  /** Stored status: idle | running | waiting | ended. */
  status: string;
  /** ISO time of the last event. */
  lastSeen: string;
  /** An agent process for this session is running outside Agenters (e.g. in a terminal). */
  live: boolean;
  /** A chat Agenters drives is in the middle of a turn. */
  chatBusy: boolean;
}

export function sessionActivity(s: ActivityInput, now = Date.now()): SessionActivity {
  if (s.chatBusy) return "working";
  const fresh = now - Date.parse(s.lastSeen) < STALE_AFTER_MS;
  if (fresh && s.status === "waiting") return "waiting";
  if (fresh && s.status === "running") return "working";
  if (s.live) return "terminal";
  if (s.status === "ended") return "ended";
  if (s.status === "idle") return "idle";
  return fresh ? "idle" : "stale";
}

export const isActive = (a: SessionActivity) => ACTIVE_ACTIVITIES.includes(a);
