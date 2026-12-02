import { useRef, useState } from "react";

/**
 * Slash commands and skills for the composer. Names come from what the agent reported when a chat last
 * started; descriptions, hidden commands and the default list come from the agent's adapter.
 */
export interface SlashItem {
  name: string;
  kind: "command" | "skill";
  description?: string;
}

/** What the agent reported (names) plus the adapter's catalog (descriptions, hidden, defaults). */
export function slashItems(
  commands: { slashCommands: string[]; skills: string[] } | null | undefined,
  catalog: { descriptions: Record<string, string>; hidden: string[]; defaults: string[] } | null | undefined,
): SlashItem[] {
  const skills = new Set(commands?.skills ?? []);
  const hidden = new Set(catalog?.hidden ?? []);
  const describe = catalog?.descriptions ?? {};
  const names = commands?.slashCommands?.length ? commands.slashCommands : (catalog?.defaults ?? []);
  return names
    .filter((n) => !n.startsWith("_") && !hidden.has(n))
    .map((name): SlashItem => ({ name, kind: skills.has(name) ? "skill" : "command", description: describe[name] ?? describe[name.split(":").pop()!] }))
    .sort((a, b) => (a.kind === b.kind ? Number(!a.description) - Number(!b.description) || a.name.localeCompare(b.name) : a.kind === "command" ? -1 : 1));
}

export function filterSlash(items: SlashItem[], query: string): SlashItem[] {
  const q = query.toLowerCase();
  if (!q) return items;
  const starts = items.filter((i) => i.name.toLowerCase().startsWith(q) || i.name.toLowerCase().split(":").pop()!.startsWith(q));
  const contains = items.filter((i) => !starts.includes(i) && i.name.toLowerCase().includes(q));
  return [...starts, ...contains];
}

export function SlashList({ items, active, onPick, onHover }: { items: SlashItem[]; active?: number; onPick: (i: SlashItem) => void; onHover?: (n: number) => void }) {
  if (!items.length) return <div className="slash-empty">No matching commands</div>;
  let lastKind: string | null = null;
  return (
    <ul className="slash-list" role="listbox">
      {items.map((it, n) => {
        const head = it.kind !== lastKind ? <li className="slash-group" key={`g-${it.kind}`}>{it.kind === "command" ? "Commands" : "Skills"}</li> : null;
        lastKind = it.kind;
        return [
          head,
          <li key={it.name}>
            <button
              type="button"
              role="option"
              aria-selected={n === active}
              className={`slash-item ${n === active ? "active" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(it)}
              onMouseEnter={() => onHover?.(n)}
              ref={n === active ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
            >
              <span className="slash-name">/{it.name}</span>
              {it.description && <span className="slash-desc">{it.description}</span>}
            </button>
          </li>,
        ];
      })}
    </ul>
  );
}

/** The round "/" in the chat's top-left corner: hover to see commands, click one to put it in the composer. */
export function SlashButton({ items, onPick, note }: { items: SlashItem[]; onPick: (i: SlashItem) => void; note?: string }) {
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  const show = () => (window.clearTimeout(timer.current), setOpen(true));
  const hide = () => (timer.current = window.setTimeout(() => setOpen(false), 180));
  return (
    <div className="slash-fab" onMouseEnter={show} onMouseLeave={hide}>
      <button type="button" aria-label="Slash commands" aria-expanded={open} onClick={() => setOpen(!open)} onFocus={show} onBlur={hide}>
        /
      </button>
      {open && (
        <div className="slash-pop">
          {note && <div className="slash-note">{note}</div>}
          <SlashList
            items={items}
            onPick={(it) => {
              setOpen(false);
              onPick(it);
            }}
          />
        </div>
      )}
    </div>
  );
}
