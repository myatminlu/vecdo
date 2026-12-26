// First of all: no signal opens a debugger in the app, which holds the key of the engine.
import '@vecdo/engine/no-debugger-signal'
// Then: a build for the test of updates has a data folder of its own.
import './test-home.ts'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, normalize } from 'node:path'
import { EngineNotStarted, OtherVersion, openEngine, readInfo } from '@vecdo/engine/launch'
import { execFile, execFileSync } from '@vecdo/engine/processes'
import { BrowserCommand } from '@vecdo/protocol'
import {
  app,
  autoUpdater,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  Notification,
  nativeTheme,
  powerMonitor,
  protocol,
  shell,
} from 'electron'
import { BUTTON_COLOURS, isThemeChoice, WINDOW_COLOURS } from '../shared/appearance.ts'
import type { Bridge } from '../shared/bridge.ts'
import { boundsOf, isAppKey, isBrowserAction, isBrowserTab, isEscapeKey } from '../shared/browser.ts'
import { appName, extensionOf, fileNameOf, OPENER_SCRIPT, opensSafely, shownPath } from '../shared/files.ts'
import type { Note } from '../shared/notes.ts'
import { PAGE_POLICY, PAGE_SCHEME, PAGES_KEPT, SHOWN_TYPES, withEscapeScript } from '../shared/page.ts'
import { lidAwakeScript, sleepDisabledIn } from '../shared/power.ts'
import { secretsOnClipboard } from '../shared/secrets.ts'
import type { RestartWhen } from '../shared/updates.ts'
import { ComesBack } from '../shared/window-back.ts'
import { runForAgent } from './agent-browser.ts'
import { Browsers, clearBrowsingData, keepBrowsingData, setUpBrowserSession, withPages } from './browser.ts'
import { ownSigner, serveDevice } from './device.ts'
import { engineGate } from './engine-gate.ts'
import { endIdeaWindow, isIdeaWindow, serveIdeaWindow } from './idea-window.ts'
import { canImport, importCookies, importedSites, importProfiles, importSites, removeImported } from './imports.ts'
import { keepKeyboard, startKeepingKeyboard, watchTyping } from './keyboard.ts'
import { systemNoteId } from './note-ids.ts'
import { artifactEscapeScript } from './page-scripts.ts'
import { offerSpelling, serveSpelling } from './spelling.ts'
import { setTrayWaiting, startTray, waitingDot } from './tray.ts'
import {
  checkForUpdate,
  closeUpdatedNote,
  lookForUpdates,
  onUpdateStatus,
  restartForUpdate,
  startUpdates,
  updateStatus,
} from './updates.ts'
import { closeMicrophone, guardMicrophone, serveVoice } from './voice.ts'

// The desktop app is one window. It is a client of the engine, like the terminal command, and both share one engine.

/** Around the PATH that the shell of the user prints, so that what its profile prints too is left out. */
const MARK = '__VECDO_PATH__'

/**
 * An app opened from the Dock or Finder gets the short PATH of macOS, without the Node.js, the package managers and the
 * CLIs of the user. The engine, the agents and the checks need them, so the app takes the PATH of the user's shell, and
 * else adds the usual folders.
 */
