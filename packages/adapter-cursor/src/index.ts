import type { AgentAdapter } from "@agenters/core";
import { CURSOR_BRAND } from "./brand.js";
import { listCursorSessions, readCursorTranscript } from "./history.js";
import { cursorHooks } from "./hooks.js";
import { AGENT_ID } from "./normalize.js";

export * from "./brand.js";
export * from "./history.js";
export * from "./hooks.js";
export * from "./normalize.js";

/** The Cursor plug-in: its agent chats, live through its hooks. Chatting from Agenters comes with its CLI. */
export const cursorAdapter: AgentAdapter = {
  id: AGENT_ID,
  displayName: "Cursor",
  brand: CURSOR_BRAND,
  hooks: cursorHooks,
  history: { listSessions: () => listCursorSessions(), readTranscript: (id) => readCursorTranscript(id) },
};

export default cursorAdapter;
