import type { CSSProperties } from "react";
import type { AgentBrand } from "@agenters/shared";

/**
 * An agent's mark in its brand colour (active) or grey (inactive). The adapter's icon is drawn as a CSS
 * mask, so any monochrome PNG/SVG works; agents without an icon get a letter badge. Used by the main UI,
 * the menu-bar panel and the notch island.
 */
export function AgentGlyph({
  brand,
  size = 16,
  active = false,
  motion,
  className = "",
}: {
  brand: AgentBrand;
  size?: number;
  active?: boolean;
  /** spin: working; breathe: waiting for you. */
  motion?: "spin" | "breathe";
  className?: string;
}) {
  const style = { width: size, height: size, "--agent-color": brand.color } as CSSProperties;
  const cls = `agent-glyph ${active ? "active" : ""} ${motion ?? ""} ${className}`;
  if (!brand.icon)
    return (
      <span className={`${cls} letter`} style={{ ...style, fontSize: Math.round(size * 0.6) }} aria-hidden="true">
        {brand.displayName.slice(0, 1).toUpperCase()}
      </span>
    );
  const mask = `url("${brand.icon}")`;
  return <span className={cls} style={{ ...style, WebkitMaskImage: mask, maskImage: mask }} aria-hidden="true" />;
}
