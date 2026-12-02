import fs from "node:fs";
import path from "node:path";

/** Top of the git work tree containing `cwd` (directory holding .git), or undefined. */
export function findGitRoot(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  let dir = path.resolve(cwd);
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
}

/** Current git branch for a directory, read from .git/HEAD without spawning git. */
export function readGitBranch(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  let dir = path.resolve(cwd);
  for (let i = 0; i < 64; i++) {
    const dotGit = path.join(dir, ".git");
    try {
      const st = fs.statSync(dotGit);
      let gitDir = dotGit;
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8"));
        if (!m) return undefined;
        gitDir = path.resolve(dir, m[1]!.trim());
      }
      const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
      const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
      return ref ? ref[1] : `(detached ${head.slice(0, 7)})`;
    } catch {
      /* not here */
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
}