function takeShellPath(): void {
  try {
    const said = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`], {
      encoding: 'utf8',
      timeout: 5_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const path = said.split(MARK)[1]
    if (path) {
      process.env.PATH = path
      return
    }
  } catch {} // a profile that fails or hangs
  const usual = [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin']
  process.env.PATH = [process.env.PATH, ...usual].filter(Boolean).join(delimiter)
}

if (app.isPackaged && process.platform === 'darwin') takeShellPath()

/**
 * The Node.js that runs the engine: the one inside the app, so that a computer needs none of its own, or the one of this
 * computer while Vecdo is developed. Electron's own is another version. The agents and the checks still use the Node.js
 * of the user, from the PATH.
 */
const NODE = process.env.VECDO_NODE || insideApp() || 'node'

function insideApp(): string | null {
  if (!app.isPackaged) return null
  const node = join(process.resourcesPath, 'node', 'bin', process.platform === 'win32' ? 'node.exe' : 'node')
  return existsSync(node) ? node : null
}
/** To check a screen against the design: a picture of the window goes to this file, without showing it, and the app ends. */
const CAPTURE = process.env.VECDO_CAPTURE
/**
 * JavaScript that runs in the window before the picture, like clicks that open a menu. A promise it returns is waited
 * for, and words that it gives are printed, like what it measured.
 */
const CAPTURE_SCRIPT = process.env.VECDO_CAPTURE_SCRIPT
/** The folder that the dialog to open a folder answers during a capture, so that a capture can add a project. */
const CAPTURE_FOLDER = process.env.VECDO_CAPTURE_FOLDER
/** During a capture, what the dialog to open a file answers. */
const CAPTURE_FILE = process.env.VECDO_CAPTURE_FILE
/** How long a capture may take in all. */
const CAPTURE_LIMIT_MS = 60_000

/**
 * Whether this is Vecdo opened again on Windows while it runs: the one that runs brings its window to the front
 * (`second-instance` below), and this one leaves at once, before any of the app is set up. With app.exit, which says
 * nothing to the app: app.quit says before-quit, whose handler needs the app to be ready, and a tester got "A JavaScript
 * error occurred in the main process" from it on 2026-12-12. A capture runs beside the app of the user.
 */
const SECOND = process.platform === 'win32' && !CAPTURE && !app.requestSingleInstanceLock()
if (SECOND) app.exit(0)

/** The engine, started first when needed. One of another version that runs turns is only restarted with `restart`. */
async function engine(restart = false): ReturnType<Bridge['engine']> {
  try {
    // With the key of this app, so that stopping an engine of another version is its own request.
    const client = await engineGate.through(() => openEngine({ node: NODE, restart, device: ownSigner() }))
    client.close() // the window connects itself
  } catch (error) {
    if (error instanceof OtherVersion) return { otherVersion: error.running }
    if (error instanceof EngineNotStarted) return { notStarted: { why: error.why, log: error.log } }
    throw error
  }
  const info = readInfo()
  if (!info) throw new Error('The engine did not say where it listens')
  return { url: info.url, token: info.token }
}

/** Only pages of the web open, and in the browser, never in the window. */
function openOutside(url: unknown): void {
  if (typeof url === 'string' && /^https?:\/\/\S+$/.test(url)) void shell.openExternal(url)
}

/** The colour behind the page, of the theme that shows: the one the user chose, or that of macOS. */
const windowColour = () => WINDOW_COLOURS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']

/** The buttons of Windows over the title bar of the design, which is 48 high, in the colours of the theme. */
const windowButtons = () => ({
  color: windowColour(),
  symbolColor: BUTTON_COLOURS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
  height: 48,
})

function createWindow(): void {
  const window = new BrowserWindow({
    ...{ width: 1440, height: 900, minWidth: 960, minHeight: 640, show: false, backgroundColor: windowColour() },
    // The window bar of the design, with the buttons of macOS in it, or those of Windows over its right end.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } } : {}),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: windowButtons() } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // The viewer of PDFs of Chromium, for the PDFs of a chat.
      plugins: true,
    },
  })
  if (CAPTURE) capture(window, CAPTURE)
  // A build for the test of updates works without coming onto the screen of the user.
  else if (!__VECDO_TEST_HOME__) window.once('ready-to-show', () => window.show())
  // On macOS, closing the window only hides it, so that notifications go on, and the app ends with ⌘Q. On Windows the
  // same, with the icon in the notification area, as the owner chose on 2026-12-10, and the app ends with Ctrl+Q there.
  window.on('close', (event) => {
    if (!['darwin', 'win32'].includes(process.platform) || quitting) return
    event.preventDefault()
    window.hide()
    // Nobody speaks to a window that they closed.
    closeMicrophone(window)
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  bringBack(window)
  watchTyping(window)
  offerSpelling(window)
  // Ctrl+Q ends the app on Windows, like ⌘Q of the menu on a Mac.
  if (process.platform === 'win32') {
    window.webContents.on('before-input-event', (event, input) => {
      const quit = input.type === 'keyDown' && input.control && !input.alt && !input.shift && !input.meta
      if (!quit || input.key.toLowerCase() !== 'q') return
      event.preventDefault()
      app.quit()
    })
  }
  // The keys of Vecdo also while a page of an agent has them, in the chat or the panel, like in the browser: ⌘K, or ⇧⌘↩
  // for the panel over the whole window. Embedded HTML pages monitor Escape inside their own `<head>` closure and
  // verify against a per-keypress token before forwarding unused Escape back to the window.
  let pendingSubframeEscape: { token: string; at: number } | null = null
  window.webContents.ipc.on('vecdo:focus-window', (event) => {
    if (event.senderFrame === window.webContents.mainFrame && !window.isDestroyed()) window.webContents.focus()
  })
  window.webContents.ipc.on('vecdo:page-escape', (event, token: unknown) => {
    if (event.senderFrame !== window.webContents.mainFrame || typeof token !== 'string') return
    const pending = pendingSubframeEscape
    if (!pending || pending.token !== token || Date.now() - pending.at > 500) return
    pendingSubframeEscape = null
    if (!window.isDestroyed()) {
      window.webContents.send('vecdo:browser-key', {
        ...{ key: 'Escape', code: 'Escape', meta: false, control: false },
        ...{ shift: false, alt: false },
      })
    }
  })
  window.webContents.on('before-input-event', (event, input) => {
    const contents = window.webContents
    const frame = contents.focusedFrame
    if (input.type !== 'keyDown' || !frame || frame === contents.mainFrame) return
    const press = {
      ...{ key: input.key, code: input.code, meta: input.meta, control: input.control },
      ...{ shift: input.shift, alt: input.alt },
    }
    if (isAppKey(press, process.platform === 'darwin')) {
      event.preventDefault()
      if (!input.isAutoRepeat) contents.send('vecdo:browser-key', press)
      return
    }
    if (!isEscapeKey(press) || input.isAutoRepeat) return
    let root = frame
    while (root.parent && root.parent !== contents.mainFrame) root = root.parent
    const prefix = `${PAGE_SCHEME}://page/`
    const pageId = root.url.startsWith(prefix) ? root.url.slice(prefix.length).split(/[/?#]/)[0] : undefined
    const kept = pageId ? pages.get(pageId) : undefined
    if (kept?.type === 'application/pdf' || frame.url.startsWith('chrome-extension://')) {
      contents.send('vecdo:browser-key', press)
      return
    }
    if (kept?.escapeToken) pendingSubframeEscape = { token: kept.escapeToken, at: Date.now() }
  })
  // Whether the window is in front, for what the user has seen. A page of the browser that takes the keys keeps it there.
  const front = () => {
    if (!window.isDestroyed()) window.webContents.send('vecdo:front', isFront(window))
  }
  window.on('focus', front)
  window.on('blur', front)
  window.on('show', front)
  window.on('hide', front)
  window.on('minimize', front)
  window.on('restore', front)
  browsers = new Browsers(window)
  window.on('closed', () => {
    // Without the window of the app, the box goes too, so that the app can end.
    endIdeaWindow()
    browsers?.closeAll()
    browsers = null
  })
  // While developing, the page comes from the dev server of electron-vite.
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

/**
 * Opens the page of the window again when it stopped, like when something killed its process: else the window stays
 * empty. The engine and the agents are other processes and go on meanwhile.
 */
function bringBack(window: BrowserWindow): void {
  const back = new ComesBack()
  window.webContents.on('render-process-gone', (_, { reason, exitCode }) => {
    if (quitting || CAPTURE || window.isDestroyed()) return
    console.error(`The page of the window stopped: ${reason} (${exitCode})`)
    // Nobody can see that it listens, or stop it.
    closeMicrophone(window)
    // Not within the event, where Chromium still puts the page away.
    setImmediate(async () => {
      if (quitting || window.isDestroyed()) return
      if (back.stopped(Date.now()) === 'ask') {
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning',
          message: 'The window of Vecdo keeps stopping',
          detail: 'Your agents go on. Open the window again, or do it later from the Dock or the taskbar.',
          buttons: ['Open again', 'Later'],
          defaultId: 0,
          cancelId: 1,
        })
        if (response !== 0) return
        back.startOver()
      }
      reopenPage(window)
    })
  })
}

