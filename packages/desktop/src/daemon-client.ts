/** Talks to the local daemon: start it if needed, call its API, follow its event stream. */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { utilityProcess, type UtilityProcess } from "electron";
import { agentersPaths, platform, type AgentersConfig } from "@agenters/core";

export interface LaunchOptions {
  /** dist/daemon.mjs */
  entry: string;
  uiDir: string;
  hookSource: string;
  packaged: boolean;
}

export class DaemonClient {
  up = false;
  private proc: UtilityProcess | ChildProcess | null = null;
  private streamAbort: AbortController | null = null;

  constructor(
    readonly config: AgentersConfig,
    private launch: LaunchOptions,
  ) {}

  get base(): string {
    return `http://127.0.0.1:${this.config.port}`;
  }
  private get headers() {
    return { authorization: `Bearer ${this.config.token}` };
  }

  async health(): Promise<boolean> {
    try {
      return (await fetch(`${this.base}/api/health`, { headers: this.headers, signal: AbortSignal.timeout(1000) })).ok;
    } catch {
      return false;
    }
  }

  /** GET a JSON endpoint; undefined when the daemon is down or answers with an error. */
  async get<T>(p: string): Promise<T | undefined> {
    try {
      const r = await fetch(`${this.base}${p}`, { headers: this.headers });
      return r.ok ? ((await r.json()) as T) : undefined;
    } catch {
      return undefined;
    }
  }

  async send<T>(method: "POST" | "PATCH", p: string, body: unknown): Promise<T | undefined> {
    try {
      const r = await fetch(`${this.base}${p}`, { method, headers: this.headers, body: JSON.stringify(body) });
      return r.ok ? ((await r.json()) as T) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Attach to a daemon started by the CLI, or start our own. */
  async ensure(): Promise<void> {
    if (await this.health()) return void (this.up = true);
    // Chats the daemon starts run the agent, whose tools need the user's real PATH (node, pnpm, brew…).
    process.env.PATH = platform.loginShellPath();
    const env = { ...process.env, AGENTERS_UI_DIR: this.launch.uiDir, AGENTERS_HOOK_SOURCE: this.launch.hookSource };
    this.proc = this.launch.packaged
      ? // utilityProcess runs Node inside Electron, matching the ABI better-sqlite3 was rebuilt for.
        utilityProcess.fork(this.launch.entry, [], { env, stdio: "pipe", serviceName: "Agenters daemon" })
      : // Dev: the workspace's better-sqlite3 is built for system Node, so run the daemon there.
        spawn("node", [this.launch.entry], { env, stdio: "pipe" });
    const logFile = path.join(agentersPaths().logDir, "desktop-daemon.log");
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const out = fs.createWriteStream(logFile, { flags: "a" });
    this.proc.stdout?.pipe(out);
    this.proc.stderr?.pipe(out);
    for (let i = 0; i < 50 && !(await this.health()); i++) await new Promise((r) => setTimeout(r, 100));
    this.up = await this.health();
  }

  stop(): void {
    this.streamAbort?.abort();
    if (this.proc && "kill" in this.proc) this.proc.kill();
    this.proc = null;
  }

  /** Follow /api/stream as an approver, forever: reconnect (and restart the daemon) when it drops. */
  async follow(onEvent: (type: string, data: Record<string, unknown>) => void, onStatus: (up: boolean) => void): Promise<void> {
    for (;;) {
      this.streamAbort = new AbortController();
      try {
        const r = await fetch(`${this.base}/api/stream?approver=1`, { headers: this.headers, signal: this.streamAbort.signal });
        if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
        this.up = true;
        onStatus(true);
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const frame = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const t = /^event: (.+)$/m.exec(frame)?.[1];
            const d = /^data: (.+)$/m.exec(frame)?.[1];
            if (t && d) onEvent(t, JSON.parse(d));
          }
        }
      } catch {
        if (this.streamAbort.signal.aborted) return;
      }
      this.up = false;
      onStatus(false);
      await new Promise((r) => setTimeout(r, 2000));
      if (!(await this.health())) await this.ensure();
    }
  }
}
