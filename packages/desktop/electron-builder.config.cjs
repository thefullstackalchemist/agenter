/**
 * electron-builder config. Signing and notarization are driven by env vars (see README):
 *   CSC_LINK / CSC_KEY_PASSWORD   Developer ID Application certificate (.p12, base64 or path)
 *   APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID   notarization (Apple ID flow), or
 *   APPLE_API_KEY / APPLE_API_KEY_ID / APPLE_API_ISSUER      notarization (App Store Connect API key)
 * With none set, you get an unsigned dev build (set CSC_IDENTITY_AUTO_DISCOVERY=false to skip keychain lookup).
 */
const notarize = !!(process.env.APPLE_TEAM_ID && (process.env.APPLE_ID || process.env.APPLE_API_KEY));

module.exports = {
  appId: "dev.agenters.app",
  productName: "Agenters",
  copyright: "Copyright © 2026 Agenters contributors. MIT License.",
  directories: { output: "release", buildResources: "build" },
  files: ["dist/**/*", "package.json", "!dist/**/*.map"],
  extraResources: [
    { from: "../ui/dist", to: "ui" },
    { from: "dist/hook", to: "hook" },
    { from: "assets", to: "assets", filter: ["trayTemplate*.png"] },
  ],
  // electron-builder's own rebuild can skip better-sqlite3 when it thinks it's already built (e.g. after
  // scripts/dist.mjs restored the Node build), which ships a Node-ABI binary that the app can't load.
  // So force a rebuild for Electron and the exact arch before each pack; dist.mjs restores Node afterwards.
  npmRebuild: false,
  beforePack: async (ctx) => {
    const { Arch } = require("builder-util");
    const { execFileSync } = require("node:child_process");
    const path = require("node:path");
    const sqliteDir = path.dirname(require.resolve("better-sqlite3/package.json"));
    const electron = require("electron/package.json").version;
    console.log(`  • better-sqlite3 → Electron ${electron} ${Arch[ctx.arch]}`);
    execFileSync("npx", ["prebuild-install", "--runtime", "electron", "--target", electron, "--arch", Arch[ctx.arch], "--force"], { cwd: sqliteDir, stdio: "inherit" });
  },
  // Without a Developer ID certificate, sign the whole app ad hoc. An unsigned bundle downloaded on another
  // Mac is reported as "damaged"; signed ad hoc it gets the usual "unidentified developer" prompt instead.
  // With a certificate, electron-builder signs it properly after this and replaces the ad-hoc signature.
  afterPack: async (ctx) => {
    if (ctx.electronPlatformName !== "darwin" || process.env.CSC_LINK) return;
    const { execFileSync } = require("node:child_process");
    const app = require("node:path").join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  },
  asarUnpack: ["**/node_modules/better-sqlite3/**"],
  mac: {
    target: [{ target: "dmg", arch: ["arm64", "x64"] }],
    category: "public.app-category.developer-tools",
    icon: "assets/icon.png",
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: "build/entitlements.mac.plist",
    entitlementsInherit: "build/entitlements.mac.plist",
    notarize,
    extendInfo: {
      LSUIElement: true, // menu-bar app: no Dock icon until a window opens
      NSUserNotificationAlertStyle: "alert", // keep Approve/Deny buttons on screen
    },
  },
  dmg: { title: "Agenters ${version}", artifactName: "${productName}-${version}-${arch}.${ext}" },
};