/** Loads the page of a window again where it stopped. */
function reopenPage(window: BrowserWindow): void {
  if (!quitting && !window.isDestroyed() && window.webContents.isCrashed()) window.webContents.reload()
}

/** Waits until the screen has its data, then saves its picture. Ends with an error when the page cannot be loaded. */
function capture(window: BrowserWindow, file: string): void {
  window.webContents.once('did-fail-load', (_, _code, description) => {
    console.error(`The window could not be loaded: ${description}`)
    app.exit(1)
  })
  // A capture that does not finish, like one whose script waits for ever, ends the app with an error.
  const limit = setTimeout(() => {
    console.error('The capture took too long')
    app.exit(1)
  }, CAPTURE_LIMIT_MS)
  window.webContents.once('did-finish-load', async () => {
    try {
      await new Promise((resolve) => setTimeout(resolve, Number(process.env.VECDO_CAPTURE_WAIT ?? 4000)))
      // Words that the script gives back, like what it measured, are printed.
      const said: unknown = CAPTURE_SCRIPT ? await window.webContents.executeJavaScript(CAPTURE_SCRIPT) : null
      if (typeof said === 'string') console.log(said)
      const picture = await window.webContents.capturePage()
      const pages = (await browsers?.shownPictures()) ?? []
      const [width = 0, height = 0] = window.getContentSize()
      writeFileSync(file, withPages(picture, [width, height], pages).toPNG())
      clearTimeout(limit)
      app.quit()
    } catch (error) {
      console.error(`The capture failed: ${error instanceof Error ? error.message : String(error)}`)
      app.exit(1)
    }
  })
}

