# Contributing to Agenters

Thanks for helping. Agenters is a local-only control plane for AI coding agent sessions; contributions of
all sizes are welcome: bug reports, docs, fixes, new agent adapters.

## How changes land

`main` is protected. Every change goes through a pull request:

1. Fork the repo (or create a branch if you have write access) from `main`.
2. Make your change with tests where it makes sense.
3. Open a pull request. CI (build, typecheck, tests on macOS) must pass.
4. A maintainer reviews it. Once approved, it is **squash-merged**, so the PR title becomes the commit
   message: write it as a short summary of the change.

Nobody pushes to `main` directly, maintainers included.

## Setup

Requires Node 20+ and pnpm 9.

```sh
pnpm install
pnpm build        # shared, core, adapters, daemon, cli, ui
pnpm test         # vitest
pnpm typecheck
pnpm dev:ui       # UI dev server, proxies /api to a running daemon
pnpm desktop:dev  # menu-bar app against your workspace (macOS)
```

## Project layout

| Package | What it is |
|---|---|
| `packages/shared` | Pure helpers and types used everywhere (session activity, formatting, usage, desktop window contract). No Node or DOM dependencies. |
| `packages/core` | Store (SQLite), config, redaction, the adapter contract, and `platform/` (the only place for OS-specific code). |
| `packages/adapter-*` | One package per coding agent. See [docs/PLUGINS.md](docs/PLUGINS.md). |
| `packages/daemon` | HTTP + SSE server on 127.0.0.1: `routes/` per area, `services/` for usage, live processes, history. |
| `packages/ui` | React app, plus the desktop app's notch island and menu-bar panel pages. |
| `packages/desktop` | Electron menu-bar app. |
| `packages/cli` | The `agenters` command. |

## Ground rules

These keep Agenters trustworthy; PRs that break them won't be merged.

- **Local only.** No cloud calls, no telemetry, no accounts. The daemon listens on 127.0.0.1 only.
- **No secret values.** Record env var and key *names*, never values; redact before storing.
- **Hooks fail open.** If Agenters is down or slow, the agent must behave exactly as without it.
- **Agent-specific code stays in its adapter.** The UI, daemon, desktop app and CLI read names, marks and
  commands from the adapter; they never mention a specific agent.
- **OS-specific code lives in `packages/core/src/platform/`.**
- **Settings edits are reversible.** Back up before writing an agent's settings; installs are idempotent.

## Reporting bugs and security issues

Open an issue for bugs and ideas. For security problems, please don't open a public issue; see
[SECURITY.md](SECURITY.md).

By contributing you agree your contribution is licensed under the [MIT License](LICENSE).
