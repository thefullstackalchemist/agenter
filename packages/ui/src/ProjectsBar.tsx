import type { Project } from "./api";
import { shortPath } from "./format";

/**
 * Project filter. Chips toggle, so several projects can be shown side by side;
 * "All projects" clears the selection. Projects that no longer exist drop out of the selection.
 */
export function ProjectsBar({ projects, selected, onChange }: { projects: Project[]; selected: string[]; onChange: (next: string[]) => void }) {
  const known = new Set(projects.map((p) => p.project_dir));
  const active = selected.filter((p) => known.has(p) || projects.length === 0);
  const total = projects.reduce((n, p) => n + p.sessions, 0);
  const live = projects.reduce((n, p) => n + p.live, 0);
  const toggle = (dir: string) => onChange(active.includes(dir) ? active.filter((d) => d !== dir) : [...active, dir]);
  return (
    <nav className="projects" aria-label="Projects">
      <button className={`project ${active.length === 0 ? "active" : ""}`} onClick={() => onChange([])} aria-pressed={active.length === 0}>
        All projects <span className="count">{total}</span>
        {live > 0 && <span className="live-dot" title={`${live} open in a terminal`} />}
      </button>
      {projects.map((p) => {
        const on = active.includes(p.project_dir);
        return (
          <button
            key={p.project_dir}
            className={`project ${on ? "active" : ""}`}
            onClick={() => toggle(p.project_dir)}
            aria-pressed={on}
            title={`${shortPath(p.project_dir)}. Click to ${on ? "remove from" : "add to"} the filter`}
          >
            {on && <span className="check" aria-hidden="true">✓</span>}
            {p.name} <span className="count">{p.sessions}</span>
            {p.live > 0 && <span className="live-dot" title={`${p.live} open in a terminal`} />}
          </button>
        );
      })}
      {active.length > 1 && (
        <button className="project clear" onClick={() => onChange([])}>
          Clear ({active.length})
        </button>
      )}
    </nav>
  );
}
