import { fallbackBrand, type AgentBrand, type DesktopState } from "@agenters/shared";

/**
 * Things worth popping the island out for: a chat that started working or waiting, a new permission
 * request. Steady state doesn't keep it out. Returns the new key set and whether anything is new.
 */
export function attentionKeys(s: DesktopState, known: Set<string>): { keys: Set<string>; fresh: boolean } {
  const keys = new Set([
    ...s.approvals.map((a) => `a:${a.id}`),
    ...s.sessions.filter((x) => x.activity === "working" || x.activity === "waiting").map((x) => `${x.activity}:${x.id}`),
  ]);
  return { keys, fresh: [...keys].some((k) => !known.has(k)) };
}

/** Keep `since` (session id → when it started working) in step with the current state. */
export function trackWorking(s: DesktopState, since: Map<string, number>, now = Date.now()): void {
  const working = new Set(s.sessions.filter((x) => x.activity === "working").map((x) => x.id));
  for (const id of working) if (!since.has(id)) since.set(id, now);
  for (const id of [...since.keys()]) if (!working.has(id)) since.delete(id);
}

/** Whose mark the island shows: the agent that needs you, else the one working, else the first agent. */
export function leadBrand(s: DesktopState): AgentBrand {
  const id = s.approvals[0]?.agent ?? s.sessions.find((x) => x.activity === "waiting" || x.activity === "working")?.agent ?? s.agents[0]?.id;
  return s.agents.find((a) => a.id === id) ?? fallbackBrand(id ?? "agent", "Agent");
}
