/** Bridges the desktop app's preload scripts expose to the island and menu-bar panel pages. */
import type { DesktopState, IslandBridge, PanelBridge } from "@agenters/shared";

declare global {
  interface Window {
    island?: IslandBridge;
    panel?: PanelBridge;
  }
}

export const EMPTY_STATE: DesktopState = { daemonUp: false, agents: [], sessions: [], approvals: [], usage: { limits: [] } };
