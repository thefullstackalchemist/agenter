import { useEffect, useState } from "react";
import type { Access, Api, ContextFile } from "./api";
import { shortPath, timeAgo } from "./format";
import { AccessView } from "./AccessView";

function size(n: number) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function ContextView({ api, sessionId, tick }: { api: Api; sessionId: string; tick: number }) {
  const [ctx, setCtx] = useState<{ memories: ContextFile[]; tempFiles: ContextFile[]; access: Access[] } | null>(null);
  const [preview, setPreview] = useState<{ file: ContextFile; content: string | null; reason?: string } | null>(null);
  useEffect(() => {
    api.context(sessionId).then(setCtx, () => setCtx({ memories: [], tempFiles: [], access: [] }));
  }, [api, sessionId, tick]);
  if (!ctx) return <div className="empty">Loading…</div>;

  const open = (f: ContextFile) => api.contextFile(sessionId, f.path).then(setPreview, (e: Error) => setPreview({ file: f, content: null, reason: e.message }));

  const FileList = ({ files, empty }: { files: ContextFile[]; empty: string }) =>
    files.length === 0 ? (
      <p className="none">{empty}</p>
    ) : (
      <ul className="files">
        {files.map((f) => (
          <li key={f.path}>
            <button className={`file-row ${preview?.file.path === f.path ? "active" : ""}`} onClick={() => open(f)}>
              <span className="mono">{shortPath(f.path)}</span>
              <span className="muted">{f.label}</span>
              <span className="muted">{size(f.size)}</span>
              <span className="muted">{timeAgo(f.modifiedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    );

  return (
    <div className="context">
      <AccessView access={ctx.access} />
      <section className="access-group">
        <h3>
          Memories <span className="count">{ctx.memories.length}</span>
        </h3>
        <p className="note">Instruction and memory files the agent loads for this folder (for Claude Code: CLAUDE.md files and auto-memory).</p>
        <FileList files={ctx.memories} empty="No memory files found." />
      </section>
      <section className="access-group">
        <h3>
          Temporary files <span className="count">{ctx.tempFiles.length}</span>
        </h3>
        <p className="note">The session's scratchpad, when the agent reports one to hooks. Older sessions may show nothing here.</p>
        <FileList files={ctx.tempFiles} empty="No temporary files." />
      </section>
      {preview && (
        <section className="preview">
          <div className="preview-head">
            <span className="mono">{shortPath(preview.file.path)}</span>
            <button className="ghost" onClick={() => setPreview(null)}>
              Close
            </button>
          </div>
          {preview.content === null ? <p className="none">{preview.reason ?? "Can't preview this file."}</p> : <pre className="payload">{preview.content}</pre>}
        </section>
      )}
    </div>
  );
}
