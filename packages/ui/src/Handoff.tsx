import { useEffect, useState } from "react";
import type { Api, RemoteEvent } from "./api";
import { useAgents } from "./agents";
import { setDraft } from "./chat/Composer";
import { shortPath } from "./format";

const VERB: Partial<Record<RemoteEvent["type"], string>> = { "ci.failed": "Fix", "pr.comment": "Address", "pr.review": "Address", "pr.conflict": "Resolve" };

/** "Fix with Claude Code" on an Activity row: prepare an isolated copy and a task, then open a new chat with it. */
export function HandoffActions({ api, e }: { api: Api; e: RemoteEvent }) {
  const agent = useAgents().list.find((a) => a.capabilities.chat);
  const [open, setOpen] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushed, setPushed] = useState<{ branch: string; commits: number; prUrl?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const verb = VERB[e.type];
  if (!verb || e.self || !agent) return null;
  const h = e.handoff;

  return (
    <div className="handoff">
      <div className="row">
        <button className="primary" onClick={() => setOpen(!open)} aria-expanded={open}>
          {h ? "Hand off again…" : `${verb} with ${agent.displayName}…`}
        </button>
        {h && (
          <>
            <span className="muted small" title={h.cwd}>
              Handed off · {h.worktree ? "isolated copy" : "your folder"} {shortPath(h.cwd)}
            </span>
            {h.worktree && h.pushTo && !h.pushedAt && !pushed && (
              <button
                disabled={pushing}
                onClick={async () => {
                  setPushing(true);
                  setError(null);
                  try {
                    setPushed(await api.pushHandoff(e.id));
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setPushing(false);
                  }
                }}
              >
                {pushing ? "Pushing…" : `Push to ${h.pushTo}`}
              </button>
            )}
            {(pushed || h.pushedAt) && <span className="ok-text">Pushed to {pushed?.branch ?? h.pushTo}</span>}
            {pushed?.prUrl && (
              <a href={pushed.prUrl} target="_blank" rel="noreferrer">
                Open a PR →
              </a>
            )}
            {h.noPushReason && <span className="muted small">{h.noPushReason}</span>}
          </>
        )}
      </div>
      {error && <div className="chat-error">{error}</div>}
      {open && <Prepare api={api} e={e} agentName={agent.displayName} onCancel={() => setOpen(false)} />}
    </div>
  );
}

function Prepare({ api, e, agentName, onCancel }: { api: Api; e: RemoteEvent; agentName: string; onCancel: () => void }) {
  const [clones, setClones] = useState<{ path: string; remote: string }[] | null>(null);
  const [folder, setFolder] = useState("");
  const [isolated, setIsolated] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.eventClones(e.id).then(
      (r) => (setClones(r.clones), setFolder(r.remembered ?? r.clones[0]?.path ?? "")),
      () => setClones([]),
    );
  }, [api, e.id]);
  const branch = e.pr?.branch ?? e.ci?.branch;

  return (
    <div className="form sub-form">
      <label className="field">
        <span>Your clone of {e.repo}</span>
        {clones && clones.length > 0 ? (
          <select value={folder} onChange={(x) => setFolder(x.target.value === "__other" ? "" : x.target.value)}>
            {clones.map((c) => (
              <option key={c.path} value={c.path}>
                {shortPath(c.path)}
              </option>
            ))}
            {!clones.some((c) => c.path === folder) && <option value={folder}>{folder || "Another folder…"}</option>}
            <option value="__other">Another folder…</option>
          </select>
        ) : null}
        {(!clones?.length || !clones.some((c) => c.path === folder)) && (
          <input className="mono" value={folder} onChange={(x) => setFolder(x.target.value)} placeholder="/Users/you/code/repo" />
        )}
        {clones?.length === 0 && <small className="help">No project in Agenters is a clone of {e.repo} yet. Enter the folder where you cloned it.</small>}
      </label>
      <label className="check">
        <input type="radio" checked={isolated} onChange={() => setIsolated(true)} />
        <span>
          <strong>Isolated copy (recommended).</strong> Agenters makes a separate git worktree of <code>{branch}</code>; your checkout and uncommitted work stay untouched. You push the result from here.
        </span>
      </label>
      <label className="check">
        <input type="radio" checked={!isolated} onChange={() => setIsolated(false)} />
        <span>
          <strong>Work in my folder as-is.</strong> {agentName} works in your checkout and asks before switching branches.
        </span>
      </label>
      {error && <div className="chat-error">{error}</div>}
      <div className="row">
        <button
          className="primary"
          disabled={busy || !folder.trim()}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const r = await api.prepareHandoff(e.id, { folder: folder.trim(), isolated });
              setDraft("new-chat", r.prompt);
              location.hash = `/new/${encodeURIComponent(r.cwd)}`;
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          {busy ? "Preparing…" : "Prepare chat"}
        </button>
        <button className="ghost" onClick={onCancel}>
          Cancel
        </button>
        <span className="muted small">You'll see the task before anything is sent.</span>
      </div>
    </div>
  );
}
