import { findGitRoot, toStoredPath } from "@agenters/core";

/** Maps a folder inside a variant (a perishable project copy) to its original project. */
let variantProject: (cwd: string) => string | undefined = () => undefined;
export function setVariantResolver(fn: (cwd: string) => string | undefined) {
  variantProject = fn;
  cache.clear();
}

/** Project folder for a cwd: the original project for a variant copy, else the git root when inside a repo, else the cwd itself. Cached per cwd. */
const cache = new Map<string, string>();
export function projectDirFor(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const hit = cache.get(cwd);
  if (hit) return hit;
  const dir = variantProject(cwd) ?? toStoredPath(findGitRoot(cwd) ?? cwd);
  cache.set(cwd, dir);
  return dir;
}
