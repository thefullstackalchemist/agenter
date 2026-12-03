import { useCallback, useEffect, useState } from "react";
import { PATROL_INTERVALS } from "@agenters/shared";
import type { Api, PatrolInfo, PatrolRun } from "../api";
import { timeAgo } from "../format";
import { goScout } from "./routes";

export const every = (min: number) => (min < 60 ? `${min} min` : min < 1440 ? `${min / 60} h` : "day");

const STATUS: Record<PatrolRun["status"], string> = { ok: "All clear", beacon: "Beacon", unclear: "No verdict", error: "Failed" };

function inMinutes(iso: string): string {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  if (m <= 0) return "due now";
  return m < 60 ? `in ${m} min` : `in ${Math.round(m / 60)} h`;
}

/** A scout's patrols: the same check on a schedule. Lives in the scout's sidebar. */
export function PatrolsPanel({ api, scoutId, disabled }: { api: Api; scoutId: string; disabled?: boolean }) {
  const [patrols, setPatrols] = useState<PatrolInfo[]>([]);
  const [editing, setEditing] = useState<PatrolInfo | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => void api.patrols(scoutId).then(setPatrols, (e: Error) => setError(e.message)), [api, scoutId]);
  useEffect(() => {
    load();
    return api.subscribe((t) => t === "patrols" && load());
  }, [api, load]);
  const act = (fn: () => Promise<unknown>) => async () => {
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="patrols" aria-label="Patrols">
      <h3>Patrols</h3>
      <p className="muted small">This scout's check on a schedule. Anything that needs you shows up as a beacon in Activity.</p>
      {error && <div className="chat-error">{error}</div>}
      <ul>
        {patrols.map((p) => {
          const last = p.runs[0];
          return (
            <li key={p.id} className={`patrol ${p.enabled ? "" : "paused"}`}>
              <div className="patrol-name">
                <strong>{p.name}</strong>
                <small>
                  every {every(p.everyMinutes)} · {p.running ? "checking now…" : p.enabled ? (p.nextAt ? inMinutes(p.nextAt) : "") : "paused"}
                </small>
              </div>
              {last && (
                <button className={`patrol-last ${last.status}`} title={last.summary} disabled={!last.conversationId} onClick={() => last.conversationId && goScout.view(scoutId, last.conversationId)}>
                  <span className="dot" /> {STATUS[last.status]} · {timeAgo(last.at)}
                  {last.summary && <small>{last.summary}</small>}
                </button>
              )}
              <div className="patrol-actions">
                <button className="link" disabled={p.running || disabled} onClick={act(() => api.runPatrol(p.id))}>
                  {p.running ? "Checking…" : "Run now"}
                </button>
                <button className="link" onClick={act(() => api.patchPatrol(p.id, { enabled: !p.enabled }))}>
                  {p.enabled ? "Pause" : "Resume"}
                </button>
                <button className="link" onClick={() => setEditing(p)}>
                  Edit
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {editing ? (
        <PatrolForm
          api={api}
          scoutId={scoutId}
          patrol={editing === "new" ? undefined : editing}
          onDone={() => (setEditing(null), load())}
        />
      ) : (
        <button className="link" disabled={disabled} onClick={() => setEditing("new")}>
          + New patrol
        </button>
      )}
    </section>
  );
}

function PatrolForm({ api, scoutId, patrol, onDone }: { api: Api; scoutId: string; patrol?: PatrolInfo; onDone: () => void }) {
  const [name, setName] = useState(patrol?.name ?? "");
  const [check, setCheck] = useState(patrol?.check ?? "");
  const [everyMinutes, setEvery] = useState(patrol?.everyMinutes ?? 60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (patrol) await api.patchPatrol(patrol.id, { name, check, everyMinutes });
      else await api.createPatrol({ scoutId, name, check, everyMinutes });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="form patrol-form">
      <label className="field">
        <span>Name</span>
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Error rate" autoFocus />
      </label>
      <label className="field">
        <span>What to check</span>
        <textarea rows={4} value={check} maxLength={4000} onChange={(e) => setCheck(e.target.value)} placeholder="Is the 5xx rate of the API higher than usual in the last hour? Which endpoints?" />
      </label>
      <label className="field">
        <span>Every</span>
        <select value={everyMinutes} onChange={(e) => setEvery(Number(e.target.value))}>
          {PATROL_INTERVALS.map((m) => (
            <option key={m} value={m}>
              {every(m)}
            </option>
          ))}
        </select>
      </label>
      <small className="help">Each check is a fresh, read-only scout conversation, so it uses your agent's usage like any other. {patrol ? "" : "The first check runs right away."}</small>
      {error && <div className="chat-error">{error}</div>}
      <div className="row">
        <button className="primary" disabled={busy || !name.trim() || !check.trim()} onClick={save}>
          {patrol ? "Save" : "Start patrol"}
        </button>
        <button className="ghost" onClick={onDone}>
          Cancel
        </button>
        {patrol && (
          <button
            className="ghost danger"
            onClick={async () => {
              if (!confirm(`Delete the patrol “${patrol.name}”? Its beacons stay in Activity.`)) return;
              await api.deletePatrol(patrol.id);
              onDone();
            }}
          >
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
