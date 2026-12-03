import fs from "node:fs";
import type { DaemonContext } from "../context.js";
import { HttpError, jsonBody } from "../http.js";
import type { Router } from "../router.js";
import { activeFields, kitById, kitInfo, SCOUT_KITS, withDefaults } from "../scouts/kits.js";
import { probeConnector, scrub } from "../scouts/probe.js";
import { classifyTool, sanitizeAllowed } from "../scouts/safety.js";
import { secretFragments } from "../scouts/store.js";

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const strMap = (v: unknown): Record<string, string> =>
  v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
const secretMap = (v: unknown): Record<string, string | null> =>
  v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string | null] => typeof e[1] === "string" || e[1] === null)) : {};

/** Scouts: kits, definitions, connection tests and conversations. */
export function scoutRoutes(r: Router, ctx: DaemonContext) {
  const { scoutStore: store, scouts } = ctx;
  const withActive = (scoutId: string) => store.conversations(scoutId).map((c) => ({ ...c, active: scouts.isActive(c.id) }));

  r.get("/api/scouts/kits", () => ({ kits: SCOUT_KITS.map(kitInfo), agent: scouts.defaultAgent() ?? null }));
  r.get("/api/scouts", () => ({ scouts: store.list() }));
  r.get("/api/scouts/:id", ({ params }) => {
    const scout = store.get(params.id!);
    if (!scout) throw new HttpError(404, "no such scout");
    return { scout, missing: store.missing(scout.id), conversations: withActive(scout.id) };
  });

  async function save(body: Record<string, unknown>, id?: string) {
    const kit = kitById(str(body.kit) ?? "");
    if (!kit) throw new HttpError(400, "unknown kit");
    const project = str(body.project)?.trim() ?? "";
    if (!project || !fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new HttpError(400, "Pick an existing project folder.");
    const agent = str(body.agent) || scouts.defaultAgent();
    if (!agent || !ctx.adapters.get(agent)?.chat?.startScout) throw new HttpError(400, "No installed agent can run read-only scouts.");
    const requested = Array.isArray(body.allowedTools) ? body.allowedTools.filter((x): x is string => typeof x === "string") : [];
    // Re-classify against the kit's lists: write tools are dropped whatever the client sent.
    const allowedTools = sanitizeAllowed(requested, kit);
    if (id) scouts.stopScout(id);
    return store.save({ id, kit: kit.id, name: str(body.name) ?? kit.name, project, agent, instructions: str(body.instructions) ?? kit.instructions, values: strMap(body.values), allowedTools, secrets: secretMap(body.secrets) });
  }

  r.post("/api/scouts", async ({ req }) => ({ scout: await save(await jsonBody(req)) }));
  r.patch("/api/scouts/:id", async ({ req, params }) => {
    if (!store.read(params.id!)) throw new HttpError(404, "no such scout");
    return { scout: await save(await jsonBody(req), params.id) };
  });
  r.delete("/api/scouts/:id", ({ params }) => {
    scouts.stopScout(params.id!);
    ctx.patrols.removeForScout(params.id!);
    return { ok: store.delete(params.id!) };
  });

  /** Start the connector with these settings and list its tools, each judged read / write / unknown. */
  r.post("/api/scouts/probe", async ({ req }) => {
    const b = await jsonBody<{ kit?: unknown; values?: unknown; secrets?: unknown; scoutId?: unknown }>(req);
    const kit = kitById(str(b.kit) ?? "");
    if (!kit) throw new HttpError(400, "unknown kit");
    const scoutId = str(b.scoutId);
    // Secrets typed in the form win; otherwise use the ones saved for this scout.
    const stored = scoutId && store.read(scoutId)?.kit === kit.id ? store.resolvedValues(scoutId) : {};
    const typed = Object.fromEntries(Object.entries(secretMap(b.secrets)).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
    const values = withDefaults(kit, { ...stored, ...strMap(b.values), ...typed });
    const missing = activeFields(kit, values).filter((f) => f.required && !values[f.key]?.trim());
    if (missing.length) return { ok: false, tools: [], error: `Fill in: ${missing.map((f) => f.label).join(", ")}.` };
    const spec = kit.connector(values);
    if (!spec) return { ok: true, tools: [], server: null, note: "No connection: this scout only reads the project's files." };
    const result = await probeConnector(spec);
    const secrets = kit.fields.filter((f) => f.secret && values[f.key]).flatMap((f) => secretFragments(values[f.key]!));
    return {
      ok: result.ok,
      server: result.server ?? null,
      error: result.error ? scrub(result.error, secrets) : undefined,
      tools: result.tools.map((t) => classifyTool(t, kit)),
    };
  });

  r.get("/api/scouts/:id/conversations", ({ params }) => ({ conversations: withActive(params.id!) }));
  r.get("/api/scouts/:id/conversations/:cid", ({ params }) => {
    const c = store.conversation(params.id!, params.cid!);
    if (!c) throw new HttpError(404, "no such conversation");
    return { ...c, summary: { ...c.summary, active: scouts.isActive(c.summary.id) }, busy: scouts.busy(c.summary.id) };
  });
  r.post("/api/scouts/:id/ask", async ({ req, params }) => {
    const b = await jsonBody<{ text?: unknown; conversationId?: unknown }>(req);
    const text = str(b.text)?.trim();
    if (!text) throw new HttpError(400, "text is required");
    return scouts.ask(params.id!, text, str(b.conversationId));
  });
  r.post("/api/scouts/:id/conversations/:cid/interrupt", ({ params }) => (scouts.interrupt(params.cid!), { ok: true }));
  r.post("/api/scouts/:id/conversations/:cid/stop", ({ params }) => ({ ok: scouts.stop(params.cid!) }));
}
