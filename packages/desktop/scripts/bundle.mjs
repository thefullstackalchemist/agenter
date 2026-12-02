// Bundle the Electron main process and the daemon entry into dist/ as ESM.
// Workspace packages are inlined; better-sqlite3 (native) and electron stay external.
import { build } from "esbuild";
import fs from "node:fs";

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: ["electron", "better-sqlite3"],
  sourcemap: true,
  logLevel: "info",
  // Allow bundled CJS deps to call require() inside an ESM bundle.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
};
fs.rmSync("dist", { recursive: true, force: true }); // no stale files from older builds
await build({ ...common, entryPoints: ["src/main.ts"], outfile: "dist/main.mjs" });
await build({ ...common, entryPoints: ["src/daemon-entry.ts"], outfile: "dist/daemon.mjs" });
await build({ ...common, format: "cjs", banner: undefined, entryPoints: ["src/preload.ts"], outfile: "dist/preload.cjs" });
await build({ ...common, format: "cjs", banner: undefined, entryPoints: ["src/preload-island.ts"], outfile: "dist/preload-island.cjs" });
await build({ ...common, format: "cjs", banner: undefined, entryPoints: ["src/preload-panel.ts"], outfile: "dist/preload-panel.cjs" });
// The island and menu-bar panel pages are built by the UI package (packages/ui/island.html, panel.html).
// The hook script must exist as a standalone file; it is copied to ~/.agenters/hooks on install.
fs.mkdirSync("dist/hook", { recursive: true });
fs.copyFileSync("../core/hook/agenters-hook.cjs", "dist/hook/agenters-hook.cjs");
