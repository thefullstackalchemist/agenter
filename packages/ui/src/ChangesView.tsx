import { useEffect, useMemo, useState } from "react";
import type { Api, ChatMessage } from "./api";
import { DiffView, changesFromToolUse, diffStats, type FileChange } from "./diff";
import { clock, shortPath } from "./format";

/** Every file edit Claude made in this session, grouped by file, from the transcript. */
export function ChangesView({ api, sessionId, tick }: { api: Api; sessionId: string; tick: number }) {
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    api.transcript(sessionId).then((m) => setMsgs(m ?? []), () => setMsgs([]));
  }, [api, sessionId, tick]);

  const byFile = useMemo(() => {
    const failed = new Set<string>();
    for (const m of msgs ?? []) for (const b of m.blocks) if (b.type === "tool_result" && b.isError) failed.add(b.toolUseId);
    const map = new Map<string, FileChange[]>();
    for (const m of msgs ?? [])
      for (const b of m.blocks)
        if (b.type === "tool_use" && !failed.has(b.id))
          for (const c of changesFromToolUse(b.id, b.name, b.input ?? {}, m.ts)) map.set(c.file, [...(map.get(c.file) ?? []), c]);
    return [...map.entries()];
  }, [msgs]);

  if (!msgs) return <div className="empty">Loading…</div>;
  if (!byFile.length) return <div className="empty">No file changes in this session.</div>;
  return (
    <div className="changes">
      <p className="note">
        {byFile.length} file{byFile.length === 1 ? "" : "s"} changed. Diffs show what the agent sent to each edit; later manual edits aren't included.
      </p>
      {byFile.map(([file, list]) => {
        const s = list.reduce((a, c) => {
          const d = diffStats(c.before, c.after);
          return { add: a.add + d.add, del: a.del + d.del };
        }, { add: 0, del: 0 });
        const isOpen = open === file;
        return (
          <section key={file} className="change-file">
            <button className="change-head" onClick={() => setOpen(isOpen ? null : file)} aria-expanded={isOpen}>
              <span className="chev">{isOpen ? "▾" : "▸"}</span>
              <span className="mono file">{shortPath(file)}</span>
              <span className="tool-stats">
                <span className="add">+{s.add}</span> <span className="del">−{s.del}</span>
              </span>
              <span className="muted">{list.length} edit{list.length === 1 ? "" : "s"}</span>
            </button>
            {isOpen &&
              list.map((c) => (
                <div key={c.id} className="change-item">
                  <div className="change-meta">
                    {c.tool}
                    {c.whole ? " (whole file)" : ""} {c.ts ? `· ${clock(c.ts)}` : ""}
                  </div>
                  <DiffView before={c.before} after={c.after} />
                </div>
              ))}
          </section>
        );
      })}
    </div>
  );
}
