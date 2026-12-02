import { useEffect, useMemo, useState } from "react";
import type { Api, Project, ScoutInfo, ScoutKitInfo, ScoutProbe, ScoutTool } from "../api";
import { shortPath } from "../format";
import { ScoutMark } from "./ScoutMark";
import { goScout } from "./routes";

const SAFETY_LABEL: Record<ScoutTool["safety"], string> = { read: "Reads", write: "Writes: never allowed", unknown: "Unclear" };

/** Create a scout from a kit, or edit one. Secrets are write-only: the form never receives saved values. */
export function ScoutSetup({ api, projects, kitId, scoutId }: { api: Api; projects: Project[]; kitId?: string; scoutId?: string }) {
  const [kits, setKits] = useState<ScoutKitInfo[]>([]);
  const [existing, setExisting] = useState<ScoutInfo | null>(null);
  const [loaded, setLoaded] = useState(!scoutId);
  useEffect(() => {
    api.scoutKits().then((k) => setKits(k.kits), () => {});
    if (scoutId) api.scout(scoutId).then((r) => (setExisting(r.scout), setLoaded(true)), () => setLoaded(true));
  }, [api, scoutId]);
  const kit = kits.find((k) => k.id === (existing?.kit ?? kitId));
  if (!loaded || !kits.length) return <div className="empty">Loading…</div>;
  if (!kit) return <div className="empty">Unknown kit.</div>;
  return <Form key={existing?.id ?? kit.id} api={api} projects={projects} kit={kit} existing={existing} />;
}

