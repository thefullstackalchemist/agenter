/**
 * What the Agenters assistant can do. Reading (chats, projects, scouts) runs right away; acting (starting or
 * messaging a chat) is described first and only runs once you approve it, through the usual approvals.
 * Arguments come from a model, so each tool checks them and answers mistakes with a hint the model can use.
 */
import path from "node:path";
import { isSafeBranch } from "../githost/git.js";
import type { DaemonContext } from "../context.js";
import { defaultChatAgent, sendToSession } from "../services/chat-send.js";
import { beginVariantChat, firstChat } from "../services/variant-chat.js";
import type { ToolSpec } from "./llm.js";

export type ToolCtx = Pick<DaemonContext, "store" | "decorate" | "chats" | "variants" | "adapters" | "live" | "drivenSessions" | "scouts" | "scoutStore" | "log">;
type Args = Record<string, unknown>;

/** A mistake in the arguments: told to the model so it can correct itself. */
export class ToolError extends Error {}

export interface Tool {
  spec: ToolSpec;
  /** Acting tools: what you're asked to approve. Throws ToolError for bad arguments, before asking. */
  describe?: (a: Args) => string;
  /** Shown while it runs, e.g. "Asking Mongo scout…". */
  activity?: (a: Args) => string;
  run: (a: Args) => Promise<unknown>;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const spec = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolSpec => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

/** Your projects, by folder name. */
function projects(ctx: ToolCtx) {
  return ctx.store.listProjects().map((p) => ({ name: path.basename(p.project_dir), dir: p.project_dir, chats: p.sessions, lastActive: p.last_seen }));
}

function project(ctx: ToolCtx, name: string) {
  const all = projects(ctx);
  const p = all.find((x) => x.name.toLowerCase() === name.toLowerCase() || x.dir === name);
  if (!p) throw new ToolError(`Unknown project "${name}". Projects: ${all.map((x) => x.name).join(", ") || "none yet"}.`);
  return p;
}

function chatView(ctx: ToolCtx, id: string) {
  const s = ctx.store.getSession(id);
  if (!s) return undefined;
  const d = ctx.decorate(s);
  return { id: s.id, title: s.name ?? "Untitled chat", project: s.project_dir ? path.basename(s.project_dir) : undefined, status: d.activity, branch: s.git_branch ?? undefined, lastActive: s.last_seen };
}

/** A chat by id, or by its exact title when the model passed that instead. */
function chat(ctx: ToolCtx, idOrTitle: string) {
  const byId = ctx.store.getSession(idOrTitle);
  if (byId) return byId;
  const byTitle = ctx.store.listSessions({ limit: 500 }).filter((s) => (s.name ?? "").toLowerCase() === idOrTitle.toLowerCase());
  if (byTitle.length === 1) return ctx.store.getSession(byTitle[0]!.id)!;
  throw new ToolError(`Unknown chat "${idOrTitle}". Use find_chats or list_chats to get the chat's id first.`);
}

const STATUS_MATCH: Record<string, string[]> = { working: ["working", "terminal"], waiting: ["waiting"], idle: ["idle", "stale"], ended: ["ended"] };

function scout(ctx: ToolCtx, name: string) {
  const all = ctx.scoutStore.list();
  const n = name.toLowerCase();
  const s = all.find((x) => x.name.toLowerCase() === n) ?? all.find((x) => x.name.toLowerCase().includes(n) || n.includes(x.name.toLowerCase()));
  if (!s) throw new ToolError(`Unknown scout "${name}". Scouts: ${all.map((x) => x.name).join(", ") || "none set up"}.`);
  return s;
}

/** Wait for a chat the assistant started to report its id. */
function startChat(ctx: ToolCtx, agent: string, text: string, cwd: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(undefined), 60_000);
    try {
      ctx.chats.send({ agent, text, cwd, onSession: (id) => (clearTimeout(t), resolve(id)) });
    } catch (e) {
      clearTimeout(t);
      reject(e);
    }
  });
}

