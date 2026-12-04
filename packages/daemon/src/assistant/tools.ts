/**
 * What the Agenters assistant can do, as LangChain tools with zod schemas (the model sees the schemas; its
 * arguments are checked against them before anything runs). Reading (chats, projects, repo events, scouts)
 * runs right away; acting (starting or messaging a chat, fixing a failure) is described first and only runs
 * once you approve it, through the usual approvals. Mistakes come back as hints the model can use.
 */
import path from "node:path";
import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { ACTIONABLE_EVENTS, type RemoteEvent } from "@agenters/core";
import type { DaemonContext } from "../context.js";
import { findClones, isSafeBranch, webHost } from "../githost/git.js";
import { buildPrompt } from "../githost/handoff.js";
import { defaultChatAgent, sendToSession } from "../services/chat-send.js";
import { beginVariantChat, firstChat } from "../services/variant-chat.js";

export type ToolCtx = Pick<DaemonContext, "store" | "decorate" | "chats" | "variants" | "adapters" | "live" | "drivenSessions" | "scouts" | "scoutStore" | "connections" | "log">;

/** A mistake in the arguments: told to the model so it can correct itself. */
export class ToolError extends Error {}

export interface Tool {
  lc: StructuredToolInterface;
  schema: z.ZodObject;
  /** Acting tools: what you're asked to approve. Throws ToolError for bad arguments, before asking. */
  describe?: (a: Record<string, unknown>) => string | Promise<string>;
  /** Shown while it runs, e.g. "Asking Mongo scout…". */
  activity?: (a: Record<string, unknown>) => string;
}

/** A LangChain tool whose result goes back to the model as JSON. */
function define<S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  run: (a: z.infer<S>) => Promise<unknown>,
  extra: { describe?: (a: z.infer<S>) => string | Promise<string>; activity?: (a: z.infer<S>) => string } = {},
): Tool {
  return {
    lc: tool(async (a: z.infer<S>) => JSON.stringify(await run(a)), { name, description, schema }),
    schema,
    describe: extra.describe as Tool["describe"],
    activity: extra.activity as Tool["activity"],
  };
}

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

// ---- repo events (CI, PR comments and reviews) from your connections

const EVENT_KINDS = { ci_failed: "ci.failed", ci_passed: "ci.passed", pr_comment: "pr.comment", pr_review: "pr.review", pr_conflict: "pr.conflict", review_requested: "pr.review_requested" } as const;

function watchedRepos(ctx: ToolCtx): string[] {
  const all = [...new Set(ctx.connections.list().flatMap((c) => c.repos))];
  if (!all.length) throw new ToolError("No repos are connected. The user can connect GitHub or Bitbucket in Settings → Connections.");
  return all;
}

/**
 * Watched repos matching "owner/name", just "name", or a project whose clone points at them (the folder and
 * the repo are often named differently, e.g. a project "agenters" cloned from "owner/agenter").
 */
async function repos(ctx: ToolCtx, name: string): Promise<string[]> {
  const all = watchedRepos(ctx);
  const n = name.toLowerCase();
  const hit = all.filter((r) => r.toLowerCase() === n || r.toLowerCase().split("/").pop() === n);
  if (hit.length) return hit;
  const dir = projects(ctx).find((p) => p.name.toLowerCase() === n || p.dir === name)?.dir;
  if (dir) {
    for (const c of ctx.connections.list())
      for (const r of c.repos) if ((await findClones([dir], webHost(c.baseUrl), r)).length) hit.push(r);
    if (hit.length) return hit;
    throw new ToolError(`The project "${name}" isn't cloned from a watched repo. Watched repos: ${all.join(", ")}. Repos are added in Settings → Connections (you can't add them).`);
  }
  throw new ToolError(`"${name}" isn't a watched repo or a project. Watched repos: ${all.join(", ")}. Repos are added in Settings → Connections (you can't add them).`);
}

function eventView(e: RemoteEvent) {
  return {
    id: e.id,
    repo: e.repo,
    type: e.type,
    at: e.at,
    pr: e.pr ? `#${e.pr.number}${e.pr.title ? ` ${e.pr.title}` : ""}` : undefined,
    branch: e.ci?.branch ?? e.pr?.branch,
    pipeline: e.ci?.name,
    author: e.author,
    // Other people's text: shortened, and marked as data by the system prompt.
    text: e.type.startsWith("pr.") ? e.body?.slice(0, 300) : undefined,
    url: e.url,
    handedOff: e.handoff ? (e.handoff.sessionId ? `to chat ${e.handoff.sessionId}` : "yes") : undefined,
  };
}

