import type { AgentAdapter, LiveProcess, SessionRow } from "@agenters/core";

/**
 * Agent processes running outside Agenters (e.g. Claude Code in a terminal). Cached briefly because
 * reading the process registry is cheap but not free. `watch` reports when the set changes, so clients
 * learn about terminal sessions starting or stopping without polling.
 */
export class LiveTracker {
  private cache: { at: number; list: LiveProcess[] } = { at: 0, list: [] };
  private timer?: NodeJS.Timeout;
  private signature = "";

  constructor(
    private adapters: Map<string, AgentAdapter>,
    private ownedPids: () => Set<number>,
    private log: (m: string) => void,
  ) {}

  list(): LiveProcess[] {
    if (Date.now() - this.cache.at < 1500) return this.cache.list;
    const owned = this.ownedPids();
    const list: LiveProcess[] = [];
    for (const a of this.adapters.values()) {
      try {
        for (const p of a.live?.listLive() ?? []) if (!owned.has(p.pid)) list.push(p);
      } catch (e) {
        this.log(`${a.id} listLive failed: ${(e as Error).message}`);
      }
    }
    this.cache = { at: Date.now(), list };
    return list;
  }

  forSession(s: Pick<SessionRow, "agent" | "external_id">): LiveProcess | undefined {
    return this.list().find((p) => p.agent === s.agent && p.externalSessionId === s.external_id);
  }

  invalidate(): void {
    this.cache.at = 0;
  }

  /** Check every `ms` while `active()` and call onChange when the set of live processes changed. */
  watch(ms: number, active: () => boolean, onChange: (list: LiveProcess[]) => void): void {
    this.timer = setInterval(() => {
      if (!active()) return;
      this.invalidate();
      const list = this.list();
      const sig = list
        .map((p) => `${p.agent}:${p.pid}:${p.externalSessionId ?? ""}`)
        .sort()
        .join("|");
      if (sig === this.signature) return;
      this.signature = sig;
      onChange(list);
    }, ms);
    this.timer.unref();
  }

  close(): void {
    clearInterval(this.timer);
  }
}
