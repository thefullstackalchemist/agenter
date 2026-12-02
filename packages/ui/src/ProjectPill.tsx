import type { CSSProperties } from "react";
import { baseName, hueOf } from "@agenters/shared";

/**
 * A coloured pill naming a session's project (the folder's base name). The colour is derived from the
 * path, so a project keeps the same colour everywhere. Clicking the interactive variant filters the list
 * to that project (App listens for the "agenters:project" event).
 */
export function ProjectPill({ dir, interactive = false }: { dir: string | null | undefined; interactive?: boolean }) {
  const name = baseName(dir) || "no project";
  const style = { "--pill-h": String(hueOf(dir ?? "")) } as CSSProperties;
  if (!interactive)
    return (
      <span className="project-pill" style={style} title={dir ?? ""}>
        {name}
      </span>
    );
  return (
    <button
      type="button"
      className="project-pill"
      style={style}
      title={dir ? `Show only ${name}\n${dir}` : ""}
      onClick={() => dir && window.dispatchEvent(new CustomEvent("agenters:project", { detail: dir }))}
    >
      {name}
    </button>
  );
}
