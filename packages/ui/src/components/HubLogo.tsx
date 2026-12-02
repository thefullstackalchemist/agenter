import { HUB_CENTER, HUB_INNER, HUB_OUTER } from "../hubLogo";

/** The Agenters hub: outer ring and nodes in the text colour, inner ring and centre in the accent. */
export function HubLogo({ className = "logo" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true">
      <path d={HUB_OUTER} fill="var(--text)" />
      <path d={HUB_INNER} fill="var(--accent)" />
      <path d={HUB_CENTER} fill="var(--accent)" />
    </svg>
  );
}
