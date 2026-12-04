/** Small JSON files the daemon keeps (connections, patrols, variants...): read with a fallback, write atomically and privately. */
import fs from "node:fs";
import path from "node:path";
import { privateFileMode } from "./platform/index.js";

/** The parsed file, or `fallback` when it's missing, unreadable, or fails `valid`. */
export function readJson<T>(file: string, fallback: T, valid: (v: unknown) => boolean = (v) => Array.isArray(v) === Array.isArray(fallback)): T {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return valid(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Write via a temp file and rename (no torn files), readable by the owner only. */
export function writeJson(file: string, value: unknown, opts: { pretty?: boolean } = {}): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, opts.pretty === false ? undefined : 2) + "\n", { mode: privateFileMode() });
  fs.renameSync(tmp, file);
}
