/**
 * Claude Code hook events Agenters installs. Every name and field used here is confirmed by
 * https://code.claude.com/docs/en/hooks (read 2026-12-02). Keep README "Hook events used" in sync.
 */
export const CLAUDE_HOOK_EVENTS = [
  "SessionStart",
  "SessionEnd",
  "UserPromptSubmit",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "PermissionDenied",
  "Notification",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "PostCompact",
  "InstructionsLoaded",
] as const;

export type ClaudeHookEvent = (typeof CLAUDE_HOOK_EVENTS)[number];

/** The only event whose hook runs synchronously, so a desktop Approve/Deny can answer it. */
export const SYNC_EVENTS: ReadonlySet<string> = new Set(["PermissionRequest"]);

/** Tools that change files; their PostToolUse is recorded as "file.edit". */
export const FILE_EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
