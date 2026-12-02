/**
 * A tiny method + path router. Patterns use ":name" segments ("/api/sessions/:id/events"). A handler
 * returns the JSON body to send with 200, or undefined when it wrote the response itself (SSE, hooks).
 */
import type http from "node:http";

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  params: Record<string, string>;
}
export type Handler = (ctx: RouteContext) => unknown | Promise<unknown>;
type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

interface Route {
  method: Method;
  parts: string[];
  handler: Handler;
}

export class Router {
  private routes: Route[] = [];

  on(method: Method, pattern: string, handler: Handler): this {
    this.routes.push({ method, parts: split(pattern), handler });
    return this;
  }
  get = (p: string, h: Handler) => this.on("GET", p, h);
  post = (p: string, h: Handler) => this.on("POST", p, h);
  patch = (p: string, h: Handler) => this.on("PATCH", p, h);
  put = (p: string, h: Handler) => this.on("PUT", p, h);
  delete = (p: string, h: Handler) => this.on("DELETE", p, h);

  match(method: string, pathname: string): { handler: Handler; params: Record<string, string> } | undefined {
    const parts = split(pathname).map(decodeURIComponent);
    for (const r of this.routes) {
      if (r.method !== method || r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      if (r.parts.every((p, i) => (p.startsWith(":") ? ((params[p.slice(1)] = parts[i]!), true) : p === parts[i]))) return { handler: r.handler, params };
    }
    return undefined;
  }
}

const split = (p: string) => p.split("/").filter(Boolean);
