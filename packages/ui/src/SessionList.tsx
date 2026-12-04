import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ACTIVITY_LABEL, baseName, hueOf, type SessionActivity } from "@agenters/shared";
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

/** Project groups you collapsed (their folders), kept between launches. */
const COLLAPSED_KEY = "agenters.collapsedProjects";
function loadCollapsed(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Chats by project, in list order (the project with the latest chat first). */
function byProject(sessions: Session[]): { dir: string; chats: Session[] }[] {
  const groups = new Map<string, Session[]>();
  for (const s of sessions) {
    const dir = s.project_dir ?? s.cwd ?? "";
    groups.set(dir, [...(groups.get(dir) ?? []), s]);
  }
  return [...groups].map(([dir, chats]) => ({ dir, chats }));
}

export function SessionList({
  sessions,
  selectedId,
  preparing = [],
  selectedVariant,
  assistant,
  tabs,
}: {
  sessions: Session[];
  selectedId?: string;
  /** Variants being made (their chat starts when ready), shown above the chats. */
  preparing?: VariantInfo[];
  selectedVariant?: string;
  /** Pinned above every chat: the Agenters assistant. */
  assistant?: ReactNode;
  /** Above the list: the agent tabs. */
  tabs?: ReactNode;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const list = useRef<HTMLUListElement>(null);
  const agents = useAgents();
  const shown = sessions.filter((s) => matches(filter, s.activity));

  const setOpen = (dir: string, open: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (open) next.delete(dir);
      else next.add(dir);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });

  // A project pill elsewhere (e.g. in a chat's header) asks to show its project: open that group, scroll to it.
  useEffect(() => {
    const on = (e: Event) => {
      const dir = (e as CustomEvent<string>).detail;
      if (!dir) return;
      setOpen(dir, true);
      requestAnimationFrame(() => list.current?.querySelector(`[data-project="${CSS.escape(dir)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    window.addEventListener("agenters:project", on);
    return () => window.removeEventListener("agenters:project", on);
  }, []);

  return (
    <>
      <div className="list-head">
        {tabs}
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
                    <ProjectPill dir={v.project} />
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
        <ul className="sessions grouped" ref={list}>
          {byProject(shown).map(({ dir, chats }) => {
            const open = !collapsed.has(dir);
            const working = chats.find((c) => c.activity === "working") ?? chats.find((c) => c.activity === "waiting");
            return (
              <li key={dir} className={`project-group ${open ? "open" : ""}`} data-project={dir} style={{ "--pill-h": String(hueOf(dir)) } as CSSProperties}>
                <button className="group-label" aria-expanded={open} title={dir} onClick={() => setOpen(dir, !open)}>
                  <span className="caret" aria-hidden="true" />
                  {baseName(dir) || "No project"}
                  {working && !open && <AgentMark agent={working.agent} activity={working.activity} size={13} />}
                </button>
                {open && (
                  <ul className="group-chats">
                    {chats.map((s) => (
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
                            {s.git_branch && <span className="branch">⎇ {s.git_branch}</span>}
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
