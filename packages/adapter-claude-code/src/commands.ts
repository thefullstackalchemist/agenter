import type { CommandCatalog } from "@agenters/core";

/**
 * Slash-command metadata for the composer. Claude Code reports only command names (init message), so the
 * descriptions are ours and cover the common commands. `defaults` is shown before a chat has started.
 */
export const CLAUDE_COMMANDS: CommandCatalog = {
  descriptions: {
    compact: "Summarize the conversation to free up context",
    clear: "Start over with an empty context",
    context: "Show what is using the context window",
    usage: "Show plan usage and limits",
    model: "Switch the model",
    effort: "Set how hard Claude thinks",
    fast: "Toggle fast mode",
    init: "Write a CLAUDE.md for this project",
    "code-review": "Review the current changes for bugs",
    review: "Review the current changes",
    "security-review": "Security review of pending changes",
    simplify: "Clean up the changed code",
    debug: "Help track down a bug",
    recap: "Summarize the session so far",
    rename: "Rename the Claude Code session",
    doctor: "Check the Claude Code install",
    loop: "Run a prompt repeatedly on an interval",
    schedule: "Schedule a cloud agent",
    insights: "Report on how you use Claude Code",
    goal: "Set a goal for this session",
    mcp: "MCP servers",
    agents: "Subagents",
    config: "Settings",
    verify: "Check that a change actually works",
    batch: "Run a task across many files",
    "update-config": "Change Claude Code settings",
    "fewer-permission-prompts": "Allow common safe commands",
  },
  hidden: ["heapdump", "workflow-launch-exec", "design-consent", "design-revoke"],
  defaults: ["compact", "context", "usage", "model", "init", "code-review", "security-review", "simplify", "recap"],
};
