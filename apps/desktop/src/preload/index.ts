import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from 'electron'
import type { Bridge } from '../shared/bridge.ts'
import type { BrowserState, PressedKey } from '../shared/browser.ts'
import type { NoteResponse } from '../shared/notes.ts'
import { homeOf } from '../shared/paths.ts'
import type { UpdateStatus } from '../shared/updates.ts'

// The only things the window gets from the app. It has no Node.js and no Electron of its own.
const bridge: Bridge = {
  engine: (restart) => ipcRenderer.invoke('vecdo:engine', restart === true),
  device: {
    own: () => ipcRenderer.invoke('vecdo:device'),
    prove: (challenge) => ipcRenderer.invoke('vecdo:device-prove', challenge),
    sign: (at, method, params) => ipcRenderer.invoke('vecdo:device-sign', at, method, params),
    note: (what) => ipcRenderer.invoke('vecdo:device-note', what),
  },
  pickFolder: () => ipcRenderer.invoke('vecdo:pick-folder'),
  pickFile: (extensions) => ipcRenderer.invoke('vecdo:pick-file', extensions),
  newFolder: () => ipcRenderer.invoke('vecdo:new-folder'),
  pickProgram: (title) => ipcRenderer.invoke('vecdo:pick-program', title),
  open: (url) => ipcRenderer.invoke('vecdo:open', url),
  openFile: (name, data) => ipcRenderer.invoke('vecdo:open-file', name, data),
  opener: (name) => ipcRenderer.invoke('vecdo:opener', name),
  saveFile: (name, data, options) => ipcRenderer.invoke('vecdo:save-file', name, data, options?.onlyMe === true),
  reveal: (path) => ipcRenderer.invoke('vecdo:reveal', path),
  copySecret: (value) => ipcRenderer.invoke('vecdo:copy-secret', value),
  clipboardText: () => ipcRenderer.invoke('vecdo:clipboard-text'),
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
  onFront: (listener) => {
    const heard = (_: IpcRendererEvent, front: boolean) => listener(front)
    ipcRenderer.on('vecdo:front', heard)
    void ipcRenderer.invoke('vecdo:front').then(listener)
    return () => ipcRenderer.off('vecdo:front', heard)
  },
  lidAwake: (on) => ipcRenderer.invoke('vecdo:lid-awake', on),
  startAtLogin: (on) => ipcRenderer.invoke('vecdo:start-at-login', on),
  theme: (choice) => ipcRenderer.send('vecdo:theme', choice),
  keepKeyboard: (on) => ipcRenderer.send('vecdo:keep-keyboard', on),
  idea: {
    key: (key) => ipcRenderer.invoke('vecdo:idea-key', key),
    hide: () => ipcRenderer.send('vecdo:idea-hide'),
    onOpen: (listener) => {
      ipcRenderer.on('vecdo:idea-open', listener)
      return () => ipcRenderer.off('vecdo:idea-open', listener)
    },
    onClose: (listener) => {
      ipcRenderer.on('vecdo:idea-close', listener)
      return () => ipcRenderer.off('vecdo:idea-close', listener)
    },
  },
  browser: {
    go: (tab, url) => ipcRenderer.send('vecdo:browser-go', tab, url),
    act: (tab, action) => ipcRenderer.send('vecdo:browser-act', tab, action),
    focus: (tab) => ipcRenderer.send('vecdo:browser-focus', tab),
    place: (tab, bounds) => ipcRenderer.send('vecdo:browser-place', tab, bounds),
    state: (tab) => ipcRenderer.invoke('vecdo:browser-state', tab),
    still: (tab) => ipcRenderer.invoke('vecdo:browser-still', tab),
    openOutside: (tab) => ipcRenderer.send('vecdo:browser-outside', tab),
    close: (tab) => ipcRenderer.send('vecdo:browser-close', tab),
    keep: (tabs) => ipcRenderer.send('vecdo:browser-keep', tabs),
    atWork: (tabs) => ipcRenderer.send('vecdo:browser-work', tabs),
    clear: () => ipcRenderer.invoke('vecdo:browser-clear'),
    run: (tab, command) => ipcRenderer.invoke('vecdo:browser-run', tab, command),
    imports: {
      available: process.platform === 'darwin',
      profiles: () => ipcRenderer.invoke('vecdo:import-profiles'),
      sites: (profile) => ipcRenderer.invoke('vecdo:import-sites', profile),
      run: (profile, sites) => ipcRenderer.invoke('vecdo:import-run', profile, sites),
      imported: () => ipcRenderer.invoke('vecdo:import-list'),
      remove: (site) => ipcRenderer.invoke('vecdo:import-remove', site),
    },
    onState: (listener) => {
      const heard = (_: IpcRendererEvent, tab: string, state: BrowserState) => listener(tab, state)
      ipcRenderer.on('vecdo:browser-state', heard)
      return () => ipcRenderer.off('vecdo:browser-state', heard)
    },
    onOpened: (listener) => {
      const heard = (_: IpcRendererEvent, opener: string, tab: string, front: boolean) => listener(opener, tab, front)
      ipcRenderer.on('vecdo:browser-opened', heard)
      return () => ipcRenderer.off('vecdo:browser-opened', heard)
    },
    onClosed: (listener) => {
      const heard = (_: IpcRendererEvent, tab: string) => listener(tab)
      ipcRenderer.on('vecdo:browser-closed', heard)
      return () => ipcRenderer.off('vecdo:browser-closed', heard)
    },
    onKey: (listener) => {
      const heard = (_: IpcRendererEvent, press: PressedKey) => listener(press)
      ipcRenderer.on('vecdo:browser-key', heard)
      return () => ipcRenderer.off('vecdo:browser-key', heard)
    },
    focusWindow: () => ipcRenderer.send('vecdo:focus-window'),
    pageEscape: (token) => ipcRenderer.send('vecdo:page-escape', token),
  },
  voice: {
    key: () => ipcRenderer.invoke('vecdo:voice-key'),
    setKey: (key) => ipcRenderer.invoke('vecdo:voice-set-key', key),
    lendKey: () => ipcRenderer.invoke('vecdo:voice-lend-key'),
    microphone: () => ipcRenderer.invoke('vecdo:voice-microphone'),
    microphoneSettings: () => ipcRenderer.send('vecdo:voice-microphone-settings'),
    onAway: (listener) => {
      const heard = () => listener()
      ipcRenderer.on('vecdo:voice-away', heard)
      return () => ipcRenderer.off('vecdo:voice-away', heard)
    },
    spelling: (on) => ipcRenderer.send('vecdo:spelling', on),
  },
  updates: {
    status: () => ipcRenderer.invoke('vecdo:update-status'),
    onStatus: (listener) => {
      const heard = (_: IpcRendererEvent, status: UpdateStatus) => listener(status)
      ipcRenderer.on('vecdo:update-status', heard)
      return () => ipcRenderer.off('vecdo:update-status', heard)
    },
    check: () => ipcRenderer.send('vecdo:update-check'),
    auto: (on) => ipcRenderer.send('vecdo:update-auto', on),
    restart: (when) => ipcRenderer.invoke('vecdo:update-restart', when),
    closeNote: () => ipcRenderer.send('vecdo:update-close-note'),
  },
  platform: process.platform,
  home: homeOf(process.platform, process.env),
}

contextBridge.exposeInMainWorld('vecdo', bridge)
