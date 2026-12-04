import { useCallback, useEffect, useState } from "react";
import type { Api, Beacon } from "./api";
import { HandoffControls } from "./Handoff";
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
  const h = b.handoff;
  return (
    <HandoffControls
      verb="Fix"
      handedOff={h && (h.worktree ? `isolated copy on ${h.branch}` : `your folder ${shortPath(h.cwd)}`)}
      pushLabel={h?.worktree ? "Push branch" : undefined}
      pushedTo={h?.pushedAt ? h.branch : undefined}
      isolatedHelp={<>A new branch from the commit {shortPath(b.project)} is on, in a separate git worktree. Your checkout and uncommitted work stay untouched; you push the branch from here.</>}
      folderHelp={<>The agent works in {shortPath(b.project)}.</>}
      prepare={(isolated) => api.prepareBeacon(b.id, isolated)}
      push={() => api.pushBeacon(b.id)}
    />
  );
}
