import { contextBridge, ipcRenderer } from "electron";
import type { PanelBridge } from "@agenters/shared";

const bridge: PanelBridge = {
  onState: (cb) => void ipcRenderer.on("panel:state", (_e, s) => cb(s)),
  setHeight: (h) => ipcRenderer.send("panel:height", h),
  open: (sessionId) => ipcRenderer.send("panel:open", sessionId),
  newChat: () => ipcRenderer.send("panel:new"),
  refreshUsage: () => ipcRenderer.send("panel:refresh"),
  settings: () => ipcRenderer.send("panel:settings"),
  quit: () => ipcRenderer.send("panel:quit"),
};
contextBridge.exposeInMainWorld("panel", bridge);
