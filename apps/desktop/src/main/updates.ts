import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import { readInfo, stopEngine } from '@vecdo/engine/launch'
import type { InstallNow } from '@vecdo/protocol'
import { app, autoUpdater, net, powerMonitor, session } from 'electron'
import electronUpdater from 'electron-updater'
import {
  canScheduleAuto,
  createUpdateMachine,
  READ_ONLY,
  type Updater,
  type UpdaterEvent,
} from '../shared/update-machine.ts'
import {
  ASK_AS_ANYBODY,
  CHECK_EVERY_MS,
  type DownloadProgress,
  feedUrl,
  isMacArch,
  isNewer,
  notInstalledOf,
  type RestartWhen,
  type UpdateState,
  type UpdateStatus,
  versionInName,
  WINDOWS_FEED,
} from '../shared/updates.ts'
import { ownSigner } from './device.ts'
import { engineGate } from './engine-gate.ts'
import { startRelay } from './update-relay.ts'

// Vecdo updates itself with Squirrel.Mac of Electron. It looks at the feed of the newest release on GitHub when it starts
// and every four hours, downloads the delta from this version or else the whole app in the background, and checks its
// digest and that Apple's signature is of the same developer. The update is installed when the app restarts: with
// Restart, or when the user quits it. Nothing else is sent anywhere, and nothing by which GitHub knows this installation
// from another: no cookie (ASK_AS_ANYBODY), and not the random number that electron-updater would send from Windows, which
// patches/electron-updater@….patch takes out (test/update-requests.test.ts).
//
// On Windows electron-updater does the same with the installer of the release (latest.yml), of which it downloads only
// the parts that changed. Without a signature of Vecdo, as the owner decided for now, it checks the digest that the
// release gives, which it reads from GitHub over HTTPS.

/** How often a restart that waits asks the engine what still goes on. */
const WAIT_EVERY_MS = 5_000

/** What the user chose, and the version that ran last, in the folder of the app's own data. */
interface Saved {
  auto: boolean
  lastVersion: string | null
  /** The version that a restart installs. When the next start is still of an older one, that did not work. */
  installing: string | null
}

const listeners = new Set<(status: UpdateStatus) => void>()
let status: UpdateStatus | null = null
let lookTimer: ReturnType<typeof setInterval> | undefined
let waitTimer: ReturnType<typeof setInterval> | undefined
let restarting = false

const savedFile = () => join(app.getPath('userData'), 'updates.json')
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function load(): Saved {
  try {
    const saved = JSON.parse(readFileSync(savedFile(), 'utf8'))
    return {
      auto: saved.auto !== false,
      lastVersion: typeof saved.lastVersion === 'string' ? saved.lastVersion : null,
      installing: typeof saved.installing === 'string' ? saved.installing : null,
    }
  } catch {
    return { auto: true, lastVersion: null, installing: null } // the first start
  }
}

function save(change: Partial<Saved>): void {
  try {
    writeFileSync(savedFile(), `${JSON.stringify({ ...load(), ...change })}\n`)
  } catch {} // it is written again next time
}

/** The feed: of the newest release on GitHub, or the one a build for the test of updates was made with. */
function feed(): string | null {
  if (__VECDO_TEST_FEED__) return __VECDO_TEST_FEED__
  if (process.platform === 'win32') return WINDOWS_FEED
  return isMacArch(process.arch) ? feedUrl(process.arch) : null
}

/**
 * Squirrel.Mac, which reads the feed and the files through a server of Vecdo on this computer, to say how far a download
 * is (update-relay.ts). Without that server, it reads them itself, like before, and only says that it downloads.
 */
