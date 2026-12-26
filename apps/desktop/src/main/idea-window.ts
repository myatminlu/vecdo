import { join } from 'node:path'
import { BrowserWindow, globalShortcut, ipcMain, screen } from 'electron'
import { type IdeaKey, ideaBoxOn, isIdeaKey } from '../shared/idea-key.ts'
import { offerSpelling } from './spelling.ts'

// The box that keeps an idea from any app (shared/idea-key.ts): a small window over the others, also over one that
// fills the screen, like a video. On a Mac it is a panel, which takes the keys without bringing Vecdo in front, so that
// the user is back where they were once it is gone. It loads the page of the app, which shows only the box in it.

let box: BrowserWindow | null = null
let registered: IdeaKey = null

/** Registers the key with the system, instead of the one before. `false`: another app has it, or it is no such key. */
function takeKey(key: unknown, colour: () => string): boolean {
  if (registered) globalShortcut.unregister(registered)
  registered = null
  if (key === null) return true
  if (!isIdeaKey(key)) return false
  try {
    if (!globalShortcut.register(key, () => toggle(colour))) return false
  } catch {
    return false
  }
  registered = key
  return true
}

function toggle(colour: () => string): void {
  // Pressed again in the box, it closes like with Escape, which keeps what is written.
  if (box?.isVisible() && box.isFocused()) {
    box.webContents.send('vecdo:idea-close')
    return
  }
  const window = box ?? create(colour)
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  if (!window.isVisible()) window.setBounds(ideaBoxOn(workArea))
  window.show()
  window.focus()
  window.webContents.send('vecdo:idea-open')
}

function create(colour: () => string): BrowserWindow {
  const window = new BrowserWindow({
    ...{ width: 720, height: 420, show: false, frame: false, resizable: false, minimizable: false, maximizable: false },
    ...{
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: 'Keep an idea',
      backgroundColor: colour(),
    },
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  window.setAlwaysOnTop(true, 'floating')
  // Over a video that fills the screen too, without Vecdo leaving the Dock meanwhile.
  if (process.platform === 'darwin')
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  offerSpelling(window)
  window.on('closed', () => {
    box = null
  })
  // An empty box helps nobody: the key makes a new one.
  window.webContents.on('render-process-gone', () => window.destroy())
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}?view=idea`)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'), { query: { view: 'idea' } })
  box = window
  return window
}

/** Hears the window of the app, which keeps the key that the user chose and says it each time it starts. */
export function serveIdeaWindow(colour: () => string): void {
  ipcMain.handle('vecdo:idea-key', (_, key: unknown) => takeKey(key, colour))
  ipcMain.on('vecdo:idea-hide', () => box?.hide())
}

/** Whether a window is the box, which is not the window of the app. */
export const isIdeaWindow = (window: BrowserWindow) => window === box

/** Without the window of the app the box and its key go too, so that the app can end. */
export function endIdeaWindow(): void {
  if (registered) globalShortcut.unregister(registered)
  registered = null
  box?.destroy()
}
