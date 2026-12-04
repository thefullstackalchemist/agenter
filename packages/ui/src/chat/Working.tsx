import { useEffect, useState, type CSSProperties } from "react";
import type { AgentBrand } from "@agenters/shared";
import { AgentGlyph } from "../components/AgentGlyph";

// Playful status words while the agent works (ours, in the spirit of Claude Code's spinner).
const VERBS = [
  "Channeling", "Caramelizing", "Percolating", "Noodling", "Simmering", "Conjuring", "Pondering", "Brewing",
  "Untangling", "Marinating", "Whittling", "Mulling", "Tinkering", "Spelunking", "Kneading", "Distilling",
  "Herding bits", "Wrangling", "Composing", "Finagling", "Sautéing", "Moseying", "Ruminating", "Crystallizing",
];

export function Working({ brand, waiting }: { brand: AgentBrand; waiting: boolean }) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(Date.now());
  const [verb, setVerb] = useState(() => Math.floor(Math.random() * VERBS.length));
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    const v = window.setInterval(() => setVerb((n) => (n + 1 + Math.floor(Math.random() * (VERBS.length - 1))) % VERBS.length), 4000);
    return () => (window.clearInterval(t), window.clearInterval(v));
  }, []);
  const secs = Math.floor((now - start) / 1000);
  const elapsed = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return (
    <div className={`chat-working ${waiting ? "paused" : ""}`} role="status" style={{ "--agent-color": brand.color } as CSSProperties}>
      <AgentGlyph brand={brand} size={18} active motion={waiting ? "breathe" : "spin"} />
      <span className="verb">{waiting ? "Waiting for you" : `${VERBS[verb]}…`}</span>
      <span className="elapsed">{elapsed}</span>
    </div>
  );
}
