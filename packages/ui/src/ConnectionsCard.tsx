import { useCallback, useEffect, useMemo, useState } from "react";
import { RepoPatrols } from "./RepoPatrols";
import type { Api, ConnectionInfo, GitHostKind, GitHostKindInfo, RepoRef } from "./api";
import { timeAgo } from "./format";

/** Settings → Connections: GitHub / Bitbucket Cloud accounts and the repos Agenters watches (read-only). */
export function ConnectionsCard({ api }: { api: Api }) {
  const [list, setList] = useState<ConnectionInfo[] | null>(null);
  const [hosts, setHosts] = useState<GitHostKindInfo[]>([]);
  const [adding, setAdding] = useState<GitHostKind | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [patrolling, setPatrolling] = useState<string | null>(null);
  const load = useCallback(() => api.connections().then((r) => (setList(r.connections), setHosts(r.hosts)), () => setList([])), [api]);
  useEffect(() => {
    void load();
    return api.subscribe((type, data) => type === "connections" && setList((data as { connections: ConnectionInfo[] }).connections));
  }, [api, load]);
  const label = (k: GitHostKind) => hosts.find((h) => h.kind === k)?.label ?? k;

  return (
    <section className="card">
      <h2>Connections</h2>
      <p className="note">
        Agenters checks the repos you pick for PR comments, reviews, review requests and pipeline results, and shows them under Activity. Read-only: nothing is posted back. Tokens are stored in your Keychain.
      </p>
      {list?.map((c) =>
        picking === c.id ? (
          <RepoPicker key={c.id} api={api} c={c} onDone={() => setPicking(null)} />
        ) : patrolling === c.id ? (
          <RepoPatrols key={c.id} api={api} c={c} onDone={() => setPatrolling(null)} />
        ) : (
          <div className="conn-row" key={c.id}>
            <div className="conn-text">
              <strong>
                {label(c.kind)} · {c.account}
              </strong>
              <small className="muted">
                {c.repos.length ? `${c.repos.length} repo${c.repos.length === 1 ? "" : "s"}: ${c.repos.slice(0, 3).join(", ")}${c.repos.length > 3 ? "…" : ""}` : "No repos picked yet"}
                {c.lastPoll && (c.lastPoll.ok ? ` · checked ${timeAgo(c.lastPoll.at)}` : "")}
              </small>
              {c.lastPoll && !c.lastPoll.ok && <small className="error-text">{c.lastPoll.error}</small>}
              {!c.hasToken && <small className="error-text">The token is missing; connect again.</small>}
            </div>
            <button onClick={() => setPicking(c.id)}>Repos</button>
            <button onClick={() => setPatrolling(c.id)} disabled={!c.repos.length} title="Let an agent fix failed pipelines, comments and conflicts on your PRs, per repo">
              Auto-fix{Object.values(c.patrols ?? {}).filter((p) => p.enabled).length ? ` (${Object.values(c.patrols ?? {}).filter((p) => p.enabled).length})` : ""}
            </button>
            <button onClick={() => void api.pollConnection(c.id)} disabled={!c.repos.length}>
              Check now
            </button>
            <button className="ghost" onClick={() => confirm(`Disconnect ${label(c.kind)} (${c.account})? The token and its activity are deleted.`) && void api.removeConnection(c.id)}>
              Disconnect
            </button>
          </div>
        ),
      )}
      {adding ? (
        <AddConnection api={api} host={hosts.find((h) => h.kind === adding)!} onCancel={() => setAdding(null)} onAdded={(c) => (setAdding(null), void load(), setPicking(c.id))} />
      ) : (
        <div className="row">
          {hosts.map((h) => (
            <button key={h.kind} onClick={() => setAdding(h.kind)}>
              + Connect {h.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function AddConnection({ api, host, onCancel, onAdded }: { api: Api; host: GitHostKindInfo; onCancel: () => void; onAdded: (c: ConnectionInfo) => void }) {
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="form sub-form">
      <h3>Connect {host.label}</h3>
      <p className="note">
        {host.tokenHelp}{" "}
        <a href={host.tokenUrl} target="_blank" rel="noreferrer">
          Create a token →
        </a>
      </p>
      {host.needsEmail && (
        <label className="field">
          <span>Atlassian account email</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </label>
      )}
      <label className="field">
        <span>{host.needsEmail ? "API token" : "Token"}</span>
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
      </label>
      <details>
        <summary className="muted small">API address (GitHub Enterprise and similar)</summary>
        <label className="field">
          <span>API address</span>
          <input className="mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={host.defaultBaseUrl} />
        </label>
      </details>
      {error && <div className="chat-error">{error}</div>}
      <div className="row">
        <button
          className="primary"
          disabled={busy || !token || (host.needsEmail && !email)}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              onAdded(await api.addConnection({ kind: host.kind, token, email: email || undefined, baseUrl: baseUrl || undefined }));
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Checking…" : "Connect"}
        </button>
        <button className="ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function RepoPicker({ api, c, onDone }: { api: Api; c: ConnectionInfo; onDone: () => void }) {
  const [repos, setRepos] = useState<RepoRef[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>(c.repos);
  const [q, setQ] = useState("");
  useEffect(() => {
    api.connectionRepos(c.id).then(setRepos, (e: Error) => (setError(e.message), setRepos([])));
  }, [api, c.id]);
  const shown = useMemo(() => {
    const byName = new Map<string, RepoRef>(c.repos.map((r) => [r, { fullName: r, private: false }]));
    for (const r of repos ?? []) byName.set(r.fullName, r);
    const all = [...byName.values()];
    return all.filter((r) => r.fullName.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  }, [repos, c.repos, q]);
  return (
    <div className="form sub-form">
      <h3>Repos to watch ({c.account})</h3>
      <input className="search-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter repos…" autoFocus />
      {error && <div className="chat-error">{error}</div>}
      {repos === null ? (
        <div className="empty">Loading repos…</div>
      ) : (
        <ul className="repo-list">
          {shown.map((r) => (
            <li key={r.fullName}>
              <label>
                <input type="checkbox" checked={chosen.includes(r.fullName)} onChange={() => setChosen((x) => (x.includes(r.fullName) ? x.filter((y) => y !== r.fullName) : [...x, r.fullName]))} />
                <span className="mono">{r.fullName}</span>
                {r.private && <small className="muted">private</small>}
              </label>
            </li>
          ))}
          {shown.length === 0 && <li className="muted small">No repos match.</li>}
        </ul>
      )}
      <div className="row">
        <button className="primary" onClick={async () => (await api.setConnectionRepos(c.id, chosen), onDone())}>
          Save ({chosen.length})
        </button>
        <button className="ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
