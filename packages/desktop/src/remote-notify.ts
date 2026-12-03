/** Which code-host events deserve a system notification, and what it says. */
import type { RemoteEvent, Beacon } from "@agenters/shared";

export function worthNotifying(e: RemoteEvent): boolean {
  if (e.self) return false;
  switch (e.type) {
    case "pr.review_requested":
      return true;
    case "pr.comment":
    case "pr.review":
      return !!e.pr?.mine;
    case "ci.failed":
      return !e.pr || !!e.pr.mine;
    default:
      return false;
  }
}

export function describe(e: RemoteEvent): { title: string; body: string } {
  const pr = e.pr ? `#${e.pr.number}${e.pr.title ? ` ${e.pr.title}` : ""}` : (e.ci?.branch ?? "");
  switch (e.type) {
    case "pr.review_requested":
      return { title: `Review requested: ${e.repo}`, body: `${e.author ?? "Someone"} asked for your review on ${pr}` };
    case "pr.comment":
      return { title: `${e.author ?? "Someone"} commented on ${pr}`, body: (e.body ?? "").slice(0, 180) };
    case "pr.review":
      return { title: `${e.author ?? "Someone"} reviewed ${pr}`, body: (e.body ?? "").slice(0, 180) };
    case "ci.failed":
      return { title: `Pipeline failed: ${e.repo}`, body: `${e.ci?.name ?? "CI"} on ${pr || "a branch"}` };
    default:
      return { title: e.repo, body: e.type };
  }
}

/** A new beacon from a patrol (repeats of an open beacon don't notify again). */
export function describeBeacon(b: Beacon): { title: string; body: string } {
  const sev = b.severity ? ` (${b.severity})` : "";
  const line = b.finding.split("\n").map((l) => l.replace(/[*_`#>]/g, "").trim()).find(Boolean) ?? "Needs attention";
  return { title: `Beacon${sev}: ${b.patrolName}`, body: `${b.scoutName} scout · ${line.slice(0, 140)}` };
}
