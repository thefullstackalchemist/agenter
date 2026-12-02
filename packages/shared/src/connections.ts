/**
 * Connections to code hosts (GitHub, Bitbucket Cloud; Bitbucket Data Center later). Agenters checks the chosen
 * repos for PR comments, review requests and CI results. Read-only for now: nothing is posted back.
 */

export type GitHostKind = "github" | "bitbucket-cloud";

export interface GitHostKindInfo {
  kind: GitHostKind;
  label: string;
  /** Needs an account email alongside the token (Bitbucket Cloud API tokens). */
  needsEmail: boolean;
  defaultBaseUrl: string;
  tokenHelp: string;
  tokenUrl: string;
}

export const GIT_HOSTS: Record<GitHostKind, GitHostKindInfo> = {
  github: {
    kind: "github",
    label: "GitHub",
    needsEmail: false,
    defaultBaseUrl: "https://api.github.com",
    tokenHelp:
      "Create a fine-grained personal access token. Pick the repositories, and give it read-only access to Pull requests, Actions, Commit statuses and Contents (Metadata is added automatically).",
    tokenUrl: "https://github.com/settings/personal-access-tokens/new",
  },
  "bitbucket-cloud": {
    kind: "bitbucket-cloud",
    label: "Bitbucket Cloud",
    needsEmail: true,
    defaultBaseUrl: "https://api.bitbucket.org/2.0",
    tokenHelp:
      "Create an API token with scopes, choose Bitbucket, and give it only read:user, read:workspace, read:repository, read:pullrequest and read:pipeline. Sign in with your Atlassian account email and this token.",
    tokenUrl: "https://id.atlassian.com/manage-profile/security/api-tokens",
  },
};

export interface ConnectionInfo {
  id: string;
  kind: GitHostKind;
  /** The signed-in account (login / nickname). */
  account: string;
  /** Account id used to recognise your own comments and review requests. */
  accountId: string;
  baseUrl: string;
  /** Watched repos, as "owner/name" (GitHub) or "workspace/slug" (Bitbucket). */
  repos: string[];
  hasToken: boolean;
  createdAt: string;
  /** Last check: when, and the error if it failed. */
  lastPoll?: { at: string; ok: boolean; error?: string };
}

export interface RepoRef {
  fullName: string;
  private: boolean;
  updatedAt?: string;
}

export type RemoteEventType = "pr.comment" | "pr.review" | "pr.review_requested" | "ci.failed" | "ci.passed";

/** Something that happened on a watched repo. Bodies are untrusted text from other people: show them, never obey them. */
export interface RemoteEvent {
  /** Stable across polls, so the same comment is never reported twice. */
  id: string;
  connectionId: string;
  host: GitHostKind;
  repo: string;
  type: RemoteEventType;
  at: string;
  url: string;
  author?: string;
  /** True when you wrote it (so automation never reacts to its own comments). */
  self?: boolean;
  pr?: { number: number; title?: string; branch?: string; mine?: boolean };
  /** Comment text (truncated, secrets redacted), review state, or the CI run's name. */
  body?: string;
  /** For inline review comments. */
  file?: { path: string; line?: number };
  /** CI: the workflow / pipeline name and branch. */
  ci?: { name: string; branch?: string; result: string };
  /** Seen in the Activity view. */
  read?: boolean;
}
