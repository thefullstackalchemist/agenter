import { useCallback, useEffect, useState } from "react";
import type { Api, Beacon } from "./api";
import { useAgents } from "./agents";
import { setDraft } from "./chat/Composer";
import { shortPath, timeAgo } from "./format";
import { goScout } from "./scouts/routes";

/** Beacons raised by patrols: open ones first, then the last few closed. Shown at the top of Activity. */
export function Beacons({ api }: { api: Api }) {
  const [list, setList] = useState<Beacon[]>([]);
  const load = useCallback(() => void api.beacons().then((r) => setList(r.beacons), () => {}), [api]);
  useEffect(() => {
    load();
    return api.subscribe((t) => (t === "beacons" || t === "patrols") && load());
  }, [api, load]);
  const open = list.filter((b) => !b.closedAt);
  const closed = list.filter((b) => b.closedAt).slice(0, 3);
  if (!list.length) return null;
  return (
    <section className="beacons" aria-label="Beacons">
      <h2>
        Beacons <small className="muted">from patrols</small>
      </h2>
      {open.length === 0 && <p className="muted small">No open beacons. Patrols are quiet.</p>}
      <ul>
        {open.map((b) => (
          <BeaconRow key={b.id} api={api} b={b} />
        ))}
        {closed.map((b) => (
          <BeaconRow key={b.id} api={api} b={b} />
        ))}
      </ul>
    </section>
  );
}

function BeaconRow({ api, b }: { api: Api; b: Beacon }) {
  const [expanded, setExpanded] = useState(false);
  const long = b.finding.length > 280;
  const closed = !!b.closedAt;
  return (
    <li className={`beacon ${closed ? "closed" : ""} ${b.read ? "" : "unread"}`} onMouseEnter={() => !b.read && !closed && void api.markBeaconsRead([b.id])}>
      <div className="beacon-head">
        {b.severity && <span className={`sev ${b.severity}`}>{b.severity}</span>}
        <strong>{b.patrolName}</strong>
        <span className="muted small">
          {b.scoutName} scout · {timeAgo(b.lastSeenAt)}
          {b.repeats > 0 ? ` · seen ${b.repeats + 1}×` : ""}
          {closed ? (b.closedBy === "patrol" ? " · cleared by a later check" : " · dismissed") : ""}
        </span>
      </div>
      <pre className={`beacon-finding ${expanded || !long ? "" : "clipped"}`}>{b.finding}</pre>
      <div className="row">
        {long && (
          <button className="link" onClick={() => setExpanded(!expanded)}>
            {expanded ? "Less" : "More"}
          </button>
        )}
        <button className="link" onClick={() => goScout.view(b.scoutId, b.conversationId)}>
          View the check →
        </button>
        {!closed && (
          <button className="link" onClick={() => void api.closeBeacon(b.id)}>
            Dismiss
          </button>
        )}
      </div>
      {!closed && <BeaconHandoff api={api} b={b} />}
    </li>
  );
}

function BeaconHandoff({ api, b }: { api: Api; b: Beacon }) {
  const agent = useAgents().list.find((a) => a.capabilities.chat);
  const [open, setOpen] = useState(false);
  const [isolated, setIsolated] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pushed, setPushed] = useState<{ branch: string; prUrl?: string } | null>(null);
  if (!agent) return null;
  const h = b.handoff;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="handoff">
      <div className="row">
        <button className="primary" onClick={() => setOpen(!open)} aria-expanded={open}>
          {h ? "Hand off again…" : `Fix with ${agent.displayName}…`}
        </button>
        {h && (
          <span className="muted small" title={h.cwd}>
            Handed off · {h.worktree ? `isolated copy on ${h.branch}` : `your folder ${shortPath(h.cwd)}`}
          </span>
        )}
        {h?.worktree && !h.pushedAt && !pushed && (
          <button disabled={busy} onClick={() => run(async () => setPushed(await api.pushBeacon(b.id)))}>
            {busy ? "Pushing…" : "Push branch"}
          </button>
        )}
        {(pushed || h?.pushedAt) && <span className="ok-text">Pushed {pushed?.branch ?? h?.branch}</span>}
        {pushed?.prUrl && (
          <a href={pushed.prUrl} target="_blank" rel="noreferrer">
            Open a PR →
          </a>
        )}
      </div>
      {error && <div className="chat-error">{error}</div>}
      {open && (
        <div className="form sub-form">
          <label className="check">
            <input type="radio" checked={isolated} onChange={() => setIsolated(true)} />
            <span>
              <strong>Isolated copy (recommended).</strong> A new branch from the commit {shortPath(b.project)} is on, in a separate git worktree. Your checkout and uncommitted work stay untouched; you push the branch from here.
            </span>
          </label>
          <label className="check">
            <input type="radio" checked={!isolated} onChange={() => setIsolated(false)} />
            <span>
              <strong>Work in my folder as-is.</strong> {agent.displayName} works in {shortPath(b.project)}.
            </span>
          </label>
          <div className="row">
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const r = await api.prepareBeacon(b.id, isolated);
                  setDraft("new-chat", r.prompt);
                  location.hash = `/new/${encodeURIComponent(r.cwd)}`;
                })
              }
            >
              {busy ? "Preparing…" : "Prepare chat"}
            </button>
            <button className="ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <span className="muted small">You'll see the task before anything is sent.</span>
          </div>
        </div>
      )}
    </div>
  );
}