function event(ctx: ToolCtx, id: string) {
  const e = ctx.connections.getEvent(id);
  if (!e) throw new ToolError(`Unknown event "${id}". Use repo_events to get an event's id first.`);
  return e;
}

/** Where a fix for this event would run: a new branch from the event's branch, in a variant of your clone. */
async function fixPlan(ctx: ToolCtx, e: RemoteEvent) {
  if (!ACTIONABLE_EVENTS.includes(e.type)) throw new ToolError(`A ${e.type} event has nothing to fix.`);
  const from = e.pr?.branch ?? e.ci?.branch;
  if (!isSafeBranch(from)) throw new ToolError("This event has no usable branch.");
  const conn = ctx.connections.get(e.connectionId);
  if (!conn) throw new ToolError("The connection for this repo is gone.");
  const remembered = ctx.connections.rememberedClone(conn.id, e.repo);
  const dirs = [...(remembered ? [remembered] : []), ...ctx.store.listProjects().map((p) => p.project_dir)];
  const [clone] = await findClones(dirs, webHost(conn.baseUrl), e.repo);
  if (!clone) throw new ToolError(`There's no local clone of ${e.repo} among the user's projects. They can use “Fix with…” in the Activity tab to pick one.`);
  const branch = `fix-${e.type === "ci.failed" ? "ci" : e.type === "pr.conflict" ? "merge" : "review"}/${from}-${Date.now().toString(36).slice(-4)}`;
  return { clone, from, branch };
}

