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
