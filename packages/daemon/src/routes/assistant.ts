import type { DaemonContext } from "../context.js";
import { HttpError, jsonBody } from "../http.js";
import type { Router } from "../router.js";

/** The Agenters assistant: its conversation, a message (answered in the background), stop, clear. */
export function assistantRoutes(r: Router, ctx: DaemonContext) {
  r.get("/api/assistant", () => ctx.assistant.state());
  r.post("/api/assistant", async ({ req }) => {
    const b = await jsonBody<{ text?: unknown }>(req);
    if (typeof b.text !== "string") throw new HttpError(400, "text required");
    ctx.assistant.send(b.text);
    return { ok: true };
  });
  r.post("/api/assistant/stop", () => (ctx.assistant.stop(), { ok: true }));
  r.delete("/api/assistant", () => (ctx.assistant.clear(), { ok: true }));
}
