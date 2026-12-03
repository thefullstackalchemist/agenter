import type { GitHostKind, RemoteEvent, RepoRef } from "@agenters/core";

export interface GitHostCredentials {
  baseUrl: string;
  token: string;
  /** Bitbucket Cloud: the Atlassian account email. */
  email?: string;
}

export interface PollContext {
  connectionId: string;
  accountId: string;
  /** Only report things that happened after this. */
  since: string;
}

/** One code host. Implementations only read. */
export interface GitHost {
  readonly kind: GitHostKind;
  /** Check the credentials; returns the account they belong to. */
  verify(): Promise<{ account: string; accountId: string }>;
  listRepos(): Promise<RepoRef[]>;
  poll(repo: string, ctx: PollContext): Promise<RemoteEvent[]>;
  /** For a failed CI event: the failed steps and the end of their log. */
  failureLog?(repo: string, ev: RemoteEvent): Promise<FailureLog | undefined>;
}

export interface FailureLog {
  steps: string[];
  /** The last lines of the failing step's log (ANSI codes and timestamps stripped). */
  log: string;
}

/** Keep the end of a log, where the error usually is. */
export function tailLog(text: string, lines = 150): string {
  const clean = text
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ""))
    .filter((l) => l.trim());
  return clean.slice(-lines).join("\n");
}

export class HostError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

/** Comment bodies are other people's text: cap their size. */
export const clip = (s: string | undefined | null, n = 2000) => (s ? (s.length > n ? s.slice(0, n) + "…" : s) : undefined);