export function assistantTools(ctx: ToolCtx): Record<string, Tool> {
  const agentName = () => ctx.adapters.get(defaultChatAgent(ctx) ?? "")?.displayName ?? "the agent";
  const list = [
    define("list_projects", "List the user's projects and how many chats each has.", z.object({}), async () => projects(ctx).map(({ dir: _d, ...p }) => p)),

    define(
      "list_chats",
      "List agent chats, most recent first. Optionally only one project's, or only those with a status.",
      z.object({
        project: z.string().optional().describe("Project name"),
        status: z.enum(["working", "waiting", "idle", "ended"]).optional().describe("waiting = needs the user"),
      }),
      async (a) => {
        const p = a.project ? project(ctx, a.project) : undefined;
        const want = a.status ? STATUS_MATCH[a.status] : undefined;
        return ctx.store
          .listSessions({ projectDir: p?.dir, limit: 200 })
          .map((s) => chatView(ctx, s.id)!)
          .filter((c) => !want || want.includes(c.status))
          .slice(0, 25);
      },
    ),

    define("find_chats", "Search chats by what they are about (title, messages, branch). Use it to get a chat's id.", z.object({ query: z.string().min(1) }), async ({ query }) => {
      let ids: string[] = [];
      try {
        ids = ctx.store.search(query, 20).map((h) => h.session.id);
      } catch {
        /* query syntax the index rejects: fall back to titles and branches */
      }
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const byTitle = ctx.store
        .listSessions({ limit: 500 })
        .filter((s) => words.every((w) => `${s.name ?? ""} ${s.git_branch ?? ""}`.toLowerCase().includes(w)))
        .map((s) => s.id);
      return [...new Set([...byTitle, ...ids])].slice(0, 10).map((id) => chatView(ctx, id)).filter(Boolean);
    }),

    define(
      "start_chat",
      "Start a coding agent on a task in a project. Only give variant_branch when the user asks for a variant or a new branch: it then works in its own copy of the project on that branch.",
      z.object({ project: z.string(), task: z.string().min(1).describe("What the agent should do, in the user's words"), variant_branch: z.string().optional() }),
      async (a) => {
        const p = project(ctx, a.project);
        const c = firstChat(ctx, { text: a.task });
        if (a.variant_branch) {
          const v = await beginVariantChat(ctx, { project: p.dir, branch: a.variant_branch }, c);
          return { started: true, variant: v.branch, note: "The project is being copied; the chat starts by itself when the copy is ready." };
        }
        const id = await startChat(ctx, c.agent, c.text, p.dir);
        return id ? { started: true, chat_id: id } : { started: false, error: `${agentName()} didn't start. Check that it works in a terminal.` };
      },
      {
        describe: (a) => {
          const p = project(ctx, a.project);
          if (a.variant_branch && !isSafeBranch(a.variant_branch)) throw new ToolError(`"${a.variant_branch}" isn't a valid branch name.`);
          return a.variant_branch ? `Start ${agentName()} in a new variant of ${p.name} on branch ${a.variant_branch}: “${a.task}”` : `Start ${agentName()} in ${p.name}: “${a.task}”`;
        },
      },
    ),

    define(
      "send_to_chat",
      "Send a message to an existing chat. Get its id from find_chats or list_chats first.",
      z.object({ chat_id: z.string(), message: z.string().min(1) }),
      async (a) => {
        const s = chat(ctx, a.chat_id);
        await sendToSession(ctx, s, a.message);
        return { sent: true, chat_id: s.id };
      },
      { describe: (a) => `Send to “${chat(ctx, a.chat_id).name ?? "Untitled chat"}”: “${a.message}”` },
    ),

    define(
      "ask_scout",
      "Ask a read-only scout (a database, logs or metrics specialist for one project) a question. Takes a while.",
      z.object({ scout: z.string(), question: z.string().min(1) }),
      async (a) => {
        const s = scout(ctx, a.scout);
        const { conversationId } = ctx.scouts.ask(s.id, a.question);
        return { scout: s.name, answer: await ctx.scouts.waitForAnswer(conversationId, 5 * 60_000) };
      },
      { activity: (a) => `Asking ${scout(ctx, a.scout).name}…` },
    ),

    define(
      "repo_events",
      "Recent events on the user's watched GitHub/Bitbucket repos: failed or passed CI pipelines, PR comments, reviews, merge conflicts. Newest first.",
      z.object({
        repo: z.string().optional().describe("Repo or project name; leave out for all watched repos"),
        kind: z.enum(Object.keys(EVENT_KINDS) as [keyof typeof EVENT_KINDS, ...(keyof typeof EVENT_KINDS)[]]).optional().describe("ci_failed for pipeline failures"),
        limit: z.number().int().min(1).max(30).optional(),
      }),
      async (a) => {
        const wanted = a.repo ? await repos(ctx, a.repo) : watchedRepos(ctx);
        const type = a.kind ? EVENT_KINDS[a.kind] : undefined;
        const list = ctx.connections
          .events({ type, limit: 200 })
          .filter((e) => wanted.includes(e.repo))
          .slice(0, a.limit ?? 10);
        return list.length ? list.map(eventView) : { events: [], note: "None in what Agenters has seen. Events arrive as Agenters checks the repos, every few minutes." };
      },
    ),

    define(
      "failure_log",
      "The end of a failed pipeline's log and its failed steps, to explain why it failed. Get the event id from repo_events.",
      z.object({ event_id: z.string() }),
      async (a) => {
        const e = event(ctx, a.event_id);
        if (e.type !== "ci.failed") throw new ToolError("That event isn't a failed pipeline.");
        const { log, logError } = await ctx.connections.failureLog(e);
        return log ? { pipeline: e.ci?.name, branch: e.ci?.branch, failedSteps: log.steps, logTail: log.log.split("\n").slice(-60).join("\n") } : { error: logError ?? "No log available." };
      },
      { activity: () => "Fetching the pipeline log…" },
    ),

    define(
      "fix_failure",
      "Hand a failed pipeline, PR comment/review or merge conflict to a coding agent. It works on a new branch in its own copy of the project; the user reviews and pushes.",
      z.object({ event_id: z.string() }),
      async (a) => {
        const e = event(ctx, a.event_id);
        const plan = await fixPlan(ctx, e);
        const { log, logError } = await ctx.connections.failureLog(e);
        const prompt = buildPrompt(e, { isolated: true, branch: plan.branch, remote: plan.clone.remote, pushTo: plan.branch, newBranch: true, log, logError });
        const v = await beginVariantChat(ctx, { project: plan.clone.path, branch: plan.branch, from: plan.from }, firstChat(ctx, { text: prompt }));
        ctx.connections.setHandoff(e.id, { at: new Date().toISOString(), cwd: v.path, worktree: true, remote: plan.clone.remote, pushTo: plan.branch, newBranch: true, variantId: v.id });
        return { started: true, variant: v.branch, note: "The project is being copied; the agent starts by itself when the copy is ready." };
      },
      {
        describe: async (a) => {
          const e = event(ctx, a.event_id);
          const plan = await fixPlan(ctx, e);
          const what = e.type === "ci.failed" ? `the failed pipeline “${e.ci?.name ?? "CI"}”` : e.type === "pr.conflict" ? `the merge conflict on PR #${e.pr?.number}` : `${e.author ?? "the"}'s ${e.type === "pr.review" ? "review" : "comment"} on PR #${e.pr?.number}`;
          return `Have ${agentName()} fix ${what} in ${e.repo}, on a new branch ${plan.branch} (from ${plan.from})`;
        },
        activity: () => "Preparing the fix…",
      },
    ),
  ];
  return Object.fromEntries(list.map((t) => [t.lc.name, t]));
}
