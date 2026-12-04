/**
 * The Agenters assistant: a chat with Agenters itself, driven by the harness model. It answers about your
 * chats, starts and messages agents, and asks scouts; anything that acts goes through the usual approvals.
 */

/** Its id where a session id is expected (approvals, routes): there's one assistant conversation. */
export const ASSISTANT_ID = "agenters";

export interface AssistantStatus {
  /** A harness model is set up (Settings → Harness model). */
  configured: boolean;
  model?: string;
  busy: boolean;
  /** What it's doing right now, e.g. "Asking Mongo scout…". */
  activity?: string;
  /** The last turn failed: why. */
  error?: string;
}
