/**
 * Pure functions that add/remove Agenters hook entries in a Claude Code settings object.
 * Format (hooks docs): { hooks: { <Event>: [ { matcher?, hooks: [ { type: "command", command, timeout?, async? } ] } ] } }
 */
import { SYNC_EVENTS } from "./events.js";

/** Every command Agenters installs contains this marker, which is how uninstall finds them. */
export const HOOK_MARKER = "agenters-hook";

type Json = Record<string, unknown>;
interface Handler extends Json { type?: unknown; command?: unknown }
interface Group extends Json { matcher?: unknown; hooks?: unknown }

const isOurs = (h: unknown): boolean =>
  !!h && typeof h === "object" && typeof (h as Handler).command === "string" && ((h as Handler).command as string).includes(HOOK_MARKER);

/** Remove only Agenters handlers; containers we emptied are dropped, everything else is preserved. */
export function removeAgentersHooks(settings: Json): Json {
  const out: Json = structuredClone(settings);
  const hooks = out.hooks;
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return out;
  const hooksObj = hooks as Record<string, unknown>;
  for (const [event, groups] of Object.entries(hooksObj)) {
    if (!Array.isArray(groups)) continue;
    let touched = false;
    const kept: unknown[] = [];
    for (const g of groups) {
      const group = g as Group;
      if (group && typeof group === "object" && Array.isArray(group.hooks) && group.hooks.some(isOurs)) {
        touched = true;
        const remaining = group.hooks.filter((h) => !isOurs(h));
        if (remaining.length) kept.push({ ...group, hooks: remaining });
      } else kept.push(g);
    }
    if (!touched) continue;
    if (kept.length) hooksObj[event] = kept;
    else delete hooksObj[event];
  }
  if (Object.keys(hooksObj).length === 0) delete out.hooks;
  return out;
}

export interface AddHooksOptions {
  events: readonly string[];
  command: string;
  permissionTimeoutSec: number;
}

/** Idempotent: removes old Agenters entries, then appends one group per event. */
export function addAgentersHooks(settings: Json, opts: AddHooksOptions): Json {
  const out = removeAgentersHooks(settings);
  const hooks: Record<string, unknown> =
    out.hooks && typeof out.hooks === "object" && !Array.isArray(out.hooks) ? (out.hooks as Record<string, unknown>) : {};
  for (const event of opts.events) {
    const handler: Json = SYNC_EVENTS.has(event)
      ? { type: "command", command: opts.command, timeout: opts.permissionTimeoutSec }
      : { type: "command", command: opts.command, async: true, timeout: 10 };
    const existing = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    hooks[event] = [...existing, { hooks: [handler] }];
  }
  out.hooks = hooks;
  return out;
}

export function hasAgentersHooks(settings: Json): boolean {
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== "object") return false;
  return Object.values(hooks as Json).some(
    (groups) => Array.isArray(groups) && groups.some((g) => Array.isArray((g as Group)?.hooks) && ((g as Group).hooks as unknown[]).some(isOurs)),
  );
}
