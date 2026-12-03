/**
 * Patrols: a scout asked the same question on a schedule. Each run is an ordinary, fresh, read-only scout
 * conversation (logged like any other); its answer ends with a verdict line. An anomaly raises a beacon,
 * shown in Activity. Repeats of an open beacon update it; a later all-clear run closes it.
 *
 * Patrols never fix anything themselves. A beacon can be handed to a coding agent, with the user's approval.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATROL_INTERVALS, redactString, type Beacon, type PatrolInfo, type PatrolRun, type Severity } from "@agenters/core";
import { HttpError } from "../http.js";
import type { ScoutManager } from "./manager.js";
import type { ScoutStore } from "./store.js";

export const PATROL_ADDENDUM = `This is a scheduled patrol check: nobody is watching live, and nobody can answer questions. Investigate with your read-only tools, then end your answer with one verdict line, exactly one of:
PATROL: OK
PATROL: BEACON
Use BEACON only for something that needs a person's attention now, and put a "Finding" section (what is wrong, the evidence, severity low / medium / high, a suggested fix) right above the verdict line. Use OK when things look normal, with one or two lines on what you checked.`;

/** Longest a run may take before it's recorded as failed. */
const RUN_TIMEOUT_MS = 15 * 60_000;
/** Patrols leave this many scout slots free for people asking questions. */
const KEEP_FREE = 1;
const MAX_SLOTS = 4;
const MAX_RUNS = 20;
const MAX_BEACONS = 200;
const PRIVATE = process.platform === "win32" ? undefined : 0o600;

export interface Verdict {
  status: "ok" | "beacon" | "unclear";
  summary: string;
  finding?: string;
  severity?: Severity;
}

const plain = (line: string) =>
  line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const firstLine = (text: string) => plain(text.split("\n").find((l) => plain(l) && !/^finding:?$/i.test(plain(l))) ?? "").slice(0, 160);

/** Read the verdict at the end of a patrol answer. The last verdict line wins; none means "unclear". */
export function readVerdict(text: string): Verdict {
  const lines = text.split("\n");
  let at = -1;
  let kind: string | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^\W*PATROL:\s*(OK|BEACON)\W*$/i.exec(lines[i]!.trim());
    if (m) {
      at = i;
      kind = m[1]!.toUpperCase();
      break;
    }
  }
  const body = (at >= 0 ? lines.slice(0, at) : lines).join("\n").trim();
  if (kind === "OK") return { status: "ok", summary: firstLine(body) || "All clear" };
  if (kind !== "BEACON") return { status: "unclear", summary: "The scout didn't give a verdict.", finding: body || undefined };
  const m = /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?Finding(?:\*\*)?:?(?:\*\*)?\s*\n([\s\S]+)$/i.exec(body);
  const finding = (m ? m[1]! : body).trim();
  const sev = /severity\W{0,6}(low|medium|high)\b/i.exec(finding)?.[1]?.toLowerCase() as Severity | undefined;
  return { status: "beacon", summary: firstLine(finding) || "Needs attention", finding, severity: sev };
}

interface PatrolFile extends Omit<PatrolInfo, "running"> {}

export class PatrolService {
  private running = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(
    private file: string,
    private beaconsFile: string,
    private scoutStore: ScoutStore,
    private scouts: ScoutManager,
    private broadcast: (type: string, data: unknown) => void,
    private log: (msg: string) => void,
    private now: () => number = Date.now,
  ) {}

  // ---- storage

