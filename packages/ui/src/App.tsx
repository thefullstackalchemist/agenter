import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Api, takeToken, type Project, type Session } from "./api";
import { SessionList } from "./SessionList";
import { SessionView } from "./SessionView";
import { SearchView } from "./SearchView";
import { ThemeSwitch } from "./ThemeSwitch";
import { ProjectsBar } from "./ProjectsBar";
import { AgentTabs } from "./AgentTabs";
import { NewChat } from "./NewChat";
import { UsageMeters } from "./UsageMeter";
import { HubLogo as Logo } from "./components/HubLogo";
import { AgentsProvider } from "./agents";
import { SettingsView } from "./SettingsView";
import { ActivityView } from "./ActivityView";
import { parseScoutRoute, type ScoutRoute } from "./scouts/routes";
import { ScoutsHome } from "./scouts/ScoutsHome";
import { ScoutSetup } from "./scouts/ScoutSetup";
import { ScoutView } from "./scouts/ScoutView";
import { usePendingVariants, VariantProgress } from "./VariantProgress";
import { AssistantView } from "./AssistantView";
import { AssistantRow } from "./AssistantRow";
import { ASSISTANT_ID } from "@agenters/shared";

type Route = { name: "list" } | { name: "assistant" } | { name: "session"; id: string } | { name: "variant"; id: string } | { name: "search"; q: string } | { name: "new"; cwd?: string } | { name: "settings" } | { name: "activity" } | ScoutRoute;

