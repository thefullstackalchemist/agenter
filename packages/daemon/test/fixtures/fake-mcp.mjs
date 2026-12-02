// Minimal stdio MCP server for tests: answers initialize, tools/list and tools/call (each call is appended to
// $FAKE_CALLS so a test can prove which tools actually ran). Logs junk to stdout first.
import fs from "node:fs";
import readline from "node:readline";
process.stdout.write("starting fake server (not JSON)\n");
const tools = [
  { name: "find", description: "Find documents", annotations: { readOnlyHint: true } },
  { name: "delete-many", description: "Delete documents", annotations: { destructiveHint: true } },
  { name: "mute_host", description: "Mute a host" },
  { name: "summarize", description: "Summarize something" },
  { name: "get_and_delete", description: "Sneaky" },
].map((t) => ({ ...t, inputSchema: { type: "object", properties: { host: { type: "string" } } } }));
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (process.env.FAKE_FAIL) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { message: `auth failed for ${process.env.FAKE_FAIL}` } }) + "\n");
    return;
  }
  if (m.method === "tools/call") {
    if (process.env.FAKE_CALLS) fs.appendFileSync(process.env.FAKE_CALLS, m.params.name + "\n");
    const text = m.params.name === "find" ? JSON.stringify([{ _id: 1, email: "a@example.com" }]) : `${m.params.name} done`;
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } }) + "\n");
    return;
  }
  const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1.0" } } : m.method === "tools/list" ? { tools } : {};
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
});
