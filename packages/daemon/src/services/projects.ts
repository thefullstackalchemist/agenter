import { findGitRoot, toStoredPath } from "@agenters/core";

/** Project folder for a cwd: the git root when inside a repo, else the cwd itself. Cached per cwd. */
const cache = new Map<string, string>();
export function projectDirFor(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const hit = cache.get(cwd);
  if (hit) return hit;
  const dir = toStoredPath(findGitRoot(cwd) ?? cwd);
  cache.set(cwd, dir);
  return dir;
}
