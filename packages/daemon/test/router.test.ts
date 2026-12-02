import { describe, expect, it } from "vitest";
import { Router } from "../src/router.js";

describe("Router", () => {
  const h = (name: string) => () => name;
  const r = new Router().get("/api/sessions", h("list")).get("/api/sessions/:id", h("one")).get("/api/sessions/:id/events", h("events")).post("/api/sessions/:id", h("post"));

  it("matches by method and segment count, and decodes params", () => {
    expect(r.match("GET", "/api/sessions")?.handler({} as never)).toBe("list");
    const one = r.match("GET", "/api/sessions/claude-code%3Aabc");
    expect(one?.handler({} as never)).toBe("one");
    expect(one?.params).toEqual({ id: "claude-code:abc" });
    expect(r.match("GET", "/api/sessions/x/events")?.handler({} as never)).toBe("events");
    expect(r.match("POST", "/api/sessions/x")?.handler({} as never)).toBe("post");
  });
  it("returns undefined for unknown paths and methods", () => {
    expect(r.match("GET", "/api/sessions/x/nope")).toBeUndefined();
    expect(r.match("DELETE", "/api/sessions/x")).toBeUndefined();
  });
});
