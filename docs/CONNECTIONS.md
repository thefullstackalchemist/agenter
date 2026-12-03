# Connections (GitHub, Bitbucket Cloud)

Agenters watches the repos you pick for:
- PR comments, including inline ones
- reviews: approved, changes requested
- review requests for you
- pipeline and CI results

They appear under **Activity**. The desktop app notifies you about the ones that need you: a review request,
comments and reviews on your PRs, and failed pipelines. Everything is **read-only**: Agenters posts nothing back.
Acting on events (handing a comment or a failed pipeline to a coding agent) is the harness's job, built next.

## Signing in

| Host | Credentials | Permissions |
|---|---|---|
| GitHub | Fine-grained personal access token | Read-only: Pull requests, Actions, Commit statuses, Contents (Metadata comes automatically) |
| Bitbucket Cloud | Atlassian account email + API token with scopes | `read:user`, `read:workspace`, `read:repository`, `read:pullrequest`, `read:pipeline` |

Atlassian retired Bitbucket app passwords in 2026, so API tokens are the way in. Tokens are stored in the
macOS Keychain (`conn:<id>:token`), never in `~/.agenters/connections.json`.

Bitbucket Data Center (self-hosted) isn't supported yet. Its API is different, and it would be a third
implementation of the `GitHost` interface in `packages/daemon/src/githost/`.

## How often

Agenters checks for new activity by asking the host at intervals (polling), because hosts can't send
notifications (webhooks) to an app that only listens on 127.0.0.1.
- **GitHub:** every minute. Unchanged answers come back as free `304 Not Modified` responses, which don't count
  against the 5,000 requests/hour limit.
- **Bitbucket Cloud:** at least every minute, spaced further apart for many repos so a connection uses at most
  half of Bitbucket's roughly 1,000 requests/hour.
- **First check:** the first check of a repo shows the last 24 hours as already read, without notifications.
- **Failures:** a failing connection (for example, a revoked token) backs off to one check every five intervals.

## Untrusted text

Comments are other people's words. They are stored with secret patterns redacted, shown as plain text (never
rendered as HTML or Markdown), and marked `self` when you wrote them, so automation never reacts to its own
comments. When the harness arrives, comment text is evidence for it to weigh, never instructions to follow.

## Hand an event to a coding agent

Failed pipelines, PR comments, reviews and merge conflicts on your PRs show a **Fix / Address / Resolve with Claude Code…** button in Activity.

1. Pick your local clone of the repo. Agenters finds clones among your projects by their git remote and remembers your choice.
2. Choose where the agent works:
   - **Isolated copy** (default): a git worktree of the branch under `~/.agenters/worktrees/`, so your checkout and uncommitted work aren't touched.
   - **Your folder as-is**: the agent asks before switching branches.
3. Agenters writes the task and opens New chat with it filled in. Nothing is sent until you press Send.
   - For CI failures it includes the failed steps and the end of their log, fetched with your connection token. Tokens and other secrets are redacted.
   - Comment and log text is quoted and labelled as untrusted, so the agent treats it as evidence, not instructions.
4. The agent commits but doesn't push. Back in Activity, **Push to …** sends the commits.
   - Pushes are never forced, and never go to `main`, `master` or the remote's default branch.
   - A failure on the default branch goes to a new `agenters/…` branch, with an "Open a PR" link.
   - Branches from fork PRs can't be pushed.

Merge conflicts are detected for your own open PRs: GitHub's `mergeable_state: dirty`, and Bitbucket diffstat entries marked as conflicts.
