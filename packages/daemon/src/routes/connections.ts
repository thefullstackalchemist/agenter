import { GIT_HOSTS, type GitHostKind } from "@agenters/core";
import type { DaemonContext } from "../context.js";
import { HttpError, jsonBody } from "../http.js";
import type { Router } from "../router.js";

const isKind = (v: unknown): v is GitHostKind => typeof v === "string" && v in GIT_HOSTS;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : undefined);

/** Code host connections (read-only) and their activity feed. */
export function connectionRoutes(r: Router, ctx: DaemonContext) {
  const { connections } = ctx;

  r.get("/api/connections", () => ({ connections: connections.list(), hosts: Object.values(GIT_HOSTS), unread: connections.unreadCount() }));

  r.post("/api/connections", async ({ req }) => {
    const b = await jsonBody<{ kind?: unknown; token?: unknown; email?: unknown; baseUrl?: unknown }>(req);
    if (!isKind(b.kind)) throw new HttpError(400, "unknown host");
    const token = str(b.token);
    if (!token) throw new HttpError(400, "paste a token");
    const email = str(b.email);
    if (GIT_HOSTS[b.kind].needsEmail && !email) throw new HttpError(400, "Bitbucket Cloud needs your Atlassian account email");
    try {
      return { connection: await connections.add(b.kind, { token, email, baseUrl: str(b.baseUrl) }) };
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  });

  r.get("/api/connections/:id/repos", async ({ params }) => {
    if (!connections.get(params.id!)) throw new HttpError(404, "no such connection");
    try {
      return { repos: await connections.host(params.id!).listRepos() };
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  });

  r.patch("/api/connections/:id", async ({ req, params }) => {
    const b = await jsonBody<{ repos?: unknown }>(req);
    if (!Array.isArray(b.repos)) throw new HttpError(400, "repos must be a list");
    const c = connections.setRepos(params.id!, b.repos.filter((x): x is string => typeof x === "string"));
    if (!c) throw new HttpError(404, "no such connection");
    return { connection: c };
  });

  r.delete("/api/connections/:id", ({ params }) => ({ ok: connections.remove(params.id!) }));
  r.post("/api/connections/:id/poll", async ({ params }) => connections.poll(params.id!));

  r.get("/api/remote-events", ({ url }) => {
    const q = url.searchParams;
    return {
      events: connections.events({ repo: q.get("repo") ?? undefined, type: q.get("type") ?? undefined, unread: q.get("unread") === "1", limit: Number(q.get("limit")) || undefined }),
      unread: connections.unreadCount(),
    };
  });
  r.post("/api/remote-events/read", async ({ req }) => {
    const b = await jsonBody<{ ids?: unknown; all?: unknown }>(req);
    const ids = b.all === true ? "all" : Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];
    return { marked: connections.markRead(ids), unread: connections.unreadCount() };
  });
}
