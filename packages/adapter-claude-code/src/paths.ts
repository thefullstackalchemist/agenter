import path from "node:path";
import { homeDir } from "@agenters/core";

/** Claude Code's user config dir (~/.claude, or CLAUDE_CONFIG_DIR). */
export function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? path.join(homeDir(), ".claude");
}
