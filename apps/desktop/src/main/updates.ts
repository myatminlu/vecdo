import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import { readInfo, stopEngine } from '@vecdo/engine/launch'
import { app, autoUpdater, net } from 'electron'
import electronUpdater from 'electron-updater'
import {
  CHECK_EVERY_MS,
  feedUrl,
  isMacArch,
  isNewer,
  type RestartWhen,
  type UpdateState,
  type UpdateStatus,
  versionInName,
  WINDOWS_FEED,
} from '../shared/updates.ts'

// Vecdo updates itself with Squirrel.Mac of Electron. It looks at the feed of the newest release on GitHub when it starts
// and every four hours, downloads the delta from this version or else the whole app in the background, and checks its
// digest and that Apple's signature is of the same developer. The update is installed when the app restarts: with
// Restart, or when the user quits it. Nothing else is sent anywhere.
//
// On Windows electron-updater does the same with the installer of the release (latest.yml), of which it downloads only
// the parts that changed. Without a signature of Vecdo, as the owner decided for now, it checks the digest that the
// release gives, which it reads from GitHub over HTTPS.

/** How often a restart that waits for the tasks asks the engine whether they are done. */
const WAIT_EVERY_MS = 5_000

/** What the user chose, and the version that ran last, in the folder of the app's own data. */
interface Saved {
  auto: boolean
  lastVersion: string | null
}

const listeners = new Set<(status: UpdateStatus) => void>()
let status: UpdateStatus | null = null
let lookTimer: ReturnType<typeof setInterval> | undefined
let waitTimer: ReturnType<typeof setInterval> | undefined

const savedFile = () => join(app.getPath('userData'), 'updates.json')
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function load(): Saved {
  try {
    const saved = JSON.parse(readFileSync(savedFile(), 'utf8'))
    return {
      auto: saved.auto !== false,
      lastVersion: typeof saved.lastVersion === 'string' ? saved.lastVersion : null,
    }
  } catch {
    return { auto: true, lastVersion: null } // the first start
  }
}

function save(saved: Saved): void {
  try {
    writeFileSync(savedFile(), `${JSON.stringify(saved)}\n`)
  } catch {} // it is written again next time
}

/** The feed: of the newest release on GitHub, or the one a build for the test of updates was made with. */
function feed(): string | null {
  if (__VECDO_TEST_FEED__) return __VECDO_TEST_FEED__
  if (process.platform === 'win32') return WINDOWS_FEED
  return isMacArch(process.arch) ? feedUrl(process.arch) : null
}

/** What finds, downloads and installs a new version: Squirrel.Mac of Electron, or electron-updater on Windows. */
interface Updater {
  check(): void
  install(): void
  on(event: 'available' | 'none', listener: () => void): void
  on(event: 'downloaded', listener: (version: string) => void): void
  on(event: 'error', listener: (error: Error) => void): void
}

function squirrelMac(url: string): Updater {
  autoUpdater.setFeedURL({ url, serverType: 'json' })
  return {
    check: () => autoUpdater.checkForUpdates(),
    install: () => autoUpdater.quitAndInstall(),
    on: (event: 'available' | 'none' | 'downloaded' | 'error', listener: (value: never) => void) => {
      if (event === 'available') autoUpdater.on('update-available', () => listener(undefined as never))
      if (event === 'none') autoUpdater.on('update-not-available', () => listener(undefined as never))
      if (event === 'downloaded') {
        autoUpdater.on('update-downloaded', (_event, _notes, name) => listener((versionInName(name) ?? '') as never))
      }
      if (event === 'error') autoUpdater.on('error', (error) => listener(error as never))
    },
  }
}

/** electron-updater, which reads where the releases are from app-update.yml beside the app (scripts/win.mjs). */
function windowsUpdater(): Updater {
  const updater = electronUpdater.autoUpdater
  updater.autoDownload = true
  // Not when the app quits: the engine, which goes on then, holds node.exe in the folder that the installer replaces.
  // Restart stops the engine first (go).
  updater.autoInstallOnAppQuit = false
  return {
    check: () => void updater.checkForUpdates().catch(() => {}), // the error event says it
    // Without questions, and Vecdo starts again.
    install: () => updater.quitAndInstall(true, true),
    on: (event: 'available' | 'none' | 'downloaded' | 'error', listener: (value: never) => void) => {
      if (event === 'available') updater.on('update-available', () => listener(undefined as never))
      if (event === 'none') updater.on('update-not-available', () => listener(undefined as never))
      if (event === 'downloaded') updater.on('update-downloaded', (info) => listener(info.version as never))
      if (event === 'error') updater.on('error', (error) => listener(error as never))
    },
  }
}

let updater: Updater | null = null

/**
 * Whether the app can replace itself where it is: not from the .dmg, and not from Downloads, where macOS runs it from a
 * copy that cannot be changed. A folder that this user may not change, like Applications of another administrator, is
 * fine: Squirrel.Mac asks for the password of an administrator then.
 */
function canReplaceItself(): boolean {
  if (process.platform === 'win32') return true // the installer put it in the folder of the user
  const bundle = dirname(dirname(dirname(app.getPath('exe')))) // Vecdo.app/Contents/MacOS/Vecdo
  return !bundle.includes('/AppTranslocation/') && !bundle.startsWith('/Volumes/')
}

/** Squirrel.Mac says so when the app runs where it cannot be replaced, which canReplaceItself did not see. */
const READ_ONLY = /read-only volume/i

