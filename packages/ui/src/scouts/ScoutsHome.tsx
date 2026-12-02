import { useEffect, useState } from "react";
import type { Api, ScoutInfo, ScoutKitInfo } from "../api";
import { shortPath } from "../format";
import { ScoutMark } from "./ScoutMark";
import { goScout } from "./routes";

/** Your scouts, and the kits to make new ones from. */
export function ScoutsHome({ api }: { api: Api }) {
  const [scouts, setScouts] = useState<ScoutInfo[] | null>(null);
  const [kits, setKits] = useState<ScoutKitInfo[]>([]);
  const [noAgent, setNoAgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.scouts().then(setScouts, (e: Error) => setError(e.message));
    api.scoutKits().then((k) => (setKits(k.kits), setNoAgent(!k.agent)), () => {});
  }, [api]);
  const kitOf = (id: string) => kits.find((k) => k.id === id);

  return (
    <article className="detail scouts">
      <h1>Scouts</h1>
      <p className="note">
        Read-only specialists for one project. A scout can read the project's files and its service (a database, logs, metrics), never change anything, and starts every conversation fresh, with no memory of earlier ones.
      </p>
      {error && <div className="chat-error">{error}</div>}
      {noAgent && <div className="banner warn">No installed agent can run read-only scouts yet. Install Claude Code to use scouts.</div>}

      {scouts && scouts.length > 0 && (
        <ul className="scout-list">
          {scouts.map((s) => (
            <li key={s.id}>
              <button onClick={() => goScout.view(s.id)}>
                <ScoutMark kit={kitOf(s.kit)} />
                <span className="scout-text">
                  <strong>{s.name}</strong>
                  <small>
                    {kitOf(s.kit)?.name ?? s.kit} · {shortPath(s.project)}
                  </small>
                </span>
                <span className="muted">Ask →</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <h2>New scout</h2>
      <div className="kit-grid">
        {kits.map((k) => (
          <button key={k.id} className="kit-card" onClick={() => goScout.create(k.id)}>
            <ScoutMark kit={k} size={32} />
            <strong>{k.name}</strong>
            <small>{k.description}</small>
          </button>
        ))}
      </div>
    </article>
  );
}
