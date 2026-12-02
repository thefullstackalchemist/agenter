/** Plan usage as the daemon reports it (GET /api/usage, SSE "usage"). */
export interface UsageLimit {
  /** e.g. "Current session", "Current week (all models)". */
  label: string;
  percent: number;
  /** Human text from the agent, e.g. "Dec 2 at 7:40pm (Asia/Calcutta)". */
  resets?: string;
}
export interface UsageInfo {
  limits: UsageLimit[];
  plan?: string;
  raw: string;
  fetchedAt: string;
}
export interface UsageState {
  agent: string;
  at: string;
  info?: UsageInfo;
  error?: string;
}

export type UsageLevel = "low" | "mid" | "high";
export const usageLevel = (percent: number): UsageLevel => (percent >= 90 ? "high" : percent >= 70 ? "mid" : "low");

/** "Current session" → "Session", "Current week (all models)" → "Week", "Current week (Opus)" → "Week (Opus)". */
export function usageLabel(label: string): string {
  const l = label
    .replace(/^current\s+/i, "")
    .replace(/\s*\(all models\)/i, "")
    .trim();
  return l ? l[0]!.toUpperCase() + l.slice(1) : label;
}

/** Reset time without the trailing time zone: "Dec 2 at 7:40pm (Asia/Calcutta)" → "Dec 2 at 7:40pm". */
export const usageResets = (resets: string | undefined) => resets?.replace(/\s*\([^)]*\)\s*$/, "");
