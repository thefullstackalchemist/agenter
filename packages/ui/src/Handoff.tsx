import { useEffect, useState, type ReactNode } from "react";
import type { Api, RemoteEvent } from "./api";
import { useAgents } from "./agents";
import { setDraft } from "./chat/Composer";
import { shortPath } from "./format";

type Pushed = { branch: string; prUrl?: string };

/**
 * "Fix with <agent>…": choose an isolated copy or your own folder, prepare the task, open New chat with it
 * (nothing is sent until the user presses Send), then push the agent's commits. Shared by Activity events
 * and patrol beacons; each supplies how to prepare and push.
 */
export function HandoffControls(props: {
  verb: string;
  /** "Handed off · …" once prepared. */
  handedOff?: string;
  /** Shown when the isolated copy has something to push. */
  pushLabel?: string;
  pushedTo?: string;
  noPushReason?: string;
  isolatedHelp: ReactNode;
  folderHelp: ReactNode;
  /** Extra fields above the choice (e.g. which local clone). */
  fields?: ReactNode;
  canPrepare?: boolean;
  prepare: (isolated: boolean) => Promise<{ cwd: string; prompt: string }>;
  push?: () => Promise<Pushed>;
}) {
  const agent = useAgents().list.find((a) => a.capabilities.chat);
  const [open, setOpen] = useState(false);
  const [isolated, setIsolated] = useState(true);
  const [busy, setBusy] = useState<"prepare" | "push" | null>(null);
  const [pushed, setPushed] = useState<Pushed | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!agent) return null;
  const run = async (what: "prepare" | "push", fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const pushedTo = pushed?.branch ?? props.pushedTo;

  return (
    <div className="handoff">
      <div className="row">
        <button className="primary" onClick={() => setOpen(!open)} aria-expanded={open}>
          {props.handedOff ? "Hand off again…" : `${props.verb} with ${agent.displayName}…`}
        </button>
        {props.handedOff && <span className="muted small">Handed off · {props.handedOff}</span>}
        {props.push && props.pushLabel && !pushedTo && (
          <button disabled={!!busy} onClick={() => run("push", async () => setPushed(await props.push!()))}>
            {busy === "push" ? "Pushing…" : props.pushLabel}
          </button>
        )}
        {pushedTo && <span className="ok-text">Pushed to {pushedTo}</span>}
        {pushed?.prUrl && (
          <a href={pushed.prUrl} target="_blank" rel="noreferrer">
            Open a PR →
          </a>
        )}
        {props.noPushReason && <span className="muted small">{props.noPushReason}</span>}
      </div>
      {error && <div className="chat-error">{error}</div>}
      {open && (
        <div className="form sub-form">
          {props.fields}
          <label className="check">
            <input type="radio" checked={isolated} onChange={() => setIsolated(true)} />
            <span>
              <strong>Isolated copy (recommended).</strong> {props.isolatedHelp}
            </span>
          </label>
          <label className="check">
            <input type="radio" checked={!isolated} onChange={() => setIsolated(false)} />
            <span>
              <strong>Work in my folder as-is.</strong> {props.folderHelp}
            </span>
          </label>
          <div className="row">
            <button
              className="primary"
              disabled={!!busy || props.canPrepare === false}
              onClick={() =>
                run("prepare", async () => {
                  const r = await props.prepare(isolated);
                  setDraft("new-chat", r.prompt);
                  location.hash = `/new/${encodeURIComponent(r.cwd)}`;
                })
              }
            >
              {busy === "prepare" ? "Preparing…" : "Prepare chat"}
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

const VERB: Partial<Record<RemoteEvent["type"], string>> = { "ci.failed": "Fix", "pr.comment": "Address", "pr.review": "Address", "pr.conflict": "Resolve" };

/** On an Activity row: hand a failed pipeline, review comment or conflict to the agent. */
export function HandoffActions({ api, e }: { api: Api; e: RemoteEvent }) {
  const [folder, setFolder] = useState("");
  const verb = VERB[e.type];
  if (!verb || e.self) return null;
  const h = e.handoff;
  if (h?.auto && h.variantId) return <AutoFixStatus api={api} e={e} />;
  const branch = e.pr?.branch ?? e.ci?.branch;
  return (
    <HandoffControls
      verb={verb}
      handedOff={h && `${h.worktree ? "isolated copy" : "your folder"} ${shortPath(h.cwd)}`}
      pushLabel={h?.worktree && h.pushTo ? `Push to ${h.pushTo}` : undefined}
      pushedTo={h?.pushedAt ? h.pushTo : undefined}
      noPushReason={h?.noPushReason}
      fields={<ClonePicker api={api} e={e} folder={folder} setFolder={setFolder} />}
      canPrepare={!!folder.trim()}
      isolatedHelp={
        <>
          Agenters makes a separate git worktree of <code>{branch}</code>; your checkout and uncommitted work stay untouched. You push the result from here.
        </>
      }
      folderHelp="The agent works in your checkout and asks before switching branches."
      prepare={(isolated) => api.prepareHandoff(e.id, { folder: folder.trim(), isolated })}
      push={() => api.pushHandoff(e.id)}
    />
  );
}

/** Which local clone of the event's repo to use: found among projects by git remote, or typed in. */
function ClonePicker({ api, e, folder, setFolder }: { api: Api; e: RemoteEvent; folder: string; setFolder: (f: string) => void }) {
  const [clones, setClones] = useState<{ path: string; remote: string }[] | null>(null);
  useEffect(() => {
    api.eventClones(e.id).then(
      (r) => (setClones(r.clones), setFolder(r.remembered ?? r.clones[0]?.path ?? "")),
      () => setClones([]),
    );
  }, [api, e.id, setFolder]);
  const known = clones?.some((c) => c.path === folder);
  return (
    <label className="field">
      <span>Your clone of {e.repo}</span>
      {clones && clones.length > 0 && (
        <select value={known ? folder : "__other"} onChange={(x) => setFolder(x.target.value === "__other" ? "" : x.target.value)}>
          {clones.map((c) => (
            <option key={c.path} value={c.path}>
              {shortPath(c.path)}
            </option>
          ))}
          <option value="__other">Another folder…</option>
        </select>
      )}
      {!known && <input className="mono" value={folder} onChange={(x) => setFolder(x.target.value)} placeholder="/Users/you/code/repo" />}
      {clones?.length === 0 && <small className="help">No project in Agenters is a clone of {e.repo} yet. Enter the folder where you cloned it.</small>}
    </label>
  );
}

/** An event a repo patrol is fixing in a variant: open the chat, then push and converge. */
function AutoFixStatus({ api, e }: { api: Api; e: RemoteEvent }) {
  const h = e.handoff!;
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="handoff">
      <div className="row">
        <span className="auto-tag">Auto-fix</span>
        <span className="muted small">
          in a variant of <code>{h.pushTo}</code>
        </span>
        {h.sessionId && <a href={`#/s/${encodeURIComponent(h.sessionId)}`}>Open the chat →</a>}
        {state === "done" ? (
          <span className="ok-text">Pushed to {h.pushTo} and converged</span>
        ) : (
          <button
            disabled={state === "busy"}
            onClick={async () => {
              setState("busy");
              setError(null);
              try {
                await api.convergeVariant(h.variantId!, true);
                setState("done");
              } catch (err) {
                setError((err as Error).message);
                setState("idle");
              }
            }}
          >
            {state === "busy" ? "Pushing…" : `Push to ${h.pushTo} & converge`}
          </button>
        )}
      </div>
      {error && <div className="chat-error">{error}</div>}
    </div>
  );
}
