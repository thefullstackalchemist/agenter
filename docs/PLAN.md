# Agenters — Phase 1 plan

Goal: record every Claude Code session locally (hooks → daemon → SQLite) and browse it in a
read-only local web UI, packaged as a menu-bar app. No cloud, no telemetry.

## Shape

```
Claude Code ──hook (node, async, fail-open)──▶ daemon 127.0.0.1:<port> (token) ──▶ SQLite
                                                   │
                         UI (Vite/React) ◀── GET /api/* + SSE /api/stream ──▶ Electron tray app
```

| Package | Contents |
|---|---|
| `packages/core` | types, `AgentAdapter` interface, `ClaudeCodeAdapter`, redaction, SQLite store, config/paths, `platform/` (the only place with OS-specific code), hook script |
| `packages/daemon` | `node:http` server: `POST /events`, `GET /api/*`, SSE stream, approvals; serves UI build |
| `packages/cli` | `agenters init | uninstall | start | status | open` |
| `packages/ui` | Vite + React: session list, detail timeline, access view, search, rename |
| `packages/desktop` | Electron tray app: spawns or attaches to the daemon, notifications with Approve / Deny / Open, launch at login, electron-builder dmg |

## Steps

1. Read Claude Code hooks/settings docs; only use confirmed event names and fields.
2. Monorepo scaffold (pnpm, TS, vitest, MIT, CI matrix macOS + Windows).
3. core: types → redaction (+ tests) → adapter.normalize (+ tests) → store → settings merge (+ tests).
4. daemon: ingest, queries, SSE, approvals hold with timeout (fail open).
5. cli: init/uninstall (backup, idempotent, preserve), start, status.
6. ui: list/detail/search/rename, Nunito bundled locally.
7. desktop: tray, notifications, login item, dmg config.
8. End-to-end check: start daemon, pipe real-shaped payloads through the hook script, query API, build UI, build dmg (unsigned).

## Key decisions

- **Hooks are async** (`"async": true`) for every event except `PermissionRequest`, so Claude Code never
  waits on Agenters. The hook script swallows every error and always exits 0 with no output, unless an
  explicit decision came back from the user.
- **Approvals are opt-in.** The daemon holds a `PermissionRequest` only when approvals are enabled *and*
  an approver (the desktop app) is connected, and only up to `approvals.timeoutSec`. After that the hook
  prints nothing and Claude Code shows its normal prompt.
- Session row id = `<agent>:<external session id>`; subagents get `<parent>/agent:<agent_id>` rows linked by
  `parent_session_id`. Names are set once (session title, or first prompt) and change only through the UI
  rename action, which is logged as an event.
- Secrets are redacted before anything is written; env vars and MCP server env/headers are stored as names only.