  private readAll(): PatrolFile[] {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")) as PatrolFile[];
    } catch {
      return [];
    }
  }

  private writeAll(list: PatrolFile[]) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(list, null, 2), { mode: PRIVATE });
  }

  private update(id: string, fn: (p: PatrolFile) => void): PatrolFile {
    const list = this.readAll();
    const p = list.find((x) => x.id === id);
    if (!p) throw new HttpError(404, "no such patrol");
    fn(p);
    this.writeAll(list);
    return p;
  }

  private info(p: PatrolFile): PatrolInfo {
    return { ...p, running: this.running.has(p.id) };
  }

  private changed() {
    this.broadcast("patrols", {});
  }

  // ---- patrols

  list(scoutId?: string): PatrolInfo[] {
    return this.readAll()
      .filter((p) => !scoutId || p.scoutId === scoutId)
      .map((p) => this.info(p));
  }

  get(id: string): PatrolInfo | undefined {
    const p = this.readAll().find((x) => x.id === id);
    return p && this.info(p);
  }

  private validate(b: { name?: unknown; check?: unknown; everyMinutes?: unknown }, partial: boolean) {
    const out: Partial<PatrolFile> = {};
    if (b.name !== undefined || !partial) {
      const name = typeof b.name === "string" ? b.name.trim() : "";
      if (!name || name.length > 80) throw new HttpError(400, "Give the patrol a name (up to 80 characters).");
      out.name = name;
    }
    if (b.check !== undefined || !partial) {
      const check = typeof b.check === "string" ? b.check.trim() : "";
      if (!check || check.length > 4000) throw new HttpError(400, "Describe what the patrol should check (up to 4000 characters).");
      out.check = check;
    }
    if (b.everyMinutes !== undefined || !partial) {
      const every = Number(b.everyMinutes);
      if (!(PATROL_INTERVALS as readonly number[]).includes(every)) throw new HttpError(400, `everyMinutes must be one of ${PATROL_INTERVALS.join(", ")}`);
      out.everyMinutes = every;
    }
    return out;
  }

  create(b: { scoutId?: unknown; name?: unknown; check?: unknown; everyMinutes?: unknown; enabled?: unknown }): PatrolInfo {
    const scoutId = typeof b.scoutId === "string" ? b.scoutId : "";
    if (!this.scoutStore.read(scoutId)) throw new HttpError(404, "no such scout");
    const v = this.validate(b, false);
    const enabled = b.enabled !== false;
    const p: PatrolFile = {
      id: crypto.randomBytes(5).toString("hex"),
      scoutId,
      name: v.name!,
      check: v.check!,
      everyMinutes: v.everyMinutes!,
      enabled,
      createdAt: new Date(this.now()).toISOString(),
      nextAt: enabled ? new Date(this.now()).toISOString() : undefined, // first check right away
      runs: [],
    };
    this.writeAll([...this.readAll(), p]);
    this.changed();
    return this.info(p);
  }

  patch(id: string, b: { name?: unknown; check?: unknown; everyMinutes?: unknown; enabled?: unknown }): PatrolInfo {
    const v = this.validate(b, true);
    const p = this.update(id, (p) => {
      Object.assign(p, v);
      if (typeof b.enabled === "boolean" && b.enabled !== p.enabled) {
        p.enabled = b.enabled;
        p.nextAt = b.enabled ? new Date(this.now()).toISOString() : undefined;
      } else if (v.everyMinutes && p.enabled) {
        const last = p.runs[0] ? Date.parse(p.runs[0].at) : this.now();
        p.nextAt = new Date(Math.max(this.now(), last + v.everyMinutes * 60_000)).toISOString();
      }
    });
    this.changed();
    return this.info(p);
  }

  remove(id: string): boolean {
    const list = this.readAll();
    const next = list.filter((p) => p.id !== id);
    if (next.length === list.length) return false;
    this.writeAll(next);
    this.changed();
    return true;
  }

  /** A scout was deleted: its patrols go too (their beacons stay, for the record). */
  removeForScout(scoutId: string) {
    const list = this.readAll();
    const next = list.filter((p) => p.scoutId !== scoutId);
    if (next.length !== list.length) (this.writeAll(next), this.changed());
  }

  /** Run a patrol now. Resolves when the check has finished (it can take minutes). */
  async run(id: string): Promise<PatrolRun> {
    const p = this.get(id);
    if (!p) throw new HttpError(404, "no such patrol");
    if (this.running.has(id)) throw new HttpError(409, "This patrol is already running.");
    const scout = this.scoutStore.read(p.scoutId);
    if (!scout) throw new HttpError(404, "the patrol's scout was deleted");
    this.running.add(id);
    this.changed();
    let convId: string | undefined;
    let run: PatrolRun;
    try {
      convId = this.scouts.ask(p.scoutId, `Patrol “${p.name}”: ${p.check}\n\n${PATROL_ADDENDUM}`).conversationId;
      const v = readVerdict(await this.scouts.waitForAnswer(convId, RUN_TIMEOUT_MS));
      run = { at: new Date(this.now()).toISOString(), status: v.status, conversationId: convId, summary: v.summary };
      if (v.status === "beacon") this.raise(p, scout.name, scout.project, v, convId);
      if (v.status === "ok") this.clear(p.id);
    } catch (e) {
      run = { at: new Date(this.now()).toISOString(), status: "error", conversationId: convId, summary: (e as Error).message.slice(0, 300) };
    } finally {
      if (convId) this.scouts.stop(convId);
      this.running.delete(id);
    }
    try {
      this.update(id, (x) => {
        x.runs = [run, ...x.runs].slice(0, MAX_RUNS);
        x.nextAt = x.enabled ? new Date(Date.parse(run.at) + x.everyMinutes * 60_000).toISOString() : undefined;
      });
    } catch {
      /* deleted while running */
    }
    this.log(`patrol ${id}: ${run.status}${run.summary ? ` (${run.summary})` : ""}`);
    this.changed();
    return run;
  }

  /** Start the next due patrol, one at a time, leaving a scout slot free for people. */
  tick() {
    if (this.running.size || this.scouts.activeCount() >= MAX_SLOTS - KEEP_FREE) return;
    const now = this.now();
    const due = this.readAll()
      .filter((p) => p.enabled && p.nextAt && Date.parse(p.nextAt) <= now)
      .sort((a, b) => Date.parse(a.nextAt!) - Date.parse(b.nextAt!))[0];
    if (!due) return;
    if (!this.scoutStore.read(due.scoutId)) return this.removeForScout(due.scoutId);
    void this.run(due.id).catch((e: Error) => this.log(`patrol ${due.id}: ${e.message}`));
  }

  start(everyMs: number) {
    if (!everyMs) return;
    this.timer = setInterval(() => this.tick(), everyMs);
    this.timer.unref();
    setTimeout(() => this.tick(), Math.min(everyMs, 5000)).unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---- beacons

  private readBeacons(): Beacon[] {
    try {
      return JSON.parse(fs.readFileSync(this.beaconsFile, "utf8")) as Beacon[];
    } catch {
      return [];
    }
  }

  private writeBeacons(list: Beacon[]) {
    fs.mkdirSync(path.dirname(this.beaconsFile), { recursive: true });
    fs.writeFileSync(this.beaconsFile, JSON.stringify(list.slice(0, MAX_BEACONS), null, 2), { mode: PRIVATE });
  }

  beacons(): Beacon[] {
    return this.readBeacons();
  }

  beacon(id: string): Beacon | undefined {
    return this.readBeacons().find((b) => b.id === id);
  }

  unreadBeacons(): number {
    return this.readBeacons().filter((b) => !b.read && !b.closedAt).length;
  }

  private beaconsChanged(raised?: Beacon) {
    const unread = this.unreadBeacons();
    if (raised) this.broadcast("beacon", { beacon: raised, unread });
    this.broadcast("beacons", { unread });
  }

  private raise(p: PatrolInfo, scoutName: string, project: string, v: Verdict, conversationId: string) {
    const list = this.readBeacons();
    const at = new Date(this.now()).toISOString();
    const finding = redactString(v.finding ?? v.summary);
    const open = list.find((b) => b.patrolId === p.id && !b.closedAt);
    if (open) {
      Object.assign(open, { lastSeenAt: at, repeats: open.repeats + 1, finding, severity: v.severity ?? open.severity, conversationId });
      this.writeBeacons(list);
      return this.beaconsChanged();
    }
    const b: Beacon = { id: crypto.randomBytes(6).toString("hex"), patrolId: p.id, patrolName: p.name, scoutId: p.scoutId, scoutName, project, at, lastSeenAt: at, repeats: 0, severity: v.severity, finding, conversationId };
    this.writeBeacons([b, ...list]);
    this.beaconsChanged(b);
  }

  /** An all-clear run closes the patrol's open beacon. */
  private clear(patrolId: string) {
    const list = this.readBeacons();
    const open = list.find((b) => b.patrolId === patrolId && !b.closedAt);
    if (!open) return;
    Object.assign(open, { closedAt: new Date(this.now()).toISOString(), closedBy: "patrol" });
    this.writeBeacons(list);
    this.beaconsChanged();
  }

  updateBeacon(id: string, fn: (b: Beacon) => void): Beacon {
    const list = this.readBeacons();
    const b = list.find((x) => x.id === id);
    if (!b) throw new HttpError(404, "no such beacon");
    fn(b);
    this.writeBeacons(list);
    this.beaconsChanged();
    return b;
  }

  markBeaconsRead(ids: string[] | "all") {
    const list = this.readBeacons();
    for (const b of list) if (ids === "all" || ids.includes(b.id)) b.read = true;
    this.writeBeacons(list);
    this.beaconsChanged();
  }
}
