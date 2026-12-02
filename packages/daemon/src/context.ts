import type { AgentAdapter, AgentersConfig, SessionActivity, SessionRow, Store } from "@agenters/core";
import type { Approvals } from "./approvals.js";
import type { ChatManager } from "./chats.js";
import type { LiveTracker } from "./services/live.js";
import type { UsageService } from "./services/usage.js";

/** A session row plus what the UI needs: live process, chat state and the computed activity. */
export type DecoratedSession = SessionRow & {
  live: { pid: number; kind: string | null } | null;
  chat: { active: boolean; busy: boolean };
  canChat: boolean;
  activity: SessionActivity;
};

/** Everything route handlers share. Built once in createDaemon. */
export interface DaemonContext {
  store: Store;
  adapters: Map<string, AgentAdapter>;
  config: AgentersConfig;
  configFile?: string;
  log: (msg: string) => void;
  broadcast: (type: string, data: unknown) => void;
  approverCount: () => number;
  approvals: Approvals;
  chats: ChatManager;
  live: LiveTracker;
  usage: UsageService;
  /** Sessions whose agent process was started by Agenters (from the hook's `driven` flag or our runs). */
  drivenSessions: Set<string>;
  decorate: (s: SessionRow) => DecoratedSession;
  syncHistory: () => number;
}
