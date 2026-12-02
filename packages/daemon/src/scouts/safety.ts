/**
 * Decide whether a connector tool may be offered to a scout. Scouts are always read-only, so this errs on
 * the side of "write": a tool the server marks destructive, that the kit lists as writing, or whose name
 * starts with a writing verb can never be allowed. Read tools are pre-selected; unknown ones the user may
 * opt into after reading their description.
 */
import type { ScoutTool, ToolSafety } from "@agenters/core";

const WRITE_VERBS = new Set([
  "insert", "update", "delete", "drop", "create", "write", "put", "set", "remove", "rename", "mute", "unmute", "schedule",
  "cancel", "kill", "post", "patch", "upsert", "replace", "truncate", "bulk", "restart", "stop", "start", "send", "trigger",
  "deploy", "import", "add", "edit", "modify", "move", "copy", "upload", "merge", "close", "open", "approve", "assign",
  "resolve", "archive", "enable", "disable", "grant", "revoke", "reset", "clear", "purge", "exec", "execute", "run", "shell",
  "switch", "connect", "save", "store", "commit", "push", "publish", "reindex", "shrink", "rollover", "flush",
]);
const READ_VERBS = new Set([
  "get", "list", "find", "search", "query", "count", "describe", "explain", "aggregate", "read", "show", "fetch", "lookup",
  "inspect", "view", "check", "esql", "logs", "metrics", "traces", "stats", "status", "schema", "indexes", "mappings", "size",
]);

/** Words of a tool name: atlas-create-cluster → [atlas, create, cluster], listIndices → [list, indices]. */
export function toolWords(name: string): string[] {
  return name.split(/[._\-\s]|(?<=[a-z])(?=[A-Z])/).map((w) => w.toLowerCase()).filter(Boolean);
}

export interface RawTool {
  name: string;
  description?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

export function classifyTool(t: RawTool, kit: { readTools?: string[]; writeTools?: string[] } = {}): ScoutTool {
  const base = { name: t.name, description: t.description?.slice(0, 500) };
  const verdict = (safety: ToolSafety, reason: string): ScoutTool => ({ ...base, safety, reason });
  const words = toolWords(t.name);
  const writeWord = words.find((w) => WRITE_VERBS.has(w));
  const readWord = words.find((w) => READ_VERBS.has(w));
  if (kit.writeTools?.includes(t.name)) return verdict("write", "changes data on the service");
  if (kit.readTools?.includes(t.name)) return verdict("read", "known read-only tool");
  if (t.annotations?.destructiveHint === true) return verdict("write", "the server marks it destructive");
  // Any writing word wins, even next to a reading one (get_and_delete): scouts must never write.
  if (writeWord) return verdict("write", `name contains “${writeWord}”`);
  if (t.annotations?.readOnlyHint === true) return verdict("read", "the server marks it read-only");
  if (readWord) return verdict("read", `name contains “${readWord}”`);
  return verdict("unknown", "couldn't tell whether it only reads");
}

/** The allowed list a user may save: valid names that aren't write tools (judged by name and the kit's lists). */
export function sanitizeAllowed(requested: string[], kit: { readTools?: string[]; writeTools?: string[] } = {}): string[] {
  const valid = /^[A-Za-z0-9_-]{1,120}$/;
  return [...new Set(requested)].filter((n) => valid.test(n) && classifyTool({ name: n }, kit).safety !== "write");
}