export function assistantTools(ctx: ToolCtx): Record<string, Tool> {
  const agentName = () => ctx.adapters.get(defaultChatAgent(ctx) ?? "")?.displayName ?? "the agent";
  return {
    list_projects: {
      spec: spec("list_projects", "List the user's projects and how many chats each has.", {}),
      run: async () => projects(ctx).map(({ dir: _d, ...p }) => p),
    },
    list_chats: {
      spec: spec("list_chats", "List agent chats, most recent first. Optionally only one project's, or only those with a status.", {
        project: { type: "string", description: "Project name" },
        status: { type: "string", enum: ["working", "waiting", "idle", "ended"], description: "waiting = needs the user" },
      }),
      run: async (a) => {
        const p = str(a.project) ? project(ctx, str(a.project)) : undefined;
        const want = STATUS_MATCH[str(a.status)];
        return ctx.store
          .listSessions({ projectDir: p?.dir, limit: 200 })
          .map((s) => chatView(ctx, s.id)!)
          .filter((c) => !want || want.includes(c.status))
          .slice(0, 25);
      },
    },
    find_chats: {
      spec: spec("find_chats", "Search chats by what they are about (title, messages, branch). Use it to get a chat's id.", { query: { type: "string" } }, ["query"]),
      run: async (a) => {
        const q = str(a.query);
        if (!q) throw new ToolError("Give a query.");
        let ids: string[] = [];
        try {
          ids = ctx.store.search(q, 20).map((h) => h.session.id);
        } catch {
          /* query syntax the index rejects: fall back to titles and branches */
        }
        const words = q.toLowerCase().split(/\s+/).filter(Boolean);
        const byTitle = ctx.store
          .listSessions({ limit: 500 })
          .filter((s) => words.every((w) => `${s.name ?? ""} ${s.git_branch ?? ""}`.toLowerCase().includes(w)))
          .map((s) => s.id);
        return [...new Set([...byTitle, ...ids])].slice(0, 10).map((id) => chatView(ctx, id)).filter(Boolean);
      },
    },
    start_chat: {
      spec: spec(
        "start_chat",
        "Start a coding agent on a task in a project. Only give variant_branch when the user asks for a variant or a new branch: it then works in its own copy of the project on that branch.",
        { project: { type: "string" }, task: { type: "string", description: "What the agent should do, in the user's words" }, variant_branch: { type: "string" } },
        ["project", "task"],
      ),
      describe: (a) => {
        const p = project(ctx, str(a.project));
        const task = str(a.task);
        if (!task) throw new ToolError("Say what the agent should do (task).");
        const b = str(a.variant_branch);
        if (b && !isSafeBranch(b)) throw new ToolError(`"${b}" isn't a valid branch name.`);
        return b ? `Start ${agentName()} in a new variant of ${p.name} on branch ${b}: “${task}”` : `Start ${agentName()} in ${p.name}: “${task}”`;
      },
      run: async (a) => {
        const p = project(ctx, str(a.project));
        const b = str(a.variant_branch);
        const chat = firstChat(ctx, { text: str(a.task) });
        if (b) {
          const v = await beginVariantChat(ctx, { project: p.dir, branch: b }, chat);
          return { started: true, variant: v.branch, note: "The project is being copied; the chat starts by itself when the copy is ready." };
        }
        const id = await startChat(ctx, chat.agent, chat.text, p.dir);
        return id ? { started: true, chat_id: id } : { started: false, error: `${agentName()} didn't start. Check that it works in a terminal.` };
      },
    },
    send_to_chat: {
      spec: spec("send_to_chat", "Send a message to an existing chat. Get its id from find_chats or list_chats first.", { chat_id: { type: "string" }, message: { type: "string" } }, ["chat_id", "message"]),
      describe: (a) => {
        const s = chat(ctx, str(a.chat_id));
        if (!str(a.message)) throw new ToolError("Give the message to send.");
        return `Send to “${s.name ?? "Untitled chat"}”: “${str(a.message)}”`;
      },
      run: async (a) => {
        const s = chat(ctx, str(a.chat_id));
        await sendToSession(ctx, s, str(a.message));
        return { sent: true, chat_id: s.id };
      },
    },
    ask_scout: {
      spec: spec("ask_scout", "Ask a read-only scout (a database, logs or metrics specialist for one project) a question. Takes a while.", { scout: { type: "string" }, question: { type: "string" } }, [
        "scout",
        "question",
      ]),
      activity: (a) => `Asking ${scout(ctx, str(a.scout)).name}…`,
      run: async (a) => {
        const s = scout(ctx, str(a.scout));
        const { conversationId } = ctx.scouts.ask(s.id, str(a.question));
        return { scout: s.name, answer: await ctx.scouts.waitForAnswer(conversationId, 5 * 60_000) };
      },
    },
  };
}
