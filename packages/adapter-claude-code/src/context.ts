/**
 * Memory and temp files for a Claude Code session.
 * Memory locations follow https://code.claude.com/docs/en/memory: user CLAUDE.md, project CLAUDE.md /
 * .claude/CLAUDE.md / CLAUDE.local.md (walking up from cwd), and the per-project auto-memory folder
 * under ~/.claude/projects/<project>/memory/.
 */
import fs from "node:fs";
import path from "node:path";
import type { ContextCapability, ContextFile } from "@agenters/core";
import { homeDir, toStoredPath } from "@agenters/core";
import { claudeConfigDir } from "./paths.js";
import { encodeProjectDir, findTranscript, projectsDir } from "./history.js";

function fileEntry(p: string, label: string): ContextFile | undefined {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return undefined;
    return { path: toStoredPath(p), label, size: st.size, modifiedAt: st.mtime.toISOString() };
  } catch {
    return undefined;
  }
}

function listDir(dir: string, label: string, maxFiles = 300, maxDepth = 6): ContextFile[] {
  const out: ContextFile[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > maxDepth || out.length >= maxFiles) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= maxFiles) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) {
        const f = fileEntry(p, label);
        if (f) out.push(f);
      }
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
}

export const claudeContext: ContextCapability = {
  memories({ cwd, externalSessionId }) {
    const out: ContextFile[] = [];
    const add = (f: ContextFile | undefined) => f && !out.some((x) => x.path === f.path) && out.push(f);
    add(fileEntry(path.join(claudeConfigDir(), "CLAUDE.md"), "user memory"));
    // Walk up from cwd to the home dir / filesystem root.
    let dir = path.resolve(cwd);
    const stop = path.dirname(homeDir());
    for (let i = 0; i < 32; i++) {
      add(fileEntry(path.join(dir, "CLAUDE.md"), "project CLAUDE.md"));
      add(fileEntry(path.join(dir, ".claude", "CLAUDE.md"), "project CLAUDE.md"));
      add(fileEntry(path.join(dir, "CLAUDE.local.md"), "local CLAUDE.local.md"));
      const parent = path.dirname(dir);
      if (parent === dir || parent === stop) break;
      dir = parent;
    }
    // Auto memory: next to this session's transcript, else derived from cwd.
    const transcript = externalSessionId ? findTranscript(externalSessionId) : undefined;
    const memDirs = new Set<string>([path.join(projectsDir(), encodeProjectDir(path.resolve(cwd)), "memory")]);
    if (transcript) memDirs.add(path.join(path.dirname(transcript), "memory"));
    for (const d of memDirs) for (const f of listDir(d, "auto memory", 200, 2)) add(f);
    return out;
  },
  tempFiles({ scratchpadDir }) {
    return scratchpadDir ? listDir(scratchpadDir, "scratchpad") : [];
  },
};