ipcMain.handle('vecdo:engine', (_, restart: unknown) => engine(restart === true))
serveDevice()
serveVoice(NODE, CAPTURE !== undefined)
serveSpelling()
ipcMain.handle('vecdo:pick-folder', async (event) => {
  if (CAPTURE && CAPTURE_FOLDER) return CAPTURE_FOLDER
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) return null
  const picked = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })
  return picked.canceled ? null : (picked.filePaths[0] ?? null)
})
ipcMain.handle('vecdo:pick-file', async (event, extensions: unknown) => {
  if (CAPTURE && CAPTURE_FILE) return CAPTURE_FILE
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) return null
  const kinds = Array.isArray(extensions) ? extensions.filter((each): each is string => typeof each === 'string') : []
  const picked = await dialog.showOpenDialog(window, {
    properties: ['openFile'],
    ...(kinds.length > 0 ? { filters: [{ name: kinds.map((kind) => `.${kind}`).join(', '), extensions: kinds }] } : {}),
  })
  return picked.canceled ? null : (picked.filePaths[0] ?? null)
})
ipcMain.handle('vecdo:new-folder', async (event) => {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) return null
  // The engine makes the folder, with project.add { create }, so that it is made the same way for every client.
  const picked = await dialog.showSaveDialog(window, {
    title: 'New empty folder',
    buttonLabel: 'Create',
    nameFieldLabel: 'Folder',
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  })
  return picked.canceled ? null : (picked.filePath ?? null)
})
ipcMain.handle('vecdo:pick-program', async (event, title: unknown) => {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) return null
  const picked = await dialog.showOpenDialog(window, {
    title: typeof title === 'string' ? title : 'Choose a program',
    properties: ['openFile', 'showHiddenFiles'],
  })
  return picked.canceled ? null : (picked.filePaths[0] ?? null)
})
ipcMain.handle('vecdo:open', (_, url: unknown) => openOutside(url))

/** The pages of the browser of the panel, in the window. */
let browsers: Browsers | null = null

