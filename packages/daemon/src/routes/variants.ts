import path from "node:path";
import { agentersPaths, saveConfig } from "@agenters/core";
import type { DaemonContext } from "../context.js";
import { HttpError, jsonBody } from "../http.js";
import type { Router } from "../router.js";
import { beginVariantChat, firstChat } from "../services/variant-chat.js";
import { MAX_CHAT_BODY, parseAttachments } from "./chat.js";

export function variantRoutes(r: Router, ctx: DaemonContext) {
  const { variants } = ctx;
  const root = () => ctx.config.variantsRoot ?? path.join(agentersPaths().home, "variants");

  r.get("/api/variants", async ({ url }) => {
    const list = variants.list(url.searchParams.get("project") ?? undefined);
    // Live state (uncommitted files, commits) only for the active ones; the rest are history.
    return { variants: await Promise.all(list.map((v) => (v.status === "active" ? variants.withState(v) : v))), root: root() };
  });
  /** Branches a variant can start from. */
  r.get("/api/variants/branches", async ({ url }) => variants.branches(url.searchParams.get("project") ?? ""));
  r.get("/api/variants/:id", async ({ params }) => {
    const v = variants.get(params.id!);
    if (!v) throw new HttpError(404, "no such variant");
    return variants.withState(v);
  });
  /**
   * Make a variant. Returns at once, while the copy is made in the background (it shows as preparing). With
   * `chat`, its first chat starts by itself in the copy once it's ready, even if nobody is watching.
   */
  r.post("/api/variants", async ({ req }) => {
    const b = await jsonBody<{ project?: unknown; branch?: unknown; from?: unknown; withIgnored?: unknown; chat?: { agent?: unknown; text?: unknown; images?: unknown; mode?: unknown } }>(req, MAX_CHAT_BODY);
    const chat = b.chat && firstChat(ctx, b.chat, parseAttachments(b.chat.images));
    return beginVariantChat(ctx, { project: b.project, branch: b.branch, from: b.from, withIgnored: b.withIgnored }, chat);
  });
  r.post("/api/variants/:id/converge", async ({ params, req }) => {
    const b = await jsonBody<{ push?: unknown }>(req);
    ensureIdle(params.id!);
    return variants.converge(params.id!, { push: b.push === true });
  });
  r.post("/api/variants/:id/discard", async ({ params, req }) => {
    const b = await jsonBody<{ force?: unknown }>(req);
    ensureIdle(params.id!);
    return variants.discard(params.id!, b.force === true);
  });

  /** Where variants are made. */
  r.put("/api/settings/variants", async ({ req }) => {
    const b = await jsonBody<{ root?: unknown }>(req);
    const p = typeof b.root === "string" ? b.root.trim() : "";
    if (p && !path.isAbsolute(p)) throw new HttpError(400, "Use an absolute folder path.");
    ctx.config.variantsRoot = p || undefined;
    if (ctx.configFile) saveConfig(ctx.config, ctx.configFile);
    return { root: root() };
  });

  /**
   * A variant's chats must not be mid-turn when its folder is removed. Idle ones are closed, so their next
   * message reopens the variant instead of reaching a process whose folder is gone.
   */
  function ensureIdle(id: string) {
    const v = variants.get(id);
    if (!v) return;
    const inVariant = ctx.store.listSessions({ projectDir: v.project }).filter((s) => variants.forPath(s.cwd ?? undefined)?.id === v.id && ctx.chats.status(s.id).active);
    if (inVariant.some((s) => ctx.chats.status(s.id).busy)) throw new HttpError(409, "A chat in this variant is still working. Wait for it to finish or stop it first.");
    for (const s of inVariant) ctx.chats.release(s.id);
  }
}
