import { fallbackBrand, type AgentAdapter } from "@agenters/core";
import type { DaemonContext } from "../context.js";
import type { Router } from "../router.js";

/** Public description of an adapter: brand, capabilities and slash commands. */
export function describeAgent(a: AgentAdapter, ctx: DaemonContext) {
  const reported = ctx.chats.commandsFor(a.id);
  return {
    id: a.id,
    displayName: a.displayName,
    brand: { ...fallbackBrand(a.id, a.displayName), ...a.brand },
    capabilities: { hooks: !!a.hooks, access: !!a.access, history: !!a.history, live: !!a.live, chat: !!a.chat, context: !!a.context, usage: !!a.usage },
    hooksInstalled: a.hooks && (a.hooks.present?.() ?? true) ? a.hooks.isInstalled() : null,
    chat: a.chat?.available() ?? null,
    commands: reported ?? null,
    commandCatalog: a.chat?.commands ?? null,
    modes: a.chat?.modes ?? [],
  };
}

export function agentRoutes(r: Router, ctx: DaemonContext) {
  r.get("/api/agents", () => ({ agents: [...ctx.adapters.values()].map((a) => describeAgent(a, ctx)) }));
  r.get("/api/usage", async ({ url }) => ({ usage: (url.searchParams.get("refresh") === "1" ? await ctx.usage.refresh(true) : await ctx.usage.get()) ?? null }));
}