ipcMain.on('vecdo:browser-go', (_, tab: unknown, url: unknown) => {
  if (isBrowserTab(tab) && typeof url === 'string') browsers?.go(tab, url)
})
ipcMain.on('vecdo:browser-act', (_, tab: unknown, action: unknown) => {
  if (isBrowserTab(tab) && isBrowserAction(action)) browsers?.act(tab, action)
})
ipcMain.on('vecdo:browser-place', (_, tab: unknown, bounds: unknown) => {
  browsers?.place(isBrowserTab(tab) ? tab : null, boundsOf(bounds))
})
ipcMain.handle('vecdo:browser-state', (_, tab: unknown) => (isBrowserTab(tab) ? (browsers?.state(tab) ?? null) : null))
ipcMain.handle('vecdo:browser-still', (_, tab: unknown) => (isBrowserTab(tab) ? (browsers?.still(tab) ?? null) : null))
ipcMain.on('vecdo:browser-outside', (_, tab: unknown) => {
  if (isBrowserTab(tab)) browsers?.openOutside(tab)
})
ipcMain.on('vecdo:browser-close', (_, tab: unknown) => {
  if (isBrowserTab(tab)) browsers?.close(tab)
})
ipcMain.on('vecdo:browser-keep', (_, tabs: unknown) => {
  if (Array.isArray(tabs) && tabs.every(isBrowserTab)) browsers?.keep(tabs)
})
ipcMain.handle('vecdo:browser-clear', () => clearBrowsingData())
// The sign-ins of the user's own browsers, site by site. Only the names of sites go to the window, never a cookie.
const isSite = (site: unknown): site is string => typeof site === 'string' && /^[a-z0-9.-]{1,253}$/i.test(site)
ipcMain.handle('vecdo:import-profiles', () => (canImport ? importProfiles() : []))
ipcMain.handle('vecdo:import-sites', (_, profile: unknown) => {
  if (!canImport || typeof profile !== 'string') return []
  return importSites(profile)
})
ipcMain.handle('vecdo:import-run', (_, profile: unknown, sites: unknown) => {
  if (!canImport || typeof profile !== 'string' || !Array.isArray(sites) || !sites.every(isSite)) {
    throw new Error('Nothing to bring in.')
  }
  return importCookies(profile, sites)
})
ipcMain.handle('vecdo:import-list', () => importedSites())
ipcMain.handle('vecdo:import-remove', (_, site: unknown) => (isSite(site) ? removeImported(site) : undefined))
// What an agent does in the page of its task, which the engine sent to the window.
ipcMain.handle('vecdo:browser-run', (_, tab: unknown, command: unknown) => {
  const parsed = BrowserCommand.safeParse(command)
  if (!isBrowserTab(tab) || !parsed.success) return { ok: false, error: 'The app did not understand this.' }
  if (!browsers) return { ok: false, error: 'The window of Vecdo is closed.' }
  return runForAgent(browsers, tab, parsed.data)
})

// The pages that agents showed, each at its own address with the policy of a page, the newest kept.
protocol.registerSchemesAsPrivileged([{ scheme: PAGE_SCHEME, privileges: { standard: true, secure: true } }])
const pages = new Map<string, { body: string | Buffer; type: string; escapeToken?: string }>()
const keepPage = (body: string | Buffer, type: string) => {
  const id = randomUUID()
  pages.set(id, { body, type, ...(type === 'text/html' ? { escapeToken: randomUUID() } : {}) })
  for (const old of pages.keys()) {
    if (pages.size <= PAGES_KEPT) break
    pages.delete(old)
  }
  return `${PAGE_SCHEME}://page/${id}`
}
ipcMain.handle('vecdo:page', (_, html: unknown) => {
  if (typeof html !== 'string') throw new Error('This is not a page.')
  return keepPage(html, 'text/html')
})
// A PDF or a recording of a chat, for the viewer of Chromium. Never a page, which would run as one.
ipcMain.handle('vecdo:file', (_, type: unknown, data: unknown) => {
  if (typeof type !== 'string' || typeof data !== 'string' || !SHOWN_TYPES.test(type)) {
    throw new Error('This kind of file is not shown here.')
  }
  return keepPage(Buffer.from(data, 'base64'), type)
})
if (!SECOND)
  void app.whenReady().then(() =>
    protocol.handle(PAGE_SCHEME, (request) => {
      const kept = pages.get(new URL(request.url).pathname.slice(1))
      if (kept === undefined) return new Response('This page is no longer here.', { status: 404 })
      const headers =
        kept.type === 'text/html'
          ? { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_POLICY }
          : { 'content-type': kept.type }
      const body =
        kept.type === 'text/html' && typeof kept.body === 'string' && kept.escapeToken
          ? withEscapeScript(kept.body, artifactEscapeScript(kept.escapeToken))
          : kept.body
      return new Response(body, { headers })
    }),
  )

