import { useAgents } from "./agents";
import { AgentGlyph } from "./components/AgentGlyph";

/**
 * Chats grouped by agent: All agents, then one tab per agent that has chats (logo, name, count).
 * Hidden while only one agent has chats, since there's nothing to choose between.
 */
export function AgentTabs({ counts, selected, onChange }: { counts: { agent: string; sessions: number }[]; selected: string | null; onChange: (agent: string | null) => void }) {
  const agents = useAgents();
  if (counts.length < 2 && !selected) return null;
  const total = counts.reduce((n, c) => n + c.sessions, 0);
  return (
    <nav className="agent-tabs" aria-label="Agents">
      <button className={`agent-tab ${!selected ? "active" : ""}`} aria-pressed={!selected} onClick={() => onChange(null)}>
        All agents <span className="count">{total}</span>
      </button>
      {counts.map((c) => (
        <button key={c.agent} className={`agent-tab ${selected === c.agent ? "active" : ""}`} aria-pressed={selected === c.agent} onClick={() => onChange(c.agent)}>
          <AgentGlyph brand={agents.brand(c.agent)} size={15} active />
          {agents.get(c.agent)?.displayName ?? c.agent} <span className="count">{c.sessions}</span>
        </button>
      ))}
    </nav>
  );
}
