import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store, agentersPaths, ensureConfig, loadAdapters } from "@agenters/core";
import { BUILTIN_ADAPTERS } from "./builtins.js";
import { createDaemon } from "./server.js";

export * from "./server.js";
export * from "./approvals.js";
export { BUILTIN_ADAPTERS } from "./builtins.js";

/** packages/ui/dist when running from the monorepo. */
export function defaultUiDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [process.env.AGENTERS_UI_DIR, path.resolve(here, "../../ui/dist"), path.resolve(here, "../ui")].filter(Boolean) as string[];
  return candidates.find((d) => fs.existsSync(path.join(d, "index.html")));
}

/**
 * Keep ~/.agenters/hooks/agenters-hook.cjs in sync with the version this build ships, so upgrading
 * Agenters never leaves an old hook running. Only touches the file when hooks are installed.
 */
export function refreshHookScript(source: string, log: (m: string) => void = () => {}): boolean {
  const dest = agentersPaths().hookScript;
  try {
    if (!fs.existsSync(dest) || !fs.existsSync(source)) return false;
    const next = fs.readFileSync(source);
    if (next.equals(fs.readFileSync(dest))) return false;
    fs.writeFileSync(`${dest}.tmp`, next);
    fs.renameSync(`${dest}.tmp`, dest);
    log(`updated hook script at ${dest}`);
    return true;
  } catch (e) {
    log(`could not refresh hook script: ${(e as Error).message}`);
    return false;
  }
}

export interface StartOptions {
  /** Hook script shipped with this build; copied over an older installed one. */
  hookScriptSource?: string;
  port?: number;
  uiDir?: string;
  log?: (msg: string) => void;
}

/** Start the daemon on 127.0.0.1 using ~/.agenters/config.json and the default DB location. */
export async function startDaemon(opts: StartOptions = {}) {
  const paths = agentersPaths();
  const config = ensureConfig(paths.configFile);
  const store = new Store(paths.dbFile);
  const log = opts.log ?? ((m: string) => process.stderr.write(`[agenters] ${m}\n`));
  const adapters = await loadAdapters(BUILTIN_ADAPTERS, config.plugins, log);
  if (opts.hookScriptSource) refreshHookScript(opts.hookScriptSource, log);
  const daemon = createDaemon({ store, config, adapters, uiDir: opts.uiDir ?? defaultUiDir(), configFile: paths.configFile, log });
  let port: number;
  try {
    port = await daemon.listen(opts.port ?? config.port);
  } catch (e) {
    store.close();
    if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") throw new Error(`port ${opts.port ?? config.port} is in use (is another Agenters daemon running? try \`agenters status\`)`);
    throw e;
  }
  fs.mkdirSync(path.dirname(paths.pidFile), { recursive: true });
  fs.writeFileSync(paths.pidFile, String(process.pid));
  return {
    port,
    url: `http://127.0.0.1:${port}/`,
    token: config.token,
    daemon,
    store,
    async stop() {
      await daemon.close();
      store.close();
      try {
        if (fs.readFileSync(paths.pidFile, "utf8") === String(process.pid)) fs.unlinkSync(paths.pidFile);
      } catch {
        /* already gone */
      }
    },
  };
}
