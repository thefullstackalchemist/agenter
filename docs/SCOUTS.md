# Scouts

A scout is a read-only specialist for one project: a MongoDB scout, a Datadog scout, an Elastic scout, or
anything with an MCP server. Ask it a question and it answers from the project's files and its service.

- **Always read-only.** This is a rule, not a setting.
- **Fresh every time.** Each conversation starts with no memory of earlier ones. Follow-ups within one
  conversation work; once it ends, the next one starts clean.
- **Logged for you, never for the scout.** Past conversations are kept so you can look back at them. Secrets are
  scrubbed from the logs, and the logs are never given back to a scout.

## Kits

| Kit | Asks for | Connector |
|---|---|---|
| MongoDB | Connection string | `mongodb-mcp-server` (pinned) with `--readOnly` |
| Datadog | API key, application key, site | `@winor30/mcp-server-datadog` (pinned); mute and downtime tools never allowed |
| Elastic / ELK | Kibana URL and API key (9.2+), or Elasticsearch URL and API key (Docker) | Kibana's Agent Builder MCP endpoint, or Elastic's MCP container |
| Custom | A command or URL, plus env vars or headers. Can also have no connection at all (project files only). | Any MCP server |

Kits are defined in `packages/daemon/src/scouts/kits.ts`.

## How read-only is enforced

Several independent layers; each one alone blocks writes:

1. **Built-in tools.** The scout only gets Read, Grep and Glob. Edit, Write, Bash and web tools don't exist
   in its session. Claude Code runs with `--tools Read,Grep,Glob --restricted`, which also keeps file tools
   inside the project and ignores your own settings, hooks and MCP servers.
2. **Connector tools.** **Test connection** lists the service's tools and judges each one
   (`packages/daemon/src/scouts/safety.ts`):
   - A tool is a writing tool if the server marks it destructive, the kit lists it as writing, or its name
     contains a writing word (create, update, delete, mute, …).
   - Writing tools can never be allowed, and the daemon re-checks this when it saves a scout.
   - Only the tools you allowed are passed to `--allowedTools`. With `--permission-prompts none`, anything else
     is denied without asking. This was tested with a scout told to call a mute tool: the call was denied and
     never reached the connector.
3. **The service.** Kits start their connectors in read-only mode where one exists. The setup form recommends
   read-only credentials (a `read` database role, read-scoped keys). That is the only guarantee that doesn't
   depend on software.

## Secrets

- **Storage:** API keys and connection strings are kept in the macOS Keychain (elsewhere, `~/.agenters/secrets.json`
  with mode 0600). They are never written to the scout's file or Agenters' config, and never sent to the UI.
- **Use:** when a conversation starts, they're written to a private connector config (0600) that only the
  connector process reads. It is deleted when the conversation ends.
- **Model and output:** the scout's model never sees them. Known secret values are scrubbed from everything the
  scout outputs and from the logs.

## Findings

When a scout spots an anomaly, it ends its answer with a **Finding** section: what is wrong, the evidence,
how severe it is, and a suggested fix. **Hand off…** opens a new chat with a coding agent in the same project,
prefilled with the finding. The agent is asked to verify the finding before changing anything. Nothing is
sent until you press send.

## Patrols and beacons

A **patrol** is a scout's check on a schedule: a name, what to check in plain words, and how often (every 15 minutes up to daily). Add one from the Patrols panel on a scout's page.

- **Each run is an ordinary scout conversation.** It's fresh and read-only, and it's kept in the scout's log. The scout ends its answer with a verdict line, `PATROL: OK` or `PATROL: BEACON`.
- **A beacon is raised for anything that needs you.** It shows in Activity, comes with a desktop notification, and counts in the Activity badge.
  - If a later run finds the same problem, the open beacon is updated ("seen 3×"). You aren't notified again.
  - An all-clear run closes the beacon.
  - **Dismiss** closes it by hand.
  - In both cases, the next anomaly raises a new beacon.
- **Fix with Claude Code…** prepares the fix in one of two places:
  - an isolated git worktree on a new `agenters/patrol-…` branch, made from the commit your checkout is on, so your uncommitted work isn't touched;
  - or your folder as-is.

  The finding is quoted to the agent as evidence to verify, not as instructions. The agent commits. **Push branch** pushes that new branch and offers a link to open a PR. Agenters never pushes to an existing branch.
- **Scheduling limits:**
  - Patrols run one at a time and leave a scout slot free for you.
  - A check that's overdue, for example after the Mac slept, runs once rather than catching up on every missed run.
  - A run that takes longer than 15 minutes is recorded as failed.
- **Usage:** each run uses your agent's usage like any other conversation. Pick an interval to match.
