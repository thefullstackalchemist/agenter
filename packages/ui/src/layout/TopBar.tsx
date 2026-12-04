import { useEffect, useState } from "react";
import type { Api } from "../api";
import { go, type Route } from "../routes";
import { HubLogo } from "../components/HubLogo";
import { ThemeSwitch } from "../ThemeSwitch";
import { UsageMeters } from "../UsageMeter";

/** The bar across the top: brand, search, sections, usage meters, connection and theme. */
export function TopBar({ api, route, connected }: { api: Api; route: Route; connected: boolean }) {
  const [query, setQuery] = useState(route.name === "search" ? route.q : "");
  const unread = useUnread(api);
  return (
    <header className="topbar">
      <a className="brand" href="#/" onClick={() => setQuery("")}>
        <HubLogo />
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
      <UsageMeters api={api} />
      <span className={`conn ${connected ? "on" : ""}`} title={connected ? "Live: connected to the daemon" : "Not connected to the daemon"}>
        <i />
        {connected ? "Live" : "Offline"}
      </span>
      <ThemeSwitch />
    </header>
  );
}

/** Unread activity: news from connected repos plus beacons. */
function useUnread(api: Api): number {
  const [remote, setRemote] = useState(0);
  const [beacons, setBeacons] = useState(0);
  useEffect(() => {
    api.connections().then((r) => setRemote(r.unread), () => {});
    api.beacons().then((r) => setBeacons(r.unread), () => {});
    return api.subscribe((type, data) => {
      if (type === "remote" || type === "remote.read") setRemote((data as { unread: number }).unread);
      if (type === "beacons" || type === "beacon") setBeacons((data as { unread: number }).unread);
    });
  }, [api]);
  return remote + beacons;
}
