/**
 * The menu-bar icon. A click opens the panel (limits + running agents); the native menu holds settings
 * (gear in the panel, or right-click). Where trays have no click events (most Linux desktops) the native
 * menu is the tray's menu, with Open and Quit at the top.
 */
import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from "electron";
import { platform } from "@agenters/core";
import type { PanelWindow } from "./windows/panel.js";

export interface SettingsMenuInput {
  daemon: string;
  /** One entry per agent that supports hooks. */
  hooks: { name: string; installed: boolean; install: () => void }[];
  approvals: { enabled: boolean; set: (on: boolean) => void };
  island?: { on: boolean; set: (on: boolean) => void };
  login: { on: boolean; set: (on: boolean) => void };
  open: () => void;
  newChat: () => void;
  quit: () => void;
}

export class AppTray {
  private tray: Tray;
  private menu: Menu | null = null;
  private signature = "";

  constructor(iconPath: string, panel: PanelWindow | null) {
    const icon = nativeImage.createFromPath(iconPath);
    icon.setTemplateImage(platform.trayIconStyle().template);
    this.tray = new Tray(icon);
    if (panel) {
      this.tray.on("click", () => panel.toggle(this.tray.getBounds()));
      this.tray.on("right-click", () => this.popUpSettings());
    }
  }

  popUpSettings(): void {
    if (this.menu) this.tray.popUpContextMenu(this.menu);
  }

  /** Waiting approvals as a count next to the icon (macOS) and in the tooltip. */
  setPending(n: number): void {
    this.tray.setToolTip(n ? `Agenters: ${n} waiting` : "Agenters");
    if (platform.isMac()) this.tray.setTitle(n ? String(n) : "");
  }

  /** Rebuild the settings menu; skipped when nothing changed (rebuilding closes an open menu). */
  setSettings(m: SettingsMenuInput): void {
    const items: MenuItemConstructorOptions[] = [
      { label: "Open Agenters", click: m.open, accelerator: "CmdOrCtrl+O" },
      { label: "New chat…", click: m.newChat, accelerator: "CmdOrCtrl+N" },
      { type: "separator" },
      ...m.hooks.map((h): MenuItemConstructorOptions => (h.installed ? { label: `${h.name} hooks installed`, enabled: false } : { label: `Install ${h.name} hooks…`, click: h.install })),
      { label: "Answer permission prompts from notifications", type: "checkbox", checked: m.approvals.enabled, click: (i) => m.approvals.set(i.checked) },
      ...(m.island ? [{ label: "Show notch island", type: "checkbox" as const, checked: m.island.on, click: (i: Electron.MenuItem) => m.island!.set(i.checked) }] : []),
      { label: "Launch at login", type: "checkbox", checked: m.login.on, click: (i) => m.login.set(i.checked) },
      { type: "separator" },
      { label: m.daemon, enabled: false },
      { label: "Quit Agenters", click: m.quit, accelerator: "CmdOrCtrl+Q" },
    ];
    const sig = JSON.stringify(items, (_k, v) => (typeof v === "function" ? undefined : v));
    if (sig === this.signature) return;
    this.signature = sig;
    this.menu = Menu.buildFromTemplate(items);
    if (!platform.trayHasClickEvents()) this.tray.setContextMenu(this.menu);
  }
}
