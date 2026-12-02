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
