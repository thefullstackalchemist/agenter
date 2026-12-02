import type { AgentAdapter, UsageState } from "@agenters/core";

/**
 * Plan usage (adapter.usage, e.g. Claude Code's /usage). Fetched on demand and, while someone is
 * watching, every `pollMs`. Never more than once a minute unless forced; concurrent callers share one fetch.
 */
export class UsageService {
  current: UsageState | undefined;
  private inflight?: Promise<UsageState | undefined>;
  private timer?: NodeJS.Timeout;

  constructor(
    private adapters: Map<string, AgentAdapter>,
    private onUpdate: (u: UsageState) => void,
    readonly pollMs: number,
    watching: () => boolean,
  ) {
    if (pollMs > 0) {
      this.timer = setInterval(() => watching() && void this.refresh(), pollMs);
      this.timer.unref();
    }
  }

  refresh(force = false): Promise<UsageState | undefined> {
    const adapter = [...this.adapters.values()].find((a) => a.usage);
    if (!adapter?.usage) return Promise.resolve(undefined);
    if (!force && this.current && Date.now() - Date.parse(this.current.at) < 60_000) return Promise.resolve(this.current);
    const at = () => new Date().toISOString();
    this.inflight ??= adapter.usage
      .fetch()
      .then(
        (info): UsageState => ({ agent: adapter.id, at: at(), info }),
        (e: Error): UsageState => ({ agent: adapter.id, at: at(), error: e.message, info: this.current?.info }),
      )
      .then((u) => {
        this.current = u;
        this.inflight = undefined;
        this.onUpdate(u);
        return u;
      });
    return this.inflight;
  }

  /** The last result, fetching once if there is none and polling is on. */
  async get(): Promise<UsageState | undefined> {
    return this.current ?? (this.pollMs > 0 ? this.refresh() : undefined);
  }

  close(): void {
    clearInterval(this.timer);
  }
}
