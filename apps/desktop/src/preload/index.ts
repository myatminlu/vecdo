import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from 'electron'
import type { Bridge } from '../shared/bridge.ts'
import type { NoteResponse } from '../shared/notes.ts'

// The only things the window gets from the app. It has no Node.js and no Electron of its own.
const bridge: Bridge = {
  engine: (restart) => ipcRenderer.invoke('vecdo:engine', restart === true),
  pickFolder: () => ipcRenderer.invoke('vecdo:pick-folder'),
  newFolder: () => ipcRenderer.invoke('vecdo:new-folder'),
  pickProgram: (title) => ipcRenderer.invoke('vecdo:pick-program', title),
  open: (url) => ipcRenderer.invoke('vecdo:open', url),
  openFile: (name, data) => ipcRenderer.invoke('vecdo:open-file', name, data),
  saveFile: (name, data) => ipcRenderer.invoke('vecdo:save-file', name, data),
  reveal: (path) => ipcRenderer.invoke('vecdo:reveal', path),
  page: (html) => ipcRenderer.invoke('vecdo:page', html),
  file: (mediaType, data) => ipcRenderer.invoke('vecdo:file', mediaType, data),
  pathOf: (file) => webUtils.getPathForFile(file),
  notify: (note) => ipcRenderer.send('vecdo:notify', note),
  unnotify: (id) => ipcRenderer.send('vecdo:unnotify', id),
  badge: (count) => ipcRenderer.send('vecdo:badge', count),
  onNote: (listener) => {
    const heard = (_: IpcRendererEvent, response: NoteResponse) => listener(response)
    ipcRenderer.on('vecdo:note', heard)
    return () => ipcRenderer.off('vecdo:note', heard)
  },
  lidAwake: (on) => ipcRenderer.invoke('vecdo:lid-awake', on),
  platform: process.platform,
  home: process.env.HOME ?? null,
}

contextBridge.exposeInMainWorld('vecdo', bridge)