function parseRoute(): Route {
  const h = location.hash.replace(/^#/, "");
  const s = /^\/s\/(.+)$/.exec(h);
  // The assistant's approvals open "its session" from notifications and the island.
  if (h === "/agenters" || (s && decodeURIComponent(s[1]!) === ASSISTANT_ID)) return { name: "assistant" };
  if (s) return { name: "session", id: decodeURIComponent(s[1]!) };
  const v = /^\/v\/(.+)$/.exec(h);
  if (v) return { name: "variant", id: decodeURIComponent(v[1]!) };
  const q = /^\/search\/(.*)$/.exec(h);
  if (q) return { name: "search", q: decodeURIComponent(q[1]!) };
  const n = /^\/new(?:\/(.+))?$/.exec(h);
  if (n) return { name: "new", cwd: n[1] ? decodeURIComponent(n[1]) : undefined };
  if (h === "/settings") return { name: "settings" };
  if (h === "/activity") return { name: "activity" };
  const scout = parseScoutRoute(h);
  if (scout) return scout;
  return { name: "list" };
}

export const go = {
  session: (id: string) => (location.hash = `/s/${encodeURIComponent(id)}`),
  search: (q: string) => (location.hash = q ? `/search/${encodeURIComponent(q)}` : "/"),
  home: () => (location.hash = "/"),
};

const PROJECT_KEY = "agenters.projects";
/** The agent tab you picked (null: all agents). */
const AGENT_KEY = "agenters.agent";

function loadProjects(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(PROJECT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const LIST_MIN = 260;
const LIST_MAX = 720;
const clampList = (w: number) => Math.round(Math.min(LIST_MAX, Math.max(LIST_MIN, w)));
function loadListWidth(): number {
  try {
    const v = Number(localStorage.getItem("agenters.listWidth"));
    return v ? clampList(v) : 380;
  } catch {
    return 380;
  }
}

/** Drag handle between the chat list and the detail pane. Double-click resets; arrow keys nudge. */
function Resizer({ width, onChange }: { width: number; onChange: (w: number) => void }) {
  const save = (w: number) => {
    try {
      localStorage.setItem("agenters.listWidth", String(w));
    } catch {
      /* private mode */
    }
  };
  const set = (w: number) => {
    const c = clampList(w);
    onChange(c);
    save(c);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing");
    let last = start;
    const move = (ev: PointerEvent) => {
      last = clampList(start + ev.clientX - startX);
      onChange(last);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing");
      save(last);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  return (
    <div
      className="resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat list"
      aria-valuenow={width}
      aria-valuemin={LIST_MIN}
      aria-valuemax={LIST_MAX}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={() => set(380)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") set(width - 20);
        if (e.key === "ArrowRight") set(width + 20);
      }}
    />
  );
}

export function App() {
  const [token] = useState(takeToken);
  const api = useMemo(() => (token ? new Api(token) : null), [token]);
  const [route, setRoute] = useState<Route>(parseRoute);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjects, setSelectedProjects] = useState<string[]>(loadProjects);
  const [selectedAgent, setSelectedAgent] = useState<string | null>(() => {
    try {
      return localStorage.getItem(AGENT_KEY);
    } catch {
      return null;
    }
  });
  const [agentCounts, setAgentCounts] = useState<{ agent: string; sessions: number }[]>([]);
  const chooseAgent = (agent: string | null) => {
    setSelectedAgent(agent);
    try {
      if (agent) localStorage.setItem(AGENT_KEY, agent);
      else localStorage.removeItem(AGENT_KEY);
    } catch {
      /* ignore */
    }
  };
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [hooksMissing, setHooksMissing] = useState<string[]>([]);
  const [tick, setTick] = useState(0);
  const [remoteUnread, setUnread] = useState(0);
  const [beaconUnread, setBeaconUnread] = useState(0);
  const unread = remoteUnread + beaconUnread;
  const [listWidth, setListWidth] = useState(loadListWidth);
  const [query, setQuery] = useState(route.name === "search" ? route.q : "");
  const refreshTimer = useRef<number>();

  // ⌘K (Ctrl+K): talk to Agenters from anywhere in the app.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        location.hash = "/agenters";
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  useEffect(() => {
    const on = () => setRoute(parseRoute());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const loadAll = useCallback(() => {
    if (!api) return;
    const agent = selectedAgent ?? undefined;
    api.sessions({ projects: selectedProjects, agent }).then(
      (s) => (setSessions(s), setError(null)),
      (e: Error) => setError(e.message),
    );
    api.projectsByAgent(agent).then((r) => {
      setProjects(r.projects);
      setAgentCounts(r.agents);
      // The agent has no chats any more (deleted): back to all agents.
      if (agent && !r.agents.some((a) => a.agent === agent)) chooseAgent(null);
    }, () => {});
  }, [api, selectedProjects, selectedAgent]);
  useEffect(loadAll, [loadAll]);

  useEffect(() => {
    api?.agents().then((a) => setHooksMissing(a.filter((x) => x.hooksInstalled === false).map((x) => x.displayName)), () => {});
  }, [api]);

  useEffect(() => {
    api?.connections().then((r) => setUnread(r.unread), () => {});
    api?.beacons().then((r) => setBeaconUnread(r.unread), () => {});
  }, [api]);

  useEffect(() => {
    if (!api) return;
    const stop = api.stream((type, data) => {
      api.dispatch(type, data);
      if (type === "remote" || type === "remote.read") setUnread((data as { unread: number }).unread);
      if (type === "beacons" || type === "beacon") setBeaconUnread((data as { unread: number }).unread);
      if (type === "chat" && (data as { event?: { type?: string } }).event?.type === "delta") return; // too chatty to refresh lists
      if (!["event", "session", "sessions", "chat", "live"].includes(type)) return;
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        loadAll();
        setTick((t) => t + 1);
      }, 400);
    }, setConnected);
    return stop; // terminal sessions starting or stopping arrive as "live" events
  }, [api, loadAll]);

  const [, setNow] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setNow((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // Project pills ask to filter the list to their project.
  useEffect(() => {
    const on = (e: Event) => {
      const dir = (e as CustomEvent<string>).detail;
      if (dir) chooseProjectsRef.current([dir]);
    };
    window.addEventListener("agenters:project", on);
    return () => window.removeEventListener("agenters:project", on);
  }, []);
  const chooseProjectsRef = useRef<(n: string[]) => void>(() => {});
  const chooseProjects = (next: string[]) => {
    setSelectedProjects(next);
    try {
      localStorage.setItem(PROJECT_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  chooseProjectsRef.current = chooseProjects;


  if (!api) {
    return (
      <div className="gate">
        <div className="gate-theme">
          <ThemeSwitch />
        </div>
        <Logo />
        <h1>Open Agenters from your terminal</h1>
        <p>
          The UI needs your local access token. Run <code>agenters open</code>, or open the link printed by <code>agenters url</code>.
        </p>
      </div>
    );
  }

  const selectedId = route.name === "session" ? route.id : undefined;
  const pendingVariants = usePendingVariants(api);

  return (
    <AgentsProvider api={api}>
    <div className={`app ${route.name !== "list" ? "has-detail" : ""}`}>
      <header className="topbar">
        <a className="brand" href="#/" onClick={() => setQuery("")}>
          <Logo />
          <span>Agenters</span>
        </a>
        <form
          className="search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            go.search(query.trim());
          }}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M13 13l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats, commands, files…" aria-label="Search across sessions" />
        </form>
        <nav className="top-nav" aria-label="Sections">
          <a href="#/activity" className={route.name === "activity" ? "on" : ""}>
            Activity{unread > 0 && <span className="count">{unread > 99 ? "99+" : unread}</span>}
          </a>
          <a href="#/scouts" className={route.name.startsWith("scout") ? "on" : ""}>
            Scouts
          </a>
          <a href="#/settings" className={route.name === "settings" ? "on" : ""}>
            Settings
          </a>
        </nav>
        {api && <UsageMeters api={api} />}
        <span className={`conn ${connected ? "on" : ""}`} title={connected ? "Live: connected to the daemon" : "Not connected to the daemon"}>
          <i />
          {connected ? "Live" : "Offline"}
        </span>
        <ThemeSwitch />
      </header>
      <AgentTabs counts={agentCounts} selected={selectedAgent} onChange={chooseAgent} />
      <ProjectsBar projects={projects} selected={selectedProjects} onChange={chooseProjects} />

      {error && <div className="banner">Could not reach the daemon: {error}</div>}
      {hooksMissing.length > 0 && (
        <div className="banner warn">
          {hooksMissing.join(", ")} hooks aren't installed, so terminal sessions won't be recorded live. Run <code>agenters init</code> or use the menu-bar app's settings.
        </div>
      )}

      <main className="panes" style={{ "--list-w": `${listWidth}px` } as CSSProperties}>
        <section className="pane list-pane">
          <SessionList
            sessions={sessions}
            selectedId={selectedId}
            showProject={selectedProjects.length !== 1}
            preparing={pendingVariants.filter((v) => !selectedProjects.length || selectedProjects.includes(v.project))}
            selectedVariant={route.name === "variant" ? route.id : undefined}
            assistant={<AssistantRow api={api} selected={route.name === "assistant"} />}
          />
        </section>
        <Resizer width={listWidth} onChange={setListWidth} />
        <section className={`pane detail-pane ${route.name === "session" || route.name === "scout" || route.name === "assistant" ? "flush" : ""}`}>
          {route.name === "session" && <SessionView key={route.id} api={api} id={route.id} tick={tick} onChanged={loadAll} />}
          {route.name === "variant" && <VariantProgress key={route.id} api={api} id={route.id} />}
          {route.name === "assistant" && <AssistantView api={api} />}
          {route.name === "search" && <SearchView api={api} q={route.q} tick={tick} />}
          {route.name === "new" && <NewChat key={route.cwd ?? ""} api={api} projects={projects} project={route.cwd ?? selectedProjects[0] ?? null} />}
          {route.name === "settings" && <SettingsView api={api} />}
          {route.name === "activity" && <ActivityView api={api} />}
          {route.name === "scouts" && <ScoutsHome api={api} />}
          {route.name === "scout-new" && <ScoutSetup key={`new-${route.kit}`} api={api} projects={projects} kitId={route.kit} />}
          {route.name === "scout-edit" && <ScoutSetup key={`edit-${route.id}`} api={api} projects={projects} scoutId={route.id} />}
          {route.name === "scout" && <ScoutView key={route.id} api={api} id={route.id} conversation={route.conversation} />}
          {route.name === "list" && (
            <div className="empty-detail">
              <div>
                <p>Pick a chat, or start a new one.</p>
                <button className="primary" onClick={() => (location.hash = "/new")}>
                  + New chat
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
    </AgentsProvider>
  );
}
