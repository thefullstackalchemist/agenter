import path from "node:path";
import envPaths from "env-paths";
import { homeDir } from "./platform/index.js";

/** Store paths with forward slashes on every OS so DB rows compare and display the same way. */
export function toStoredPath(p: string): string {
  return p.replace(/\\/g, "/");
}

/**
 * ~/.agenters holds config.json (port + token) and the hook script, as the hook needs a fixed, simple
 * location. The SQLite database and logs live in the OS data/log dirs from env-paths.
 * AGENTERS_HOME overrides everything (used by tests and for portable installs).
 */
export function agentersPaths() {
  const override = process.env.AGENTERS_HOME;
  const home = override ?? path.join(homeDir(), ".agenters");
  const ep = envPaths("agenters", { suffix: "" });
  const dataDir = override ? path.join(override, "data") : ep.data;
  const logDir = override ? path.join(override, "logs") : ep.log;
  return {
    home,
    configFile: path.join(home, "config.json"),
    hooksDir: path.join(home, "hooks"),
    hookScript: path.join(home, "hooks", "agenters-hook.cjs"),
    backupsDir: path.join(home, "backups"),
    pidFile: path.join(home, "daemon.pid"),
    /** Scout definitions (no secrets: those live in the keychain). */
    scoutsDir: path.join(home, "scouts"),
    /** Private scratch files for running scouts (connector config), deleted when a run ends. */
    runDir: path.join(home, "run"),
    /** Secret store used where there is no OS keychain. */
    secretsFile: path.join(home, "secrets.json"),
    dataDir,
    dbFile: path.join(dataDir, "agenters.db"),
    logDir,
    /** Logs of past scout conversations (for the user to read; never fed back to a scout). */
    scoutLogsDir: path.join(dataDir, "scout-logs"),
  };
}

