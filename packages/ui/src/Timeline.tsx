import { useState } from "react";
import type { AgentEvent } from "./api";
import { clock } from "./format";

export const CATEGORIES = {
  all: "All",
  prompt: "Prompts",
  tool: "Tools",
  edit: "File edits",
  subagent: "Subagents",
  permission: "Permissions",
  session: "Session",
} as const;
export type Category = keyof typeof CATEGORIES;

export function categoryOf(type: string): Exclude<Category, "all"> {
  if (type === "prompt") return "prompt";
  if (type === "tool.call" || type === "tool.failed") return "tool";
  if (type === "file.edit") return "edit";
  if (type.startsWith("subagent.")) return "subagent";
  if (type.startsWith("permission.") || type === "approval.decision") return "permission";
  return "session";
}

const LABEL: Record<string, string> = {
  "session.start": "Start",
  "session.end": "End",
  "session.renamed": "Renamed",
  prompt: "Prompt",
  "tool.call": "Tool",
  "tool.failed": "Failed",
  "file.edit": "Edit",
  "permission.request": "Asked",
  "permission.denied": "Denied",
  "approval.decision": "Decision",
  notification: "Notice",
  "subagent.start": "Subagent",
  "subagent.stop": "Subagent",
  stop: "Done",
  compact: "Compact",
  unknown: "Event",
};

export function Timeline({ events, showSession }: { events: AgentEvent[]; showSession?: (id: string) => string | undefined }) {
  const [open, setOpen] = useState<number | null>(null);
  if (events.length === 0) return <div className="empty">No events match.</div>;
  return (
    <ol className="timeline">
      {events.map((e) => {
        const cat = categoryOf(e.type);
        const isOpen = open === e.id;
        const sub = showSession?.(e.session_id);
        return (
          <li key={e.id} className={`ev cat-${cat} ${e.type === "tool.failed" || e.type === "permission.denied" ? "bad" : ""}`}>
            <button className="ev-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e.id)}>
              <time dateTime={e.ts}>{clock(e.ts)}</time>
              <span className="ev-badge">{LABEL[e.type] ?? e.type}</span>
              <span className="ev-summary">
                {sub && <span className="ev-sub">{sub}</span>}
                {e.summary}
              </span>
            </button>
            {isOpen && <Payload json={e.payload_json} />}
          </li>
        );
      })}
    </ol>
  );
}

function Payload({ json }: { json: string }) {
  let pretty = json;
  try {
    pretty = JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    /* show raw */
  }
  return <pre className="payload">{pretty}</pre>;
}
