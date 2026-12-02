/**
 * Drives Claude Code headless: `claude -p --input-format stream-json --output-format stream-json --verbose`.
 * Flags per https://code.claude.com/docs/en/cli-reference and /headless. One process handles many turns:
 * each user message is one JSON line on stdin; each turn ends with a `result` line.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ChatAttachment, ChatCapability, ChatRun, ChatStartOptions, ChatStreamEvent } from "@agenters/core";
import { homeDir, platform } from "@agenters/core";
import { toBlocks } from "./history.js";
import { summarizeTool } from "./normalize.js";

const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);

export function findClaude(): string | undefined {
  return process.env.AGENTERS_CLAUDE_BIN || platform.findExecutable("claude", [path.join(homeDir(), ".claude", "local")]);
}

class ClaudeChatRun implements ChatRun {
  sessionId: string | undefined;
  private proc: ChildProcessWithoutNullStreams | undefined;
  private listeners = new Set<(ev: ChatStreamEvent) => void>();
  private buf = "";
  private apiMessageId = "";
  private announced = false;

  constructor(bin: string, opts: ChatStartOptions) {
    this.sessionId = opts.resumeSessionId;
    // `--permission-prompt-tool stdio`: when a tool needs permission, Claude Code sends a `control_request`
    // (subtype can_use_tool) on stdout and waits for our `control_response` on stdin, so the user can
    // answer in Agenters. Without it, print mode denies anything that would prompt. This is the protocol
    // the Agent SDK uses; it isn't documented for direct use, so the parsing below is defensive.
    const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-prompt-tool", "stdio"];
    if (opts.resumeSessionId) args.push("--resume", opts.resumeSessionId);
    if (opts.model) args.push("--model", opts.model);
    if (opts.permissionMode) args.push("--permission-mode", opts.permissionMode);
    const env: NodeJS.ProcessEnv = { ...process.env, ...opts.env, AGENTERS_DRIVEN: "1" };
    delete env.ELECTRON_RUN_AS_NODE; // the desktop app's runtime flag must not leak into Claude Code
    delete env.AGENTERS_UI_DIR; // daemon-internal settings; the agent and its tools don't need them
    delete env.AGENTERS_HOOK_SOURCE;
    // Defer so callers can subscribe before the first events.
    queueMicrotask(() => {
      if (!fs.existsSync(opts.cwd)) {
        this.emit({ type: "stderr", text: `Folder does not exist: ${opts.cwd}` });
        this.emit({ type: "exit", code: 1 });
        return;
      }
      this.proc = spawn(bin, args, { cwd: opts.cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      this.proc.stdout.setEncoding("utf8");
      this.proc.stdout.on("data", (c: string) => this.onData(c));
      this.proc.stderr.setEncoding("utf8");
      this.proc.stderr.on("data", (c: string) => this.emit({ type: "stderr", text: c }));
      this.proc.on("error", (e) => this.emit({ type: "stderr", text: e.message }));
      this.proc.on("exit", (code) => this.emit({ type: "exit", code }));
      if (opts.prompt || opts.attachments?.length) this.send(opts.prompt ?? "", opts.attachments);
    });
  }

  get pid(): number | undefined {
    return this.proc?.pid;
  }

  on(listener: (ev: ChatStreamEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(ev: ChatStreamEvent) {
    for (const l of this.listeners) l(ev);
  }

  send(text: string, attachments: ChatAttachment[] = []): void {
    if (!this.proc || this.proc.exitCode !== null) return;
    // Plain string for text-only turns; Messages-API content blocks when images are attached.
    const content = attachments.length
      ? [
          ...attachments.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } })),
          ...(text ? [{ type: "text", text }] : []),
        ]
      : text;
    this.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content }, parent_tool_use_id: null }) + "\n");
  }

  private permissionInputs = new Map<string, unknown>();

  answerPermission(requestId: string, decision: "allow" | "deny", message?: string): void {
    if (!this.proc || this.proc.exitCode !== null) return;
    const input = this.permissionInputs.get(requestId);
    this.permissionInputs.delete(requestId);
    const response =
      decision === "allow" ? { behavior: "allow", updatedInput: input ?? {} } : { behavior: "deny", message: message || "The user denied this in Agenters." };
    this.proc.stdin.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } }) + "\n");
  }

  interrupt(): void {
    if (this.proc?.pid) platform.interrupt(this.proc.pid);
  }

  close(): void {
    if (!this.proc || this.proc.exitCode !== null) return;
    this.proc.stdin.end();
    const p = this.proc;
    setTimeout(() => p.exitCode === null && p.kill(), 5000).unref();
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      if (!line.trim()) continue;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      this.handle(o);
    }
  }

  private handle(o: Record<string, unknown>) {
    switch (o.type) {
      case "system":
        if (o.subtype === "init" && typeof o.session_id === "string") {
          this.sessionId = o.session_id;
          if (!this.announced) {
            this.announced = true;
            this.emit({ type: "started", sessionId: o.session_id, model: o.model as string | undefined, cwd: o.cwd as string | undefined, tools: o.tools as string[] | undefined, slashCommands: strings(o.slash_commands), skills: strings(o.skills) });
          }
        }
        break;
      case "control_request": {
        const req = o.request as { subtype?: string; tool_name?: string; input?: unknown; description?: string } | undefined;
        if (req?.subtype !== "can_use_tool" || typeof o.request_id !== "string") break;
        const tool = req.tool_name ?? "tool";
        const input = req.input && typeof req.input === "object" ? (req.input as Record<string, unknown>) : {};
        this.permissionInputs.set(o.request_id, input);
        this.emit({ type: "permission", requestId: o.request_id, tool, summary: summarizeTool(tool, input), input });
        break;
      }
      case "stream_event": {
        const ev = o.event as { type?: string; message?: { id?: string }; delta?: { type?: string; text?: string } } | undefined;
        if (o.parent_tool_use_id) break; // subagent internals
        if (ev?.type === "message_start" && ev.message?.id) this.apiMessageId = ev.message.id;
        if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text)
          this.emit({ type: "delta", messageId: this.apiMessageId, text: ev.delta.text });
        break;
      }
      case "assistant":
      case "user": {
        const msg = o.message as { content?: unknown; model?: string } | undefined;
        const blocks = toBlocks(msg?.content);
        if (!blocks.length) break;
        this.emit({
          type: "message",
          message: { id: String(o.uuid ?? Math.random()), role: o.type, ts: new Date().toISOString(), blocks, sidechain: !!o.parent_tool_use_id || undefined, model: msg?.model },
        });
        break;
      }
      case "result":
        this.emit({
          type: "turn_end",
          ok: o.is_error !== true && o.subtype === "success",
          error: Array.isArray(o.errors) ? (o.errors as string[]).join("; ") : o.is_error ? String(o.result ?? o.subtype) : undefined,
          costUsd: typeof o.total_cost_usd === "number" ? o.total_cost_usd : undefined,
          durationMs: typeof o.duration_ms === "number" ? o.duration_ms : undefined,
        });
        break;
    }
  }
}

export const claudeChat: ChatCapability = {
  available() {
    const bin = findClaude();
    return bin ? { ok: true, command: bin } : { ok: false, reason: "Claude Code (`claude`) was not found. Install it or set AGENTERS_CLAUDE_BIN." };
  },
  start(opts) {
    const bin = findClaude();
    if (!bin) throw new Error("Claude Code (`claude`) was not found");
    return new ClaudeChatRun(bin, opts);
  },
};