/** The names of the apps that open each kind of file, by the end of the name, each asked once. */
const openers = new Map<string, Promise<string | null>>()

/**
 * The name of the app that opens a file of this name on this computer, like Pages for report.docx, for "Open in Pages".
 * `null` for a kind that Vecdo does not open, because it could run something, and for one that no app opens. Only macOS
 * names the app so far; elsewhere `''`, and the system opens it with its own app.
 */
ipcMain.handle('vecdo:opener', (_, name: unknown) => {
  const extension = typeof name === 'string' && opensSafely(name) ? extensionOf(name) : null
  if (!extension) return null
  if (process.platform !== 'darwin') return ''
  const known = openers.get(extension)
  if (known) return known
  const asked = openerOf(extension)
  openers.set(extension, asked)
  return asked
})

/** Asks macOS which app opens a file of this kind, with an empty file of it in a folder of the app's own. */
async function openerOf(extension: string): Promise<string | null> {
  try {
    const folder = join(app.getPath('temp'), 'vecdo-opener')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const probe = join(folder, `probe.${extension}`)
    writeFileSync(probe, '', { mode: 0o600 })
    const said = await new Promise<string>((resolve) =>
      execFile(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', OPENER_SCRIPT, probe],
        { timeout: 5_000 },
        (error, out) => resolve(error ? '' : out),
      ),
    )
    return appName(said)
  } catch {
    return null
  }
}

/** A file of a message opens in the app of the system for it, from a copy that only the user can read. */
ipcMain.handle('vecdo:open-file', async (_, name: unknown, data: unknown) => {
  if (typeof name !== 'string' || typeof data !== 'string') return 'This is not a file.'
  const file = fileNameOf(name)
  if (!opensSafely(file))
    return 'This kind of file could run something, so Vecdo does not open it. Save a copy instead.'
  const path = join(mkdtempSync(join(app.getPath('temp'), 'vecdo-file-')), file)
  writeFileSync(path, Buffer.from(data, 'base64'), { mode: 0o600 })
  return (await shell.openPath(path)) || null
})

/**
 * A file or folder of a task, selected in Finder or the file manager. Only a whole path, and only shown, never opened;
 * for one that is gone, the nearest folder above it that is there.
 */
ipcMain.handle('vecdo:reveal', (_, path: unknown) => {
  if (typeof path !== 'string' || !isAbsolute(path)) return
  const shown = shownPath(normalize(path), existsSync)
  if (shown) shell.showItemInFolder(shown)
})

/**
 * A secret of a task on the clipboard, as the owner decided on 2026-12-10 (3a): after 60 seconds it is cleared, but only
 * when the clipboard still holds exactly that secret, and when the app ends before that, then. The value is in this
 * process for that minute alone.
 */
const secretClipboard = secretsOnClipboard(clipboard)
ipcMain.handle('vecdo:copy-secret', async (_, value: unknown) => {
  if (typeof value === 'string') await secretClipboard.copy(value)
})

/** The words on the clipboard, for ⌥⌘V, which keeps them as a secret of the task. */
ipcMain.handle('vecdo:clipboard-text', () => clipboard.readText())

/** A copy of a file of a message, or the diagnostics, where the user chooses. `onlyMe`: only the user may read it. */
ipcMain.handle('vecdo:save-file', async (event, name: unknown, data: unknown, onlyMe: unknown) => {
  if (typeof name !== 'string' || typeof data !== 'string') return false
  const defaultPath = join(app.getPath('downloads'), fileNameOf(name))
  const window = BrowserWindow.fromWebContents(event.sender)
  const chosen = window
    ? await dialog.showSaveDialog(window, { defaultPath })
    : await dialog.showSaveDialog({ defaultPath })
  if (chosen.canceled || !chosen.filePath) return false
  if (onlyMe !== true) writeFileSync(chosen.filePath, Buffer.from(data, 'base64'))
  else {
    // A new file of its own that takes the place of one that was there, whose mode writing into it would keep.
    const fresh = join(dirname(chosen.filePath), `.${basename(chosen.filePath)}.${randomUUID()}`)
    try {
      writeFileSync(fresh, Buffer.from(data, 'base64'), { mode: 0o600 })
      renameSync(fresh, chosen.filePath)
    } catch (error) {
      rmSync(fresh, { force: true })
      throw error
    }
  }
  return true
})

