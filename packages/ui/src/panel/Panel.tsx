import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ACTIVITY_LABEL, fallbackBrand, timeAgo, type DesktopState } from "@agenters/shared";
import { AgentGlyph } from "../components/AgentGlyph";
import { HubLogo } from "../components/HubLogo";
import { UsageRow } from "../components/UsageBars";
import { EMPTY_STATE } from "../desktop-bridge";

const MAX_ROWS = 8;

/**
 * Menu-bar panel (opens from the tray icon): plan limits, the agents running right now, Open / Settings /
 * Quit. State comes from the desktop main process; this page has no network access.
 */
export function Panel() {
  const bridge = window.panel!;
  const [state, setState] = useState<DesktopState>(EMPTY_STATE);
  const [refreshing, setRefreshing] = useState(false);
  const root = useRef<HTMLElement>(null);

  useEffect(() => bridge.onState((s) => (setState(s), setRefreshing(false))), [bridge]);
  // The window sizes itself to the content.
  useLayoutEffect(() => {
    if (root.current) bridge.setHeight(root.current.getBoundingClientRect().height);
  });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && window.close();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const brand = (id: string) => state.agents.find((a) => a.id === id) ?? fallbackBrand(id);
  const active = state.sessions.filter((s) => s.activity === "working" || s.activity === "waiting").length;
  const { limits, at, error } = state.usage;

  return (
    <main className="panel" ref={root}>
      <header className="head">
        <HubLogo className="hub" />
        <div className="title">
          <strong>Agenters</strong>
          <span className={`daemon ${state.daemonUp ? "" : "down"}`}>{state.daemonUp ? "Running locally" : "Local service not running"}</span>
        </div>
        <button className="icon-btn" title="New chat" aria-label="New chat" onClick={() => bridge.newChat()}>
          <Icon d="M8 3v10M3 8h10" />
        </button>
      </header>

      <section>
        <div className="section-head">
          <h2>Limits</h2>
          <button
            className={`icon-btn small ${refreshing ? "spinning" : ""}`}
            title="Refresh limits"
            aria-label="Refresh limits"
            onClick={() => !refreshing && (setRefreshing(true), bridge.refreshUsage())}
          >
            <Icon d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3" />
          </button>
        </div>
        <div className="card limits" style={{ "--agent-color": state.agents[0]?.color } as CSSProperties}>
          {limits.length ? limits.map((l) => <UsageRow key={l.label} limit={l} short />) : <div className="empty">{state.daemonUp ? "Limits appear after the first check." : "—"}</div>}
          {error ? <div className="usage-error">Couldn't refresh: {error}</div> : at && limits.length ? <div className="usage-resets">Updated {timeAgo(at)}</div> : null}
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>Running now</h2>
          {state.sessions.length > 0 && (
            <span className="count">
              {active} active · {state.sessions.length - active} in terminal
            </span>
          )}
        </div>
        {state.approvals.length > 0 && (
          <button className="banner" onClick={() => bridge.open(state.approvals[0]!.sessionId)}>
            <span className="dot" />
            <span>
              {state.approvals.length} permission request{state.approvals.length > 1 ? "s" : ""} waiting
            </span>
            <span className="go">Review</span>
          </button>
        )}
        <div className="card list">
          {!state.sessions.length && <div className="empty">No agents running.</div>}
          {state.sessions.slice(0, MAX_ROWS).map((s) => {
            const b = brand(s.agent);
            const on = s.activity === "working" || s.activity === "waiting";
            return (
              <button key={s.id} className="row" title={`${s.name}\n${b.displayName} · ${s.project}`} onClick={() => bridge.open(s.id)}>
                <AgentGlyph brand={b} size={18} active={on} motion={s.activity === "working" ? "spin" : s.activity === "waiting" ? "breathe" : undefined} />
                <span className="row-text">
                  <span className="row-name">{s.name}</span>
                  <span className="row-sub">
                    {b.displayName}
                    {s.project ? ` · ${s.project}` : ""}
                  </span>
                </span>
                <span className={`state ${s.activity}`}>{ACTIVITY_LABEL[s.activity]}</span>
              </button>
            );
          })}
          {state.sessions.length > MAX_ROWS && <div className="more">+{state.sessions.length - MAX_ROWS} more in Agenters</div>}
        </div>
      </section>

      <footer className="foot">
        <button className="btn" onClick={() => bridge.open()}>
          <Icon d="M2 6h12M4 3h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
          Open
        </button>
        <button className="btn square" title="Settings" aria-label="Settings" onClick={() => bridge.settings()}>
          <Icon d="M8 5.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4zM8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" />
        </button>
        <button className="btn" onClick={() => bridge.quit()}>
          <Icon d="M8 2v6M4.6 4.2a5 5 0 1 0 6.8 0" />
          Quit
        </button>
      </footer>
    </main>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
