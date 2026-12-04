import { useCallback, useEffect, useMemo, useState } from "react";
import type { Api, RemoteEvent } from "./api";
import { timeAgo } from "./format";
import { HandoffActions } from "./Handoff";
import { Beacons } from "./Beacons";

const TYPE_LABEL: Record<RemoteEvent["type"], string> = {
  "pr.comment": "Comment",
  "pr.review": "Review",
  "pr.review_requested": "Review requested",
  "pr.conflict": "Merge conflict",
  "ci.failed": "Pipeline failed",
  "ci.passed": "Pipeline passed",
};
const FILTERS: { key: string; label: string }[] = [
  { key: "", label: "All" },
  { key: "pr.", label: "Pull requests" },
  { key: "ci.failed", label: "Failed pipelines" },
];

/** What happened on watched repos. Comment text is other people's words: shown as plain text, never rendered or obeyed. */
export function ActivityView({ api }: { api: Api }) {
  const [events, setEvents] = useState<RemoteEvent[] | null>(null);
  const [type, setType] = useState("");
  const [repo, setRepo] = useState("");
  const [connected, setConnected] = useState<boolean | null>(null);
  const load = useCallback(() => {
    api.remoteEvents({ type: type || undefined, repo: repo || undefined }).then((r) => setEvents(r.events), () => setEvents([]));
  }, [api, type, repo]);
  useEffect(() => {
    load();
    api.connections().then((r) => setConnected(r.connections.some((c) => c.repos.length > 0)), () => {});
    return api.subscribe((t) => (t === "remote" || t === "connections" || t === "remote.read") && load());
  }, [api, load]);
  const repos = useMemo(() => [...new Set((events ?? []).map((e) => e.repo))].sort(), [events]);
  const unread = (events ?? []).filter((e) => !e.read);

  return (
    <article className="detail activity">
      <div className="activity-head">
        <h1>Activity</h1>
        {unread.length > 0 && (
          <button className="ghost" onClick={() => void api.markRemoteRead("all").then(load)}>
            Mark all read
          </button>
        )}
      </div>
      <Beacons api={api} />
      {connected === false && (
        <div className="banner warn">
          Connect GitHub or Bitbucket and pick repos in <a href="#/settings">Settings</a> to see PR comments and pipelines here.
        </div>
      )}
      <div className="row">
        <div className="chips">
          {FILTERS.map((f) => (
            <button key={f.key} className={type === f.key ? "on" : ""} onClick={() => setType(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
        {repos.length > 1 && (
          <select value={repo} onChange={(e) => setRepo(e.target.value)} aria-label="Repository">
            <option value="">All repos</option>
            {repos.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        )}
      </div>
      {events === null ? (
        <div className="empty">Loading…</div>
      ) : events.length === 0 ? (
        <div className="empty">Nothing yet.</div>
      ) : (
        <ul className="activity-list">
          {events.map((e) => (
            <li key={e.id} className={`act ${e.type.replace(".", "-")} ${e.read ? "" : "unread"}`}>
              <div className="act-top">
                <span className="act-type">{TYPE_LABEL[e.type]}</span>
                <span className="act-where">
                  {e.repo}
                  {e.pr && ` · #${e.pr.number}${e.pr.title ? ` ${e.pr.title}` : ""}`}
                  {!e.pr && e.ci?.branch && ` · ${e.ci.branch}`}
                </span>
                <span className="muted small">{timeAgo(e.at)}</span>
              </div>
              <div className="act-meta muted small">
                {e.author && <span>{e.self ? "You" : e.author}</span>}
                {e.file && (
                  <span className="mono">
                    {e.file.path}
                    {e.file.line ? `:${e.file.line}` : ""}
                  </span>
                )}
                {e.ci && <span>{e.ci.name}</span>}
                {e.pr?.mine && <span>your PR</span>}
              </div>
              {e.body && <p className="act-body">{e.body}</p>}
              <a href={e.url} target="_blank" rel="noreferrer" onClick={() => !e.read && void api.markRemoteRead([e.id])}>
                Open on {e.host === "github" ? "GitHub" : "Bitbucket"} →
              </a>
              <HandoffActions api={api} e={e} />
              {e.autoSkipped && !e.handoff && <small className="muted act-skipped">Not auto-fixed: {e.autoSkipped}.</small>}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