function change(next: Partial<UpdateStatus>): void {
  if (!status) return
  status = { ...status, ...next }
  for (const listener of listeners) listener(status)
}

const settle = (state: UpdateState) => change({ state, checkedAt: Date.now() })

/** Looks for a new version, unless it looks already, downloads one, or has one. */
export function checkForUpdate(): void {
  const kind = status?.state.kind
  if (kind !== 'idle' && kind !== 'failed') return
  change({ state: { kind: 'checking' } })
  try {
    updater?.check()
  } catch (error) {
    settle({ kind: 'failed', message: messageOf(error) })
  }
}

function lookByItself(on: boolean): void {
  clearInterval(lookTimer)
  lookTimer = undefined
  if (!on) return
  checkForUpdate()
  lookTimer = setInterval(checkForUpdate, CHECK_EVERY_MS)
}

/** Starts the updates, when the app is ready. */
export function startUpdates(): void {
  const saved = load()
  const version = app.getVersion()
  // The first start after an update says so once, until the user closes the note.
  const updatedFrom = saved.lastVersion && isNewer(version, saved.lastVersion) ? saved.lastVersion : null
  if (saved.lastVersion !== version) save({ ...saved, lastVersion: version })
  const url = feed()
  const state: UpdateState = !app.isPackaged
    ? { kind: 'unsupported', why: 'built-here' }
    : !['darwin', 'win32'].includes(process.platform) || !url
      ? { kind: 'unsupported', why: 'system' }
      : canReplaceItself()
        ? { kind: 'idle' }
        : { kind: 'elsewhere' }
  status = { version, auto: saved.auto, checkedAt: null, state, updatedFrom, waitingFor: null }
  change({}) // for a window that asked before
  if (state.kind !== 'idle' || !url) return

  let started: Updater
  try {
    started = process.platform === 'win32' ? windowsUpdater() : squirrelMac(url)
  } catch (error) {
    // Like an app without a signature, which Squirrel.Mac cannot compare an update with.
    settle({ kind: 'failed', message: messageOf(error) })
    return
  }
  updater = started
  started.on('available', () => change({ state: { kind: 'downloading' } }))
  started.on('none', () => settle({ kind: 'idle' }))
  started.on('downloaded', (version) => {
    // There is nothing newer to look for until it is installed.
    lookByItself(false)
    settle({ kind: 'ready', version })
  })
  started.on('error', (error) => {
    if (READ_ONLY.test(error.message)) {
      lookByItself(false)
      change({ state: { kind: 'elsewhere' } })
    } else
      void noRelease(url).then((none) =>
        settle(none ? { kind: 'idle' } : { kind: 'failed', message: messageOf(error) }),
      )
  })
  lookByItself(saved.auto)
}

/**
 * Whether the feed is not there, like before the first release. Squirrel.Mac only says that the server's answer was not
 * valid, so the app asks the server itself. No release means that nothing is newer, which is no problem.
 */
async function noRelease(url: string): Promise<boolean> {
  try {
    return (await net.fetch(url, { method: 'HEAD', cache: 'no-store' })).status === 404
  } catch {
    return false // like offline, which the error of Squirrel.Mac says better
  }
}

export const updateStatus = () => status

/** Hears every change, until the function it gives is called. */
export function onUpdateStatus(listener: (status: UpdateStatus) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether Vecdo looks for new versions by itself. */
export function lookForUpdates(on: boolean): void {
  if (!status) return
  save({ auto: on, lastVersion: status.version })
  change({ auto: on })
  if (status.state.kind === 'idle' || status.state.kind === 'failed') lookByItself(on)
}

/** How many turns the engine runs, 0 when none runs. */
async function runningTurns(): Promise<number> {
  const info = readInfo()
  if (!info) return 0
  try {
    const client = await EngineClient.connect(info)
    try {
      return (await client.request('engine.status', {})).running
    } finally {
      client.close()
    }
  } catch {
    return 0 // an engine that does not answer runs nothing that a restart could stop
  }
}

/**
 * Into the new version, or to Applications. The engine of this version stops first, so that the new one starts its own:
 * the tasks it stops go on after the restart. macOS may take away the copy that an app from Downloads runs.
 */
async function go(): Promise<void> {
  const kind = status?.state.kind
  if (kind !== 'ready' && kind !== 'elsewhere') return
  await stopEngine().catch(() => {}) // one that is gone already
  if (kind === 'ready') updater?.install()
  else if (!app.moveToApplicationsFolder()) change({ waitingFor: null }) // the user kept it where it is
}

/** Restarts into the new version, or moves the app to Applications. Gives how many tasks run when it does not, yet. */
export async function restartForUpdate(when: RestartWhen): Promise<number> {
  const kind = status?.state.kind
  if (kind !== 'ready' && kind !== 'elsewhere') return 0
  clearInterval(waitTimer)
  const running = when === 'now' ? 0 : await runningTurns()
  if (running > 0 && when === 'ask') return running
  if (running > 0) {
    change({ waitingFor: running })
    waitTimer = setInterval(() => {
      void runningTurns().then((left) => {
        if (left > 0) return change({ waitingFor: left })
        clearInterval(waitTimer)
        void go()
      })
    }, WAIT_EVERY_MS)
    return running
  }
  change({ waitingFor: null })
  await go()
  return 0
}

/** Closes the note that says that Vecdo was updated. */
export function closeUpdatedNote(): void {
  change({ updatedFrom: null })
}
