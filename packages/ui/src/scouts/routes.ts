/** Hash routes for the scouts screens. */
export const goScout = {
  home: () => (location.hash = "/scouts"),
  view: (id: string, conversation?: string) => (location.hash = `/scouts/${encodeURIComponent(id)}${conversation ? `/c/${encodeURIComponent(conversation)}` : ""}`),
  create: (kit: string) => (location.hash = `/scouts/new/${encodeURIComponent(kit)}`),
  edit: (id: string) => (location.hash = `/scouts/${encodeURIComponent(id)}/edit`),
};

export type ScoutRoute = { name: "scouts" } | { name: "scout-new"; kit: string } | { name: "scout-edit"; id: string } | { name: "scout"; id: string; conversation?: string };

export function parseScoutRoute(h: string): ScoutRoute | null {
  if (h === "/scouts") return { name: "scouts" };
  let m = /^\/scouts\/new\/([^/]+)$/.exec(h);
  if (m) return { name: "scout-new", kit: decodeURIComponent(m[1]!) };
  m = /^\/scouts\/([^/]+)\/edit$/.exec(h);
  if (m) return { name: "scout-edit", id: decodeURIComponent(m[1]!) };
  m = /^\/scouts\/([^/]+)(?:\/c\/([^/]+))?$/.exec(h);
  if (m) return { name: "scout", id: decodeURIComponent(m[1]!), conversation: m[2] ? decodeURIComponent(m[2]) : undefined };
  return null;
}
