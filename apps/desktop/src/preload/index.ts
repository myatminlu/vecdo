import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../shared/bridge.ts'

// The only things the window gets from the app. It has no Node.js and no Electron of its own.
const bridge: Bridge = {
  engine: () => ipcRenderer.invoke('vecdo:engine'),
  pickFolder: () => ipcRenderer.invoke('vecdo:pick-folder'),
  newFolder: () => ipcRenderer.invoke('vecdo:new-folder'),
  pickProgram: (title) => ipcRenderer.invoke('vecdo:pick-program', title),
  open: (url) => ipcRenderer.invoke('vecdo:open', url),
  platform: process.platform,
  home: process.env.HOME ?? null,
}

contextBridge.exposeInMainWorld('vecdo', bridge)
