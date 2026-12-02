/**
 * Menu-bar panel: what opens when you click the tray icon (plan limits, agents running now, Open /
 * Settings / Quit). Hides when it loses focus, like a native menu-bar popover. The page is built by the
 * UI package (packages/ui/panel.html).
 */
import { BrowserWindow, ipcMain, screen, type Rectangle } from "electron";
import path from "node:path";
import type { DesktopState } from "@agenters/shared";

const WIDTH = 340;
const MAX_HEIGHT = 640;
/** A click on the tray icon while the panel is open first blurs (hides) it; don't reopen on that click. */
const REOPEN_GUARD_MS = 250;

export class PanelWindow {
  private win: BrowserWindow | null = null;
  private state: DesktopState | null = null;
  private ready = false;
  private anchor: Rectangle | null = null;
  private height = 360;
  private hiddenAt = 0;

  constructor(
    private files: { uiDir: string; preload: string },
    private handlers: { open: (sessionId?: string, route?: string) => void; quit: () => void; refreshUsage: () => void; settings: () => void; shown: () => void },
  ) {
    ipcMain.on("panel:height", (_e, h: number) => {
      this.height = Math.max(120, Math.min(MAX_HEIGHT, Math.ceil(h)));
      this.place();
    });
    const hideThen = (fn: () => void) => () => (this.hide(), fn());
    ipcMain.on("panel:open", (_e, sessionId?: string) => hideThen(() => this.handlers.open(sessionId))());
    ipcMain.on("panel:new", hideThen(() => this.handlers.open(undefined, "/new")));
    ipcMain.on("panel:settings", hideThen(() => this.handlers.settings()));
    ipcMain.on("panel:quit", () => this.handlers.quit());
    ipcMain.on("panel:refresh", () => this.handlers.refreshUsage());
  }

  get visible(): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.isVisible();
  }

  toggle(anchor: Rectangle): void {
    if (this.visible) return this.hide();
    if (Date.now() - this.hiddenAt < REOPEN_GUARD_MS) return;
    this.anchor = anchor;
    this.create();
    this.place();
    if (this.ready) this.show();
  }

  hide(): void {
    if (!this.visible) return;
    this.hiddenAt = Date.now();
    this.win?.hide();
  }

  update(state: DesktopState): void {
    this.state = state;
    if (this.ready && this.state) this.win?.webContents.send("panel:state", this.state);
  }

  private show() {
    if (this.state) this.win?.webContents.send("panel:state", this.state);
    this.win?.show();
    this.win?.focus();
    this.handlers.shown();
  }

  private create() {
    if (this.win && !this.win.isDestroyed()) return;
    this.ready = false;
    this.win = new BrowserWindow({
      width: WIDTH,
      height: this.height,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: this.files.preload },
    });
    this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    this.win.on("blur", () => this.hide());
    this.win.on("closed", () => (this.win = null));
    void this.win.loadFile(path.join(this.files.uiDir, "panel.html")).then(() => {
      this.ready = true;
      this.show();
    });
  }

  /** Below the tray icon when the bar is at the top (macOS, most Linux), above it when at the bottom (Windows). */
  private place() {
    if (!this.win || this.win.isDestroyed() || !this.anchor) return;
    const a = this.anchor;
    const d = screen.getDisplayMatching(a).workArea;
    const h = Math.min(this.height, d.height - 16);
    const x = Math.round(Math.min(Math.max(a.x + a.width / 2 - WIDTH / 2, d.x + 8), d.x + d.width - WIDTH - 8));
    const atTop = a.y < d.y + d.height / 2;
    const y = atTop ? Math.max(a.y + a.height + 4, d.y + 4) : Math.min(a.y - h - 4, d.y + d.height - h - 4);
    this.win.setBounds({ x, y, width: WIDTH, height: h });
  }
}
