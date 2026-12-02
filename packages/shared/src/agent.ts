/** How an agent looks in Agenters: name, colour and mark. Provided by each adapter, sent by GET /api/agents. */
export interface AgentBrand {
  id: string;
  displayName: string;
  /** Accent colour for the agent's mark while it is active (CSS colour). */
  color: string;
  /** Monochrome mark as a data: URL (PNG or SVG), drawn as a CSS mask so it takes any colour. */
  icon?: string;
}

/** Fallback for an agent id we have no brand for (e.g. a plugin that didn't set one). */
export function fallbackBrand(id: string, displayName = id): AgentBrand {
  return { id, displayName, color: "#8ba2ff" };
}
