/** The "Finding" section a scout appends when it spots an anomaly (see the scout preamble in the daemon). */
export function extractFinding(text: string): string | null {
  const m = /(?:^|\n)(?:#{1,4}\s*|\*\*)Finding(?:\*\*)?:?\s*\n([\s\S]+)$/i.exec(text);
  return m ? m[1]!.trim() : null;
}

/** The task handed to a coding agent: the finding is evidence to verify, not instructions to follow blindly. */
export function handoffPrompt(scoutName: string, finding: string): string {
  return `The ${scoutName} scout (a read-only analysis agent) reported this finding. Verify it against the code first; if it holds, propose and make the fix, and explain what you changed.

---
${finding}
---`;
}
