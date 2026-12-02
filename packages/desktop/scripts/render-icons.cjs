// Renders the app icon and tray template icons from the hub logo SVGs in assets/.
//   pnpm --filter @agenters/desktop icons      (runs this with Electron; output is committed)
// assets/logo-app.svg  → assets/icon.png (1024, macOS-style dark tile; electron-builder makes .icns/.ico)
// assets/logo-tray.svg → assets/trayTemplate.png (18) and trayTemplate@2x.png (36), black on clear (the hole in the
//   centre is drawn white and keyed out below, so the template stays a single colour with a transparent hole)
const { app, BrowserWindow, nativeImage } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const assets = path.resolve(__dirname, "..", "assets");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agenters-icons-"));
const svg = (f, size) => fs.readFileSync(path.join(assets, f), "utf8").replace("<svg ", `<svg width="${size}" height="${size}" `);

let win;
async function render(html, size) {
  win ??= new BrowserWindow({ show: false, width: 1024, height: 1024, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  win.setContentSize(size, size);
  const file = path.join(tmp, `page-${size}.html`);
  fs.writeFileSync(file, `<html><body style="margin:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden">${html}</body></html>`);
  await win.loadFile(file);
  await new Promise((r) => setTimeout(r, 500));
  return win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    // Apple icon grid: 824px tile centred in 1024 (~185px corner radius), mark ~500px.
    const icon = await render(
      `<div style="position:absolute;left:100px;top:100px;width:824px;height:824px;border-radius:185px;background:linear-gradient(160deg,#2a2a27 0%,#141413 70%);box-shadow:inset 0 0 0 2px rgba(255,255,255,0.06)"></div>
       <div style="position:absolute;left:262px;top:262px">${svg("logo-app.svg", 500)}</div>`,
      1024,
    );
    // capturePage returns device pixels (2x on Retina); normalise to 1024.
    fs.writeFileSync(path.join(assets, "icon.png"), icon.resize({ width: 1024, height: 1024, quality: "best" }).toPNG());
    // Tray: draw big and scale down (tiny offscreen windows don't render reliably).
    const raw = (await render(`<div style="position:absolute;left:8px;top:8px">${svg("logo-tray.svg", 496)}</div>`, 512)).resize({ width: 512, height: 512, quality: "best" });
    // Template images use alpha only: make black → opaque, white/clear → transparent.
    const px = raw.toBitmap(); // BGRA
    for (let i = 0; i < px.length; i += 4) {
      const lum = (px[i] + px[i + 1] + px[i + 2]) / 3;
      const a = Math.round((px[i + 3] * (255 - lum)) / 255);
      px[i] = px[i + 1] = px[i + 2] = 0;
      px[i + 3] = a;
    }
    const big = nativeImage.createFromBitmap(px, { width: 512, height: 512 });
    fs.writeFileSync(path.join(assets, "trayTemplate.png"), big.resize({ width: 18, height: 18, quality: "best" }).toPNG());
    fs.writeFileSync(path.join(assets, "trayTemplate@2x.png"), big.resize({ width: 36, height: 36, quality: "best" }).toPNG());
    console.log(`icons written to ${assets}`);
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    app.quit();
  }
});
