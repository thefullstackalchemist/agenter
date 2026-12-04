import fs from "node:fs";
import path from "node:path";
import type { ChatAttachment } from "@agenters/core";
import type { DaemonContext } from "../context.js";
import { HttpError, jsonBody } from "../http.js";
import type { Router } from "../router.js";

// Chat messages can carry images (up to MAX_IMAGES of IMAGE_MAX_BYTES each, base64 adds ~1/3).
const MAX_CHAT_BODY = 40 * 1024 * 1024;
const MAX_IMAGES = 8;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function parseAttachments(v: unknown): ChatAttachment[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new HttpError(400, "images must be an array");
  if (v.length > MAX_IMAGES) throw new HttpError(400, `at most ${MAX_IMAGES} images per message`);
  return v.map((x) => {
    const a = x as { mediaType?: unknown; data?: unknown };
    if (typeof a.mediaType !== "string" || !IMAGE_TYPES.has(a.mediaType)) throw new HttpError(400, "images must be PNG, JPEG, GIF or WebP");
    if (typeof a.data !== "string" || !/^[A-Za-z0-9+/]+=*$/.test(a.data)) throw new HttpError(400, "image data must be base64");
    if (Math.floor((a.data.length * 3) / 4) > IMAGE_MAX_BYTES) throw new HttpError(413, "each image must be 5 MB or smaller");
    return { mediaType: a.mediaType as ChatAttachment["mediaType"], data: a.data };
  });
}

export function chatRoutes(r: Router, ctx: DaemonContext) {
  const { store, chats } = ctx;
  const defaultAgent = () => [...ctx.adapters.values()].find((a) => a.chat)?.id;

  r.post("/api/chat", async ({ req }) => {
    const body = await jsonBody<{ sessionId?: string; agent?: string; cwd?: string; text?: string; images?: unknown }>(req, MAX_CHAT_BODY);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const attachments = parseAttachments(body.images);
    if (!text && !attachments.length) throw new HttpError(400, "text or images required");
    if (body.sessionId) {
      const s = store.getSession(body.sessionId);
      if (!s) throw new HttpError(404, "no such session");
      if (s.kind !== "session") throw new HttpError(400, "open the parent session to chat");
      if (!chats.find(s.id)) {
        const live = ctx.live.forSession(s);
        if (live) throw new HttpError(409, "This chat is open in a terminal.", { live: { pid: live.pid } });
      }
      if (!s.cwd) throw new HttpError(400, "session has no working directory");
      let cwd = s.cwd;
      let message = text;
      // A chat from a variant whose copy was converged or discarded: reopen the variant (a new copy on its
      // branch) and continue there, with the same conversation.
      const variant = ctx.variants.forPath(s.cwd);
      if (variant && !chats.find(s.id) && !fs.existsSync(s.cwd)) {
        const v = await ctx.variants.reopen(variant.id);
        cwd = v.path;
        message = `[Agenters: this conversation continues in a fresh copy of the project at ${v.path}, on branch ${v.branch}. Paths earlier in this conversation pointed to a copy that no longer exists; use this folder now.]\n\n${text}`;
      }
      const runKey = chats.send({ agent: s.agent, text: message, attachments, cwd, rowId: s.id, resumeExternalId: s.external_id });
      ctx.drivenSessions.add(s.id);
      return { runKey, sessionId: s.id };
    }
    const cwd = typeof body.cwd === "string" ? body.cwd : "";
    if (!cwd || !path.isAbsolute(cwd) || !fs.existsSync(cwd)) throw new HttpError(400, "cwd must be an existing absolute folder");
    const agent = body.agent ?? defaultAgent();
    if (!agent) throw new HttpError(400, "no installed agent supports chat");
    return { runKey: chats.send({ agent, text, attachments, cwd }) };
  });
  r.post("/api/chat/:id/interrupt", ({ params }) => ({ ok: chats.interrupt(params.id!) }));
  r.post("/api/chat/:id/close", ({ params }) => ({ ok: chats.close(params.id!) }));
}