/** Whether the Mac stays awake with its lid closed, by the setting of pmset. `null` off macOS. */
function lidAwake(): boolean | null {
  if (process.platform !== 'darwin') return null
  try {
    return sleepDisabledIn(execFileSync('/usr/bin/pmset', ['-g'], { encoding: 'utf8' }))
  } catch {
    return null
  }
}
ipcMain.handle('vecdo:lid-awake', async (_, on: unknown) => {
  if (typeof on !== 'boolean' || process.platform !== 'darwin') return lidAwake()
  // macOS asks for the password itself. When the user cancels, nothing changes.
  await new Promise<void>((resolve) => execFile('/usr/bin/osascript', ['-e', lidAwakeScript(on)], () => resolve()))
  return lidAwake()
})

/** Whether a window is in front of the others, and has the keys, like for a notification that it shows itself. */
const isFront = (window: BrowserWindow) => window.isVisible() && !window.isMinimized() && window.isFocused()

ipcMain.handle('vecdo:front', (event) => {
  const window = BrowserWindow.fromWebContents(event.sender)
  return window !== null && isFront(window)
})

// The theme the user chose in the window, for what macOS draws itself: menus, dialogs and the window behind the page.
// The window keeps the choice and sends it each time it starts, so nothing is stored here.
ipcMain.on('vecdo:theme', (_, choice: unknown) => {
  if (isThemeChoice(choice)) nativeTheme.themeSource = choice
})
// Whether Vecdo comes in front again when an app of an agent takes the keyboard while the user types (keyboard.ts). The
// window keeps the choice too, and sends it each time it starts.
// The box that keeps an idea from any app. Not during a capture, which would take the key from the app of the user.
if (!CAPTURE) serveIdeaWindow(windowColour)
else ipcMain.handle('vecdo:idea-key', () => true)
ipcMain.on('vecdo:keep-keyboard', (_, on: unknown) => {
  if (typeof on === 'boolean') keepKeyboard(on)
})
// Also when macOS turns dark by itself in the evening, for the windows that follow it.
nativeTheme.on('updated', () => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.setBackgroundColor(windowColour())
    if (process.platform === 'win32' && !isIdeaWindow(window)) window.setTitleBarOverlay(windowButtons())
  }
})

/** Notifications that are shown, so that one can be replaced or taken away. A notification that is forgotten closes. */
const notes = new Map<string, Notification>()

ipcMain.on('vecdo:notify', (event, note: Note) => {
  // A notification that cannot be shown is told in the log, and the app goes on: never a dialog of an error.
  try {
    notify(event.sender, note)
  } catch (error) {
    console.error(`The notification ${note?.id} could not be shown`, error)
  }
})

/** Nobody has used the computer for so many seconds: what the window shows in front is seen by nobody. */
const IDLE_S = 5 * 60
const isIdle = () => ['idle', 'locked'].includes(powerMonitor.getSystemIdleState(IDLE_S))

