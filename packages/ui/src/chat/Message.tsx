import type { ChatMessage } from "../api";
import { Markdown } from "../markdown";
import { clock } from "../format";
import { parseSpecial, type Special, type ToolResult } from "./model";
import { Thinking, ToolCard } from "./Steps";

export function Message({ m, results }: { m: ChatMessage; results: Map<string, ToolResult> }) {
  if (m.role === "user") {
    const texts = m.blocks.filter((b) => b.type === "text") as { text: string }[];
    const imgs = m.blocks.filter((b) => b.type === "image") as { src?: string }[];
    if (!texts.length && !imgs.length) return null; // tool results render inside their tool card
    const special = !imgs.length ? parseSpecial(texts.map((t) => t.text).join("\n")) : null;
    if (special === "hide") return null;
    if (special) return <SpecialMessage s={special} ts={m.ts} />;
    return (
      <div className="msg user">
        {imgs.length > 0 && (
          <div className="msg-images">
            {imgs.map((im, i) => (im.src ? <img key={i} src={im.src} alt="attached" /> : <span key={i} className="img-chip">🖼 image</span>))}
          </div>
        )}
        {texts.length > 0 && <div className="bubble">{texts.map((t) => t.text).join("\n")}</div>}
        {m.ts && <time className="msg-time">{clock(m.ts)}</time>}
      </div>
    );
  }
  return (
    <div className="msg assistant">
      {m.blocks.map((b, i) => {
        if (b.type === "text") return <Markdown key={i} text={b.text} />;
        if (b.type === "thinking") return <Thinking key={i} text={b.text} />;
        if (b.type === "tool_use") return <ToolCard key={i} t={b} result={results.get(b.id)} />;
        return null;
      })}
    </div>
  );
}

/** `!` shell commands as a terminal block, `/` commands as a chip. */
function SpecialMessage({ s, ts }: { s: Special; ts?: string }) {
  if (s.kind === "shell")
    return (
      <div className="msg user special">
        <div className="term">
          {s.command !== undefined && (
            <div className="term-cmd">
              <span className="term-prompt">!</span> {s.command.trim()}
            </div>
          )}
          {s.stdout?.trim() && <pre className="term-out">{s.stdout.trim()}</pre>}
          {s.stderr?.trim() && <pre className="term-out err">{s.stderr.trim()}</pre>}
          {s.command === undefined && !s.stdout?.trim() && !s.stderr?.trim() && <div className="term-quiet">(no output)</div>}
        </div>
        {ts && <time className="msg-time">{clock(ts)}</time>}
      </div>
    );
  return (
    <div className="msg user special">
      {s.name ? (
        <span className="cmd-chip">
          {s.name}
          {s.args && <span className="cmd-args"> {s.args}</span>}
        </span>
      ) : s.output ? (
        <div className="cmd-output">{s.output}</div>
      ) : null}
    </div>
  );
}
