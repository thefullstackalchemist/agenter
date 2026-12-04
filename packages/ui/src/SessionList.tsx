import { useState, type ReactNode } from "react";
import { ACTIVITY_LABEL, type SessionActivity } from "@agenters/shared";
import type { Session, VariantInfo } from "./api";
import { goVariant, variantStatusText } from "./VariantProgress";
import { timeAgo } from "./format";
import { go } from "./App";
import { AgentMark, useAgents } from "./agents";
import { ProjectPill } from "./ProjectPill";

const FILTERS = ["all", "working", "waiting", "terminal", "idle", "ended"] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABEL: Record<Filter, string> = { all: "All", working: "Working", waiting: "Needs you", terminal: "In terminal", idle: "Idle", ended: "Ended" };
/** Stale sessions (no news for a while, never ended) are listed under Idle. */
const matches = (f: Filter, a: SessionActivity) => f === "all" || f === a || (f === "idle" && a === "stale");

export function SessionList({
  sessions,
  selectedId,
  showProject,
  preparing = [],
  selectedVariant,
  assistant,
}: {
  sessions: Session[];
  selectedId?: string;
  showProject: boolean;
  /** Variants being made (their chat starts when ready), shown above the chats. */
  preparing?: VariantInfo[];
  selectedVariant?: string;
  /** Pinned above every chat: the Agenters assistant. */
  assistant?: ReactNode;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const agents = useAgents();
  const shown = sessions.filter((s) => matches(filter, s.activity));

  return (
    <>
      <div className="list-head">
        <div className="list-title">
          <h2>Chats</h2>
          <label className="status-select">
            <span className="sr-only">Show</span>
            <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="Filter chats by status">
              {FILTERS.map((f) => (
                <option key={f} value={f}>
                  {FILTER_LABEL[f]} ({sessions.filter((s) => matches(f, s.activity)).length})
                </option>
              ))}
            </select>
          </label>
          <button className="primary new-btn" onClick={() => (location.hash = "/new")}>
            + New chat
          </button>
        </div>
      </div>
      {assistant}
      {preparing.length > 0 && (
        <ul className="sessions preparing">
          {preparing.map((v) => {
            const status = variantStatusText(v, agents.list.find((a) => a.capabilities.chat)?.displayName ?? "the agent");
            return (
              <li key={v.id}>
                <button className={`session-row ${v.id === selectedVariant ? "selected" : ""}`} onClick={() => goVariant(v.id)}>
                  <div className="row-top">
                    {status === "Failed" ? <span className="variant-mark failed">!</span> : <span className="spinner" aria-hidden="true" />}
                    <span className="name">New chat in a variant</span>
                  </div>
                  <div className="row-meta">
                    <span className={`activity-label ${status === "Failed" ? "ended" : "working"}`}>{status}</span>
                    <span className="branch">⎇ {v.branch}</span>
                    {showProject && <ProjectPill dir={v.project} />}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length === 0 && preparing.length === 0 ? (
        <div className="empty">
          {sessions.length === 0 ? (
            <p>
              <strong>No chats here yet.</strong> Start one with <em>New chat</em>, or keep using your agent in a terminal and it shows up here.
            </p>
          ) : (
            <p>No {FILTER_LABEL[filter].toLowerCase()} chats.</p>
          )}
        </div>
      ) : (
        <ul className="sessions">
          {shown.map((s) => (
            <li key={s.id}>
              <button className={`session-row ${s.id === selectedId ? "selected" : ""}`} onClick={() => go.session(s.id)}>
                <div className="row-top">
                  <AgentMark agent={s.agent} activity={s.activity} />
                  <span className="name">{s.name ?? <em>Untitled chat</em>}</span>
                  <span className="when" title={s.last_seen}>
                    {timeAgo(s.last_seen)}
                  </span>
                </div>
                <div className="row-meta">
                  <span className={`activity-label ${s.activity}`}>{ACTIVITY_LABEL[s.activity]}</span>
                  {s.origin === "agenters" && <span className="badge mine">Agenters</span>}
                  <span className="agent">{agents.get(s.agent)?.displayName ?? s.agent}</span>
                  {s.git_branch && <span className="branch">⎇ {s.git_branch}</span>}
                  {showProject && <ProjectPill dir={s.project_dir ?? s.cwd} />}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
