import type { AgentAdapter, Store } from "@agenters/core";
import { projectDirFor } from "./projects.js";

/** Import sessions from each agent's on-disk history. Returns how many rows were created. */
export function syncHistory(adapters: Map<string, AgentAdapter>, store: Store, log: (m: string) => void): number {
  let created = 0;
  for (const a of adapters.values()) {
    if (!a.history) continue;
    let list;
    try {
      list = a.history.listSessions();
    } catch (e) {
      log(`${a.id} history failed: ${(e as Error).message}`);
      continue;
    }
    store.db.transaction(() => {
      for (const h of list) {
        const now = new Date().toISOString();
        const isNew = store.upsertHistorySession({
          id: `${a.id}:${h.externalSessionId}`,
          agent: a.id,
          externalId: h.externalSessionId,
          cwd: h.cwd,
          projectDir: projectDirFor(h.cwd),
          title: h.title,
          gitBranch: h.gitBranch,
          startedAt: h.startedAt ?? h.lastActivityAt ?? now,
          lastSeen: h.lastActivityAt ?? h.startedAt ?? now,
          transcriptPath: h.transcriptPath,
        });
        if (isNew) created++;
      }
    })();
  }
  return created;
}
