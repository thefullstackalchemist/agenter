import { useAgents } from "../agents";
import { AgentGlyph } from "../components/AgentGlyph";
import { HubLogo } from "../components/HubLogo";
import allAgentsIcon from "../assets/all-agents.png";

/** The tab for Agenters' own things (its chat, scouts, activity) rather than an agent's chats. */
export const HUB_TAB = "agenters";

/** Placeholder: where an agent without an adapter yet would sit (for reference only; not clickable). */
const COMING = [{ id: "codex", displayName: "Codex", logo: "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22g%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23b0a6ff%22/%3E%3Cstop%20offset%3D%22.5%22%20stop-color%3D%22%237c9cff%22/%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%233a46ff%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Cg%20fill%3D%22url%28%23g%29%22%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%2219%22/%3E%3Ccircle%20cx%3D%2249.0%22%20cy%3D%2232.0%22%20r%3D%2211%22/%3E%3Ccircle%20cx%3D%2244.0%22%20cy%3D%2244.0%22%20r%3D%2211%22/%3E%3Ccircle%20cx%3D%2232.0%22%20cy%3D%2249.0%22%20r%3D%2211%22/%3E%3Ccircle%20cx%3D%2220.0%22%20cy%3D%2244.0%22%20r%3D%2211%22/%3E%3Ccircle%20cx%3D%2215.0%22%20cy%3D%2232.0%22%20r%3D%2211%22/%3E%3Ccircle%20cx%3D%2220.0%22%20cy%3D%2220.0%22%20r%3D%2211%22/%3E%3Ccircle%20cx%3D%2232.0%22%20cy%3D%2215.0%22%20r%3D%2211%22/%3E%3Ccircle%20cx%3D%2244.0%22%20cy%3D%2220.0%22%20r%3D%2211%22/%3E%3C/g%3E%3Cpath%20d%3D%22M23%2024l6%208-6%208M34%2040h10%22%20stroke%3D%22%23fff%22%20stroke-width%3D%224.5%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20fill%3D%22none%22/%3E%3C/svg%3E" }];

/**
 * Logo tabs over the list: All (every agent's chats), each agent that's installed or has chats, then
 * Agenters (its chat, scouts and activity).
 */
export function AgentTabs({ withChats, selected, onChange }: { withChats: string[]; selected: string | null; onChange: (agent: string | null) => void }) {
  const agents = useAgents();
  const shown = agents.list.filter((a) => a.hooksInstalled !== null || withChats.includes(a.id));
  return (
    <nav className="agent-tabs" role="tablist" aria-label="Agents">
      <button role="tab" className={`agent-tab ${!selected ? "active" : ""}`} aria-selected={!selected} title="All agents" onClick={() => onChange(null)}>
        <img src={allAgentsIcon} width={20} height={20} alt="" />
      </button>
      {shown.map((a) => (
        <button key={a.id} role="tab" className={`agent-tab ${selected === a.id ? "active" : ""}`} aria-selected={selected === a.id} title={a.displayName} onClick={() => onChange(a.id)}>
          <AgentGlyph brand={a.brand} size={20} active />
        </button>
      ))}
      {COMING.filter((c) => !agents.get(c.id)).map((c) => (
        <button key={c.id} role="tab" className="agent-tab soon" disabled aria-disabled="true" title={`${c.displayName}: coming soon`}>
          <img src={c.logo} width={22} height={22} alt="" />
        </button>
      ))}
      <button role="tab" className={`agent-tab ${selected === HUB_TAB ? "active" : ""}`} aria-selected={selected === HUB_TAB} title="Agenters: its chat, scouts and activity" onClick={() => onChange(HUB_TAB)}>
        <HubLogo className="agent-tab-hub" />
      </button>
    </nav>
  );
}