/** Shows a notification for a window that is not in front, by the ids that this system takes (`systemNoteId`). */
function notify(sender: Electron.WebContents, note: Note): void {
  const window = BrowserWindow.fromWebContents(sender)
  if (!window || !Notification.isSupported()) return
  // In front, the window shows it itself.
  if (window.isVisible() && window.isFocused() && !(note.whenIdle && isIdle())) return
  notes.get(note.id)?.close()
  const ids = { id: systemNoteId(note.id), groupId: systemNoteId(note.group) }
  const shown = new Notification({
    ...{ ...ids, title: note.title, body: note.body, silent: !note.sound },
    actions: note.actions.map((text) => ({ type: 'button' as const, text })),
    hasReply: note.reply,
    replyPlaceholder: 'Your answer',
  })
  const answer = (response: object) => {
    notes.delete(note.id)
    if (!window.isDestroyed()) window.webContents.send('vecdo:note', { id: note.id, ...response })
  }
  shown.on('click', () => {
    if (!window.isDestroyed()) {
      window.show()
      window.focus()
    }
    answer({ kind: 'click' })
  })
  shown.on('action', (details) => answer({ kind: 'action', index: details.actionIndex }))
  shown.on('reply', (details) => answer({ kind: 'reply', text: details.reply }))
  shown.on('close', () => {
    // Windows says it after a few seconds, when it only moves to the Action Center: there it is still pressed, and has
    // to be taken away once its question was answered elsewhere.
    if (process.platform !== 'win32') notes.delete(note.id)
  })
  notes.set(note.id, shown)
  shown.show()
}
ipcMain.on('vecdo:unnotify', (_, id: string) => {
  notes.get(id)?.close()
  notes.delete(id)
})
ipcMain.on('vecdo:badge', (event, count: number) => {
  const waiting = Math.max(0, Math.floor(count))
  // Windows has no badge on its taskbar, but a small picture over the icon: a dot of the colour of waiting.
  if (process.platform === 'win32') {
    const window = BrowserWindow.fromWebContents(event.sender)
    window?.setOverlayIcon(waiting > 0 ? waitingDot() : null, waiting > 0 ? `${waiting} waiting for you` : '')
    setTrayWaiting(waiting)
  } else app.setBadgeCount(waiting)
})

/** Set when the app ends, so that closing the window really closes it. */
let quitting = false
app.on('before-quit', () => {
  quitting = true
  // While the windows close: nothing is left to clear it later.
  void secretClipboard.end()
  void keepBrowsingData()
})
// A restart into a new version closes the windows before the app hears before-quit.
autoUpdater.on('before-quit-for-update', () => {
  quitting = true
})

// The updates of Vecdo itself (updates.ts), for the window.
ipcMain.handle('vecdo:update-status', () => updateStatus())
ipcMain.on('vecdo:update-check', () => checkForUpdate())
ipcMain.on('vecdo:update-auto', (_, on: unknown) => {
  if (typeof on === 'boolean') lookForUpdates(on)
})
ipcMain.handle('vecdo:update-restart', (_, when: unknown) =>
  restartForUpdate(when === 'now' || when === 'idle' ? (when as RestartWhen) : 'ask'),
)
ipcMain.on('vecdo:update-close-note', () => closeUpdatedNote())
onUpdateStatus((status) => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('vecdo:update-status', status)
})

/** While Vecdo is developed, the Dock shows its icon too, not Electron's; the packaged app has it in its bundle. */
function devIcon(): void {
  const icon = join(app.getAppPath(), '..', '..', 'docs', 'brand', 'app-icon', 'macos', 'vecdo-icon-1024.png')
  if (!app.isPackaged && process.platform === 'darwin' && existsSync(icon)) app.dock?.setIcon(icon)
}

// Windows names the app of a notification by this, which the Start menu entry of its installer carries too. Opening
// Vecdo again there brings the window of the one that runs, as the Dock does on a Mac.
if (process.platform === 'win32' && !SECOND) {
  app.setAppUserModelId(process.env.VECDO_BUNDLE_ID || 'org.vecdo.desktop')
  app.on('second-instance', () => showWindow())
}

/** The window of the app, not the box that keeps an idea. */
const appWindow = () => BrowserWindow.getAllWindows().find((window) => !isIdeaWindow(window))

/** Brings the window to the front, or opens it again. */
function showWindow(): void {
  const window = appWindow()
  if (!window) {
    createWindow()
    return
  }
  reopenPage(window)
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

if (!SECOND)
  void app.whenReady().then(() => {
    devIcon()
    if (process.platform === 'win32') {
      // No menu bar of Electron over the design: the window has all of it, and its keys work without one on Windows.
      Menu.setApplicationMenu(null)
      startTray(showWindow)
    }
    setUpBrowserSession(`${app.getName()}/${app.getVersion()}`)
    guardMicrophone()
    createWindow()
    // Not while a screen is captured, which ends at once.
    if (!CAPTURE) void startUpdates()
    if (!CAPTURE) startKeepingKeyboard()
  })
app.on('activate', () => {
  const window = appWindow()
  if (!window) return createWindow()
  reopenPage(window)
  window.show()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