async function squirrelMac(url: string): Promise<Updater> {
  const heard = new Set<(progress: DownloadProgress) => void>()
  const relay = await startRelay({
    feed: url,
    fetch: (from, init) => net.fetch(from, init),
    onProgress: (progress) => {
      for (const listener of heard) listener(progress)
    },
  }).catch(() => null)
  autoUpdater.setFeedURL({ url: relay?.url ?? url, serverType: 'json' })
  return {
    check: () => autoUpdater.checkForUpdates(),
    install: () => autoUpdater.quitAndInstall(),
    on: (event: UpdaterEvent, listener: (value: never) => void) => {
      if (event === 'progress') heard.add((progress) => listener(progress as never))
      if (event === 'available') autoUpdater.on('update-available', () => listener(undefined as never))
      if (event === 'none') autoUpdater.on('update-not-available', () => listener(undefined as never))
      if (event === 'downloaded') {
        autoUpdater.on('update-downloaded', (_event, _notes, name) => listener((versionInName(name) ?? '') as never))
      }
      if (event === 'error')
        autoUpdater.on('error', (error) => {
          // The server of Vecdo did not get it through: once more, without it, before anyone hears of a problem.
          if (relay?.brokeOff() && !READ_ONLY.test(error.message)) setImmediate(() => autoUpdater.checkForUpdates())
          else listener(error as never)
        })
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
  let offered: string | null = null
  let installer: string | null = null
  updater.on('update-available', ({ version }) => {
    offered = version
  })
  return {
    check: () => void updater.checkForUpdates().catch(() => {}), // the error event says it
    // Without questions, and Vecdo starts again.
    install: () => updater.quitAndInstall(true, true),
    gone: () => installer !== null && !existsSync(installer),
    on: (event: UpdaterEvent, listener: (value: never) => void) => {
      if (event === 'progress')
        updater.on('download-progress', ({ transferred, total }) =>
          listener({ version: offered, received: transferred, total } as never),
        )
      if (event === 'available') updater.on('update-available', () => listener(undefined as never))
      if (event === 'none') updater.on('update-not-available', () => listener(undefined as never))
      if (event === 'downloaded')
        updater.on('update-downloaded', ({ version, downloadedFile }) => {
          installer = downloadedFile
          listener(version as never)
        })
      if (event === 'error') updater.on('error', (error) => listener(error as never))
    },
  }
}

let updater: Updater | null = null
let machine: { check: () => Promise<void> } | null = null
let resumeBound = false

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

function change(next: Partial<UpdateStatus>): void {
  if (!status) return
  status = { ...status, ...next }
  for (const listener of listeners) listener(status)
}

const settle = (state: UpdateState) => change({ state, checkedAt: Date.now() })

/** Looks for a new version, unless it already checks, downloads, or is waiting for tasks before restarting. */
export function checkForUpdate(): void {
  void machine?.check()
}

function lookByItself(on: boolean): void {
  clearInterval(lookTimer)
  lookTimer = undefined
  if (!on || restarting) return
  checkForUpdate()
  lookTimer = setInterval(() => {
    if (status?.auto && !restarting) checkForUpdate()
  }, CHECK_EVERY_MS)
}

async function fetchFeed(
  url: string,
  method: 'GET' | 'HEAD' = 'GET',
): Promise<{ status: number; body: string } | null> {
  try {
    const response = await net.fetch(url, { method, ...ASK_AS_ANYBODY, signal: AbortSignal.timeout(10_000) })
    const body = method === 'HEAD' || !response.ok ? '' : await response.text()
    return { status: response.status, body }
  } catch {
    return null
  }
}

/**
 * Takes away the numbers by which GitHub could know this installation again, which Vecdo until 0.1.11 kept and sent: the
 * file of electron-updater, and the cookies of GitHub. Nothing else has cookies there: the browser of the app keeps its
 * own (BROWSER_PARTITION). What cannot be removed now is never sent, and goes at the next start.
 */
function forgetNumbers(): void {
  try {
    rmSync(join(app.getPath('userData'), '.updaterId'), { force: true })
  } catch {}
  void session.defaultSession.clearStorageData({ storages: ['cookies'] }).catch(() => {})
}

/** Starts the updates, when the app is ready. */
export async function startUpdates(): Promise<void> {
  restarting = false
  const saved = load()
  const version = app.getVersion()
  // The first start after an update says so once, until the user closes the note.
  const updatedFrom = saved.lastVersion && isNewer(version, saved.lastVersion) ? saved.lastVersion : null
  const notInstalled = notInstalledOf(saved.installing, version)
  if (saved.lastVersion !== version || saved.installing !== notInstalled)
    save({ lastVersion: version, installing: notInstalled })
  const url = feed()
  const state: UpdateState = !app.isPackaged
    ? { kind: 'unsupported', why: 'built-here' }
    : !['darwin', 'win32'].includes(process.platform) || !url
      ? { kind: 'unsupported', why: 'system' }
      : canReplaceItself()
        ? { kind: 'idle' }
        : { kind: 'elsewhere' }
  status = { version, auto: saved.auto, checkedAt: null, state, updatedFrom, notInstalled, waitingFor: null }
  change({}) // for a window that asked before
  if (state.kind !== 'idle' || !url) return
  forgetNumbers()

  let started: Updater
  try {
    started = process.platform === 'win32' ? windowsUpdater() : await squirrelMac(url)
  } catch (error) {
    // Like an app without a signature, which Squirrel.Mac cannot compare an update with.
    settle({ kind: 'failed', message: messageOf(error) })
    return
  }
  updater = started
  const platform = process.platform === 'win32' ? 'win32' : 'darwin'
  machine = createUpdateMachine({
    platform,
    url,
    updater: started,
    fetchFeed,
    getStatus: () => status,
    onStatus: change,
    onStopAuto: () => lookByItself(false),
    isRestarting: () => restarting,
    onNotInstalled: () => {
      if (status?.state.kind === 'ready') stay(status.state.version)
    },
  })
  if (!resumeBound) {
    resumeBound = true
    powerMonitor.on('resume', () => {
      if (status?.auto && !restarting) checkForUpdate()
    })
  }
  // What the user chose meanwhile counts.
  lookByItself(status?.auto ?? saved.auto)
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
  save({ auto: on })
  change({ auto: on })
  lookByItself(on && canScheduleAuto(status.state.kind, restarting))
}

/** What goes on in the engine, which a restart would stop: how many turns, and what it installs or updates. */
async function goingOn(): Promise<{ running: number; installing: InstallNow[] }> {
  const nothing = { running: 0, installing: [] }
  const info = readInfo()
  if (!info) return nothing
  try {
    const client = await EngineClient.connect(info)
    try {
      return { ...nothing, ...(await client.request('engine.status', {})) }
    } finally {
      client.close()
    }
  } catch {
    return nothing // an engine that does not answer runs nothing that a restart could stop
  }
}

/** Lets the engine be opened again, while a restart keeps it closed. */
let openGate: (() => void) | null = null

/** This version runs on after all. `notInstalled`: the version that could not be installed, `null` when none was tried. */
function stay(notInstalled: string | null = null): void {
  restarting = false
  openGate?.()
  openGate = null
  if (notInstalled === null) save({ installing: null })
  change({ waitingFor: null, ...(notInstalled !== null && { notInstalled }) })
  if (status?.auto && canScheduleAuto(status.state.kind, false)) lookByItself(true)
}

/**
 * Into the new version, or to Applications. The engine of this version stops first, so that the new one starts its own:
 * the tasks it stops go on after the restart. macOS may take away the copy that an app from Downloads runs.
 */
async function go(): Promise<void> {
  if (restarting) return
  const state = status?.state
  if (state?.kind !== 'ready' && state?.kind !== 'elsewhere') return
  // Before any task is stopped: nothing can be installed, so it is downloaded again, and the user hears why.
  if (state.kind === 'ready' && updater?.gone?.()) {
    change({ waitingFor: null, notInstalled: state.version, state: { kind: 'idle' } })
    checkForUpdate()
    return
  }
  restarting = true
  clearInterval(waitTimer)
  lookByItself(false)
  openGate = await engineGate.close()
  await stopEngine(ownSigner()).catch(() => {}) // one that is gone already
  if (state.kind === 'ready') {
    if (status?.state.kind !== 'ready' || !updater) return stay()
    const { version } = status.state
    // The next start sees by this whether it worked: the installer of Windows says nothing itself.
    save({ installing: version })
    try {
      updater.install()
    } catch (error) {
      stay(version)
      throw error
    }
    return
  }
  try {
    if (!app.moveToApplicationsFolder()) stay() // the user kept it where it is
  } catch (error) {
    stay()
    throw error
  }
}

/**
 * Restarts into the new version, or moves the app to Applications. Gives how many tasks run when it does not, yet. One
 * that waits for them also waits for what is installed or updated: an update of a CLI often waits for the same tasks, and
 * begins in the moment that the last one ends. With `ask` the window has asked about that itself (`cutsOff`).
 */
export async function restartForUpdate(when: RestartWhen): Promise<number> {
  if (restarting) return 0
  const kind = status?.state.kind
  if (kind !== 'ready' && kind !== 'elsewhere') return 0
  clearInterval(waitTimer)
  if (when !== 'now') {
    const { running, installing } = await goingOn()
    if (when === 'ask' && running > 0) return running
    if (when === 'idle' && (running > 0 || installing.length > 0)) {
      change({ waitingFor: running, installing })
      waitTimer = setInterval(() => {
        void goingOn().then((left) => {
          if (left.running > 0 || left.installing.length > 0)
            return change({ waitingFor: left.running, installing: left.installing })
          clearInterval(waitTimer)
          void go().catch(() => {})
        })
      }, WAIT_EVERY_MS)
      return running
    }
  }
  change({ waitingFor: null })
  await go()
  return 0
}

/** Closes the note that says that Vecdo was updated, or that it was not. */
export function closeUpdatedNote(): void {
  save({ installing: null })
  change({ updatedFrom: null, notInstalled: null })
}