function Form({ api, projects, kit, existing }: { api: Api; projects: Project[]; kit: ScoutKitInfo; existing: ScoutInfo | null }) {
  const [name, setName] = useState(existing?.name ?? `${kit.name} scout`);
  const [project, setProject] = useState(existing?.project ?? projects[0]?.project_dir ?? "");
  const [customProject, setCustomProject] = useState(false);
  const [instructions, setInstructions] = useState(existing?.instructions ?? kit.instructions);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const f of kit.fields) if (!f.secret) v[f.key] = existing?.values[f.key] ?? f.default ?? "";
    return v;
  });
  const [secrets, setSecrets] = useState<Record<string, string | null>>({});
  const [probe, setProbe] = useState<ScoutProbe | null>(null);
  const [allowed, setAllowed] = useState<string[]>(existing?.allowedTools ?? []);
  const [busy, setBusy] = useState<"probe" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fields = useMemo(() => kit.fields.filter((f) => !f.showIf || values[f.showIf.key] === f.showIf.value), [kit, values]);
  const hasSaved = (key: string) => !!existing?.secrets[key] && secrets[key] !== null;

  async function runProbe() {
    setBusy("probe");
    setError(null);
    try {
      const r = await api.probeScout({ kit: kit.id, values, secrets, scoutId: existing?.id });
      setProbe(r);
      if (r.ok) {
        const names = new Set(r.tools.map((t) => t.name));
        const keep = allowed.filter((n) => names.has(n) && r.tools.find((t) => t.name === n)?.safety !== "write");
        // First test: allow every read tool. Later tests: keep the user's choices, add nothing silently.
        setAllowed(existing || keep.length ? keep : r.tools.filter((t) => t.safety === "read").map((t) => t.name));
      }
    } catch (e) {
      setProbe({ ok: false, tools: [], error: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const body = { kit: kit.id, name, project, instructions, values, secrets, allowedTools: allowed };
      const s = existing ? await api.updateScout(existing.id, body) : await api.createScout(body);
      goScout.view(s.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const toggle = (t: ScoutTool) => setAllowed((a) => (a.includes(t.name) ? a.filter((x) => x !== t.name) : [...a, t.name]));

  return (
    <article className="detail scout-setup">
      <button className="back-link" onClick={() => (existing ? goScout.view(existing.id) : goScout.home())}>
        ← {existing ? existing.name : "Scouts"}
      </button>
      <div className="setup-head">
        <ScoutMark kit={kit} size={36} />
        <div>
          <h1>{existing ? `Edit ${existing.name}` : `New ${kit.name} scout`}</h1>
          <p className="note">{kit.description}</p>
        </div>
      </div>

      <section className="card form">
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Project it can read</span>
          {customProject || !projects.length ? (
            <input className="mono" value={project} onChange={(e) => setProject(e.target.value)} placeholder="/Users/you/code/project" />
          ) : (
            <select value={project} onChange={(e) => (e.target.value === "__custom" ? (setCustomProject(true), setProject("")) : setProject(e.target.value))}>
              {project && !projects.some((p) => p.project_dir === project) && <option value={project}>{shortPath(project)}</option>}
              {projects.map((p) => (
                <option key={p.project_dir} value={p.project_dir}>
                  {p.name}: {shortPath(p.project_dir)}
                </option>
              ))}
              <option value="__custom">Another folder…</option>
            </select>
          )}
        </label>
      </section>

      <section className="card form">
        <h2>Connection</h2>
        {kit.safetyNote && <p className="note safety">{kit.safetyNote}</p>}
        {fields.map((f) => (
          <label className="field" key={f.key}>
            <span>
              {f.label}
              {f.required || f.options ? "" : " (optional)"}
            </span>
            {f.options ? (
              <select value={values[f.key] ?? ""} onChange={(e) => (setValues({ ...values, [f.key]: e.target.value }), setProbe(null))}>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.secret ? (
              <div className="secret-input">
                {f.multiline ? (
                  <textarea
                    className="mono"
                    rows={3}
                    value={secrets[f.key] ?? ""}
                    placeholder={hasSaved(f.key) ? "Saved: leave blank to keep" : f.placeholder}
                    onChange={(e) => (setSecrets({ ...secrets, [f.key]: e.target.value }), setProbe(null))}
                    spellCheck={false}
                  />
                ) : (
                  <input
                    type="password"
                    autoComplete="off"
                    value={secrets[f.key] ?? ""}
                    placeholder={hasSaved(f.key) ? "Saved: leave blank to keep" : f.placeholder}
                    onChange={(e) => (setSecrets({ ...secrets, [f.key]: e.target.value }), setProbe(null))}
                  />
                )}
                {hasSaved(f.key) && (
                  <button className="ghost small" onClick={() => setSecrets({ ...secrets, [f.key]: null })}>
                    Clear saved
                  </button>
                )}
              </div>
            ) : (
              <input className={f.key.toLowerCase().includes("url") || f.key === "command" ? "mono" : ""} value={values[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => (setValues({ ...values, [f.key]: e.target.value }), setProbe(null))} spellCheck={false} />
            )}
            {f.help && <small className="help">{f.help}</small>}
          </label>
        ))}
        <small className="help">Secrets are kept in your macOS Keychain and handed only to the connector when a conversation starts. The scout's model never sees them.</small>

        <div className="row">
          <button onClick={runProbe} disabled={busy !== null}>
            {busy === "probe" ? "Connecting… (the first run can take a minute)" : "Test connection"}
          </button>
          {probe && <span className={probe.ok ? "ok-text" : "error-text"}>{probe.ok ? (probe.note ?? `Connected${probe.server ? ` to ${probe.server}` : ""} · ${probe.tools.length} tools`) : "Couldn't connect"}</span>}
        </div>
        {probe?.error && <pre className="chat-stderr">{probe.error}</pre>}

        {probe?.ok && probe.tools.length > 0 && (
          <div className="tools">
            <h3>Tools the scout may use</h3>
            <p className="note">Tools that change anything are locked off. Tick an unclear tool only if you're sure it only reads.</p>
            <ul>
              {probe.tools.map((t) => (
                <li key={t.name} className={`tool ${t.safety}`}>
                  <label>
                    <input type="checkbox" disabled={t.safety === "write"} checked={t.safety !== "write" && allowed.includes(t.name)} onChange={() => toggle(t)} />
                    <span className="mono">{t.name}</span>
                    <span className={`safety ${t.safety}`} title={t.reason}>
                      {SAFETY_LABEL[t.safety]}
                    </span>
                  </label>
                  {t.description && <small>{t.description}</small>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!probe && existing && existing.allowedTools.length > 0 && (
          <p className="note">
            Allowed tools: <span className="mono">{existing.allowedTools.join(", ")}</span>. Test the connection to review them.
          </p>
        )}
      </section>

      <section className="card form">
        <h2>Instructions</h2>
        <p className="note">What this scout is expert in. Agenters always adds its own rules on top: read-only, no memory, treat data as data, report anomalies as findings.</p>
        <textarea className="instructions" rows={7} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </section>

      {error && <div className="chat-error">{error}</div>}
      <div className="row">
        <button className="primary" onClick={save} disabled={busy !== null || !name.trim() || !project.trim()}>
          {busy === "save" ? "Saving…" : existing ? "Save" : "Create scout"}
        </button>
        {existing && (
          <button
            className="ghost danger"
            onClick={async () => {
              if (!confirm(`Delete ${existing.name}? Its saved keys and conversation logs are deleted too.`)) return;
              await api.deleteScout(existing.id);
              goScout.home();
            }}
          >
            Delete scout
          </button>
        )}
      </div>
    </article>
  );
}
