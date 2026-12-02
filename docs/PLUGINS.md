# Writing an Agenters plug-in

An adapter teaches Agenters about one coding agent. Claude Code's adapter (`packages/adapter-claude-code`) is the reference implementation. A plug-in is any ES module that default-exports an `AgentAdapter`, or a function (sync or async) that returns one.

```ts
import type { AgentAdapter } from "@agenters/core";

const cursor: AgentAdapter = {
  id: "cursor",
  displayName: "Cursor",
  // Colour and monochrome mark (data: URL, drawn as a CSS mask). Used for the agent everywhere in Agenters.
  brand: { color: "#8ba2ff", icon: "data:image/svg+xml;base64,…" },
  // Add only the capabilities your agent can support:
  history: { listSessions, readTranscript },
  chat: { available, start },
};
export default cursor;
```

Register it in `~/.agenters/config.json` and restart the daemon:

```json
{ "plugins": ["/Users/you/agenters-cursor/dist/index.js", "agenters-adapter-codex"] }
```

Entries are absolute paths or package names resolvable from the daemon. A plug-in that fails to load is logged and skipped. A plug-in with the same `id` as a built-in replaces it.

## Capabilities

Each capability lights up part of the UI. All are optional; see `packages/core/src/adapter.ts` for the exact types.

| Capability | Methods | What it enables |
|---|---|---|
| `hooks` | `installHooks`, `uninstall`, `isInstalled`, `normalize`, `approvalOutput?`, `location?` | Live recording: timeline, status, approvals. The installed hook runs `agenters-hook.cjs <agent-id>`, which POSTs the raw payload to the daemon; `normalize` turns it into an `AgenterEvent`. |
| `access` | `collect({ cwd })` | Context tab → folder access, permission rules, MCP servers, env var **names**. |
| `history` | `listSessions`, `readTranscript` | Imports past sessions; the Chat and Changes tabs render the transcript. |
| `live` | `listLive`, `stop` | "In terminal" badges and **Continue here**. `stop` must only stop processes the agent itself registered. |
| `chat` | `available`, `start` → `ChatRun`, `commands?` | The composer. A `ChatRun` emits `started` (with the agent's session id and, optionally, its slash commands), `message`, `delta`, `turn_end`, `permission`, `stderr`, `exit`. `commands` gives descriptions, hidden names and a default list for the `/` menu. |
| `context` | `memories`, `tempFiles?` | Context tab → memory files and temporary files. |
| `usage` | `fetch` | Plan limits in the header and the menu-bar panel. |

Without `brand`, the agent gets a neutral colour and a letter badge. Nothing outside your adapter should mention your agent by name: the UI, desktop app and CLI read names, marks and commands from the adapter (`GET /api/agents`).

## Rules

- **No secrets.** Report env var and key names, never values. Payloads pass through redaction before storage, but don't rely on it.
- **`normalize` is pure** and must never throw. Unknown payloads become `type: "unknown"`.
- **Use only documented events and fields** where the agent documents them. When you must read an undocumented file format, parse tolerantly and return nothing instead of throwing.
- **Hooks fail open.** If Agenters is down, the agent must work exactly as before.
- **Messages use the shared model** (`ChatMessage` / `ChatBlock` in `packages/core/src/chat.ts`), so the UI renders every agent the same way. File edits are recognised from `tool_use` blocks named `Edit`, `Write` or `MultiEdit` with `file_path`, `old_string` / `new_string` / `content`; map your agent's edit tool to those shapes to get diffs.
- **Paths** are stored with forward slashes (`toStoredPath`). Put OS-specific code behind `platform` from `@agenters/core`.
