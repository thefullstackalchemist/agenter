/**
 * The only module allowed to branch on the operating system.
 * Everything else asks this module for OS-specific values.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Platform = "darwin" | "win32" | "linux";

export function currentPlatform(): Platform {
  const p = process.platform;
  return p === "darwin" || p === "win32" ? p : "linux";
}

export const isMac = () => currentPlatform() === "darwin";
export const isWindows = () => currentPlatform() === "win32";

/** Claude Code managed settings file, per the Claude Code settings docs. */
export function claudeManagedSettingsPath(platform: Platform = currentPlatform()): string {
  switch (platform) {
    case "darwin":
      return "/Library/Application Support/ClaudeCode/managed-settings.json";
    case "win32":
      return path.win32.join("C:\\Program Files", "ClaudeCode", "managed-settings.json");
    default:
      return "/etc/claude-code/managed-settings.json";
  }
}

/** Quote one argument for the shell Claude Code uses to run a hook command string. */
export function quoteShellArg(arg: string, platform: Platform = currentPlatform()): string {
  if (/^[A-Za-z0-9_./:@%+=-]+$/.test(arg)) return arg;
  if (platform === "win32") return `"${arg.replace(/"/g, '\\"')}"`;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Build a hook command string: `node "<script>" <agent>`.
 * `env` is prefixed POSIX-style (used to run the desktop app's bundled runtime as Node via
 * ELECTRON_RUN_AS_NODE=1). On Windows env prefixes are not supported yet and are dropped.
 */
export function buildHookCommand(
  nodeCommand: string,
  scriptPath: string,
  agent: string,
  platform: Platform = currentPlatform(),
  env: Record<string, string> = {},
): string {
  const prefix = platform === "win32" ? [] : Object.entries(env).map(([k, v]) => `${k}=${quoteShellArg(v, platform)}`);
  return [...prefix, ...[nodeCommand, scriptPath, agent].map((a) => quoteShellArg(a, platform))].join(" ");
}

/** File mode for files holding the local token. Ignored on Windows. */
export function privateFileMode(): number | undefined {
  return isWindows() ? undefined : 0o600;
}

/** Tray icon guidance for the desktop app. */
export function trayIconStyle(): { template: boolean; size: number } {
  return isMac() ? { template: true, size: 18 } : { template: false, size: 16 };
}

/** Whether tray icons emit click events (so a custom panel can open on click). Linux trays mostly only show a menu. */
export function trayHasClickEvents(): boolean {
  return isMac() || isWindows();
}

/** Whether OS notifications support action buttons (Approve / Deny / Open). */
export function notificationsSupportActions(): boolean {
  return isMac();
}

export function homeDir(): string {
  return os.homedir();
}

/** Command that opens a URL in the default browser. */
export function openUrlCommand(url: string, platform: Platform = currentPlatform()): { cmd: string; args: string[] } {
  if (platform === "darwin") return { cmd: "open", args: [url] };
  if (platform === "win32") return { cmd: "cmd", args: ["/c", "start", '""', url.replace(/&/g, "^&")] };
  return { cmd: "xdg-open", args: [url] };
}

/** Send a terminate signal to a process (Windows has no SIGTERM semantics; kill() still ends it). */
export function terminate(pid: number): void {
  process.kill(pid, isWindows() ? undefined : "SIGTERM");
}

/** True if a process with this pid exists (and we may signal it). */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Interrupt the current operation of a process (Ctrl-C equivalent). */
export function interrupt(pid: number): void {
  process.kill(pid, isWindows() ? undefined : "SIGINT");
}

/**
 * The PATH a terminal would have. Apps opened from the Dock / Finder (macOS) or a desktop launcher (Linux)
 * start with a minimal PATH (/usr/bin:/bin:…), so agents they launch can't find node, pnpm, brew tools, …
 * Asks the user's login shell once (3s timeout) and merges in the usual install dirs. Windows: unchanged.
 */
export function loginShellPath(current = process.env.PATH ?? ""): string {
  if (isWindows()) return current;
  const home = os.homedir();
  let fromShell = "";
  try {
    const shell = process.env.SHELL || (isMac() ? "/bin/zsh" : "/bin/bash");
    const out = execFileSync(shell, ["-ilc", 'printf "__AGENTERS_PATH__%s__AGENTERS_PATH__" "$PATH"'], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
    fromShell = /__AGENTERS_PATH__(.*)__AGENTERS_PATH__/.exec(out)?.[1] ?? "";
  } catch {
    /* no shell, or it took too long: fall back to the usual dirs */
  }
  const usual = [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin"];
  const parts = [...fromShell.split(":"), ...current.split(":"), ...usual].filter(Boolean);
  return [...new Set(parts)].join(":");
}

/**
 * Find an executable. GUI apps on macOS don't inherit the shell PATH, so also look in the usual
 * install locations.
 */
export function findExecutable(name: string, extraDirs: string[] = []): string | undefined {
  const exts = isWindows() ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").concat([""]) : [""];
  const home = os.homedir();
  const common = isWindows()
    ? [path.join(home, ".local", "bin"), path.join(process.env.APPDATA ?? "", "npm")]
    : [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", path.join(home, ".npm-global", "bin"), path.join(home, ".bun", "bin")];
  const dirs = [...extraDirs, ...(process.env.PATH ?? "").split(path.delimiter), ...common].filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        /* keep looking */
      }
    }
  }
  return undefined;
}

export { createSecretStore, type SecretStore } from "./secrets.js";

/**
 * Copy a folder fast. macOS: an APFS clone (`cp -c`), instant and sharing disk blocks until files change;
 * falls back to a normal copy on volumes without clones. Linux: reflink when the filesystem supports it.
 * Windows: a normal recursive copy.
 */
/**
 * Delete a folder tree. Inside Electron, `fs` treats .asar files as folders (and fails to remove them as such),
 * and a project's node_modules can hold one (the electron package does); this turns that off while deleting.
 */
export function removeDir(dir: string): void {
  const p = process as { noAsar?: boolean };
  const before = p.noAsar;
  p.noAsar = true;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    p.noAsar = before;
  }
}

export async function cloneDir(src: string, dst: string, platform: Platform = currentPlatform()): Promise<void> {
  const { execFile } = await import("node:child_process");
  const run = (cmd: string, args: string[]) =>
    new Promise<void>((resolve, reject) =>
      execFile(cmd, args, { timeout: 30 * 60_000, maxBuffer: 1_000_000 }, (err, _o, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve())),
    );
  if (platform === "darwin") {
    try {
      return await run("cp", ["-c", "-R", src, dst]);
    } catch {
      removeDir(dst);
      return run("cp", ["-R", src, dst]);
    }
  }
  if (platform === "linux") return run("cp", ["-R", "--reflink=auto", src, dst]);
  await fs.promises.cp(src, dst, { recursive: true, verbatimSymlinks: true });
}
