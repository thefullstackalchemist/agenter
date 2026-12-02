import type { CSSProperties } from "react";
import type { ScoutKitInfo } from "../api";

/** Letter tile in the kit's colour. */
export function ScoutMark({ kit, size = 28 }: { kit?: Pick<ScoutKitInfo, "letter" | "color">; size?: number }) {
  return (
    <span className="scout-mark" style={{ "--kit": kit?.color ?? "var(--gray)", width: size, height: size, fontSize: size * 0.5 } as CSSProperties} aria-hidden="true">
      {kit?.letter ?? "?"}
    </span>
  );
}
