#!/usr/bin/env node
// Stand-in for `claude` in stream-json mode, replaying what Claude Code 2.1 sends for permission modes:
// the mode in the init message, `set_permission_mode` answered with a control_response plus a status message.
import readline from "node:readline";
const MODES = ["acceptEdits", "auto", "bypassPermissions", "default", "dontAsk", "plan"];
const i = process.argv.indexOf("--permission-mode");
// The command-line flag's choices differ from the control request's: "manual", not "default".
const FLAG_CHOICES = ["acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan"];
if (i > 0 && !FLAG_CHOICES.includes(process.argv[i + 1])) {
  process.stderr.write(`error: option '--permission-mode <mode>' argument '${process.argv[i + 1]}' is invalid.\n`);
  process.exit(1);
}
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
out({ type: "system", subtype: "init", session_id: "s1", cwd: process.cwd(), permissionMode: i > 0 ? process.argv[i + 1] : "default", args: process.argv.slice(2) });
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type !== "control_request" || m.request?.subtype !== "set_permission_mode") return;
  if (!MODES.includes(m.request.mode)) return out({ type: "control_response", response: { subtype: "error", request_id: m.request_id, error: `Cannot set permission mode: must be one of ${MODES.join(", ")}` } });
  out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: { mode: m.request.mode } } });
  out({ type: "system", subtype: "status", status: null, permissionMode: m.request.mode });
});
