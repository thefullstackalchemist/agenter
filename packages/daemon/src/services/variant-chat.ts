/** A variant with its first chat: made in the background, the chat starts by itself once the copy is ready. Shared by the variants API and the Agenters assistant. */
import type { ChatAttachment, VariantInfo } from "@agenters/core";
import type { DaemonContext } from "../context.js";
import { HttpError } from "../http.js";
import { defaultChatAgent, validMode } from "./chat-send.js";

export interface FirstChat {
  agent: string;
  text: string;
  attachments: ChatAttachment[];
  mode?: string;
}

type Ctx = Pick<DaemonContext, "adapters" | "chats" | "variants" | "log">;

/** Check the first message and the agent before any copying starts. */
export function firstChat(ctx: Pick<DaemonContext, "adapters">, c: { agent?: unknown; text?: unknown; mode?: unknown }, attachments: ChatAttachment[] = []): FirstChat {
  const text = typeof c.text === "string" ? c.text.trim() : "";
  if (!text && !attachments.length) throw new HttpError(400, "The chat needs a message.");
  const agent = typeof c.agent === "string" ? c.agent : defaultChatAgent(ctx);
  const avail = agent ? ctx.adapters.get(agent)?.chat?.available() : undefined;
  if (!agent || !avail) throw new HttpError(400, "No installed agent can chat.");
  if (!avail.ok) throw new HttpError(400, avail.reason);
  return { agent, text, attachments, mode: validMode(ctx, agent, c.mode) };
}

/** Start making a variant whose first chat starts when the copy is ready. Returns the variant (preparing) at once. */
export async function beginVariantChat(ctx: Ctx, b: { project?: unknown; branch?: unknown; from?: unknown; withIgnored?: unknown }, chat: FirstChat | undefined): Promise<VariantInfo> {
  const { variant, ready } = await ctx.variants.begin({ ...b, pendingChat: !!chat });
  ready.then(
    (v) => chat && startChat(ctx, v, chat),
    (e: Error) => ctx.log(`variant ${variant.id}: ${e.message}`),
  );
  return variant;
}

function startChat(ctx: Ctx, v: VariantInfo, c: FirstChat) {
  const done = (fields: Partial<VariantInfo>) => ctx.variants.patch(v.id, { step: undefined, pendingChat: undefined, ...fields });
  try {
    ctx.chats.send({
      ...c,
      cwd: v.path,
      onSession: (sessionId) =>
        done(sessionId ? { sessionId } : { step: "starting", error: `${ctx.adapters.get(c.agent)?.displayName ?? c.agent} exited before the chat started. Check that it works in a terminal.` }),
    });
  } catch (e) {
    done({ step: "starting", error: (e as Error).message });
  }
}
