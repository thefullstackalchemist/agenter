import type { SessionActivity } from "@agenters/shared";
import type { Session } from "../api";
import { go } from "../routes";

export const FILTERS = ["all", "working", "waiting", "terminal", "idle", "ended"] as const;
export type Filter = (typeof FILTERS)[number];
export const FILTER_LABEL: Record<Filter, string> = { all: "All", working: "Working", waiting: "Needs you", terminal: "In terminal", idle: "Idle", ended: "Ended" };
/** Stale sessions (no news for a while, never ended) are listed under Idle. */
export const matches = (f: Filter, a: SessionActivity) => f === "all" || f === a || (f === "idle" && a === "stale");

/** "Chats", the status filter (with counts) and New chat. */
export function ListToolbar({ sessions, filter, onFilter }: { sessions: Session[]; filter: Filter; onFilter: (f: Filter) => void }) {
  return (
    <div className="list-title">
      <h2>Chats</h2>
      <label className="status-select">
        <span className="sr-only">Show</span>
        <select value={filter} onChange={(e) => onFilter(e.target.value as Filter)} aria-label="Filter chats by status">
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {FILTER_LABEL[f]} ({sessions.filter((s) => matches(f, s.activity)).length})
            </option>
          ))}
        </select>
      </label>
      <button className="primary new-btn" onClick={() => go.newChat()}>
        + New chat
      </button>
    </div>
  );
}
