// Runs the daemon inside an Electron utilityProcess (packaged app) or plain Node (dev).
import { startDaemon } from "@agenters/daemon";

const d = await startDaemon({ uiDir: process.env.AGENTERS_UI_DIR, hookScriptSource: process.env.AGENTERS_HOOK_SOURCE });
process.stdout.write(`agenters daemon listening on ${d.url}\n`);
const stop = async () => {
  await d.stop();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
