import { type DownloadProgress, isNewer, type UpdateState, type UpdateStatus, versionInFeed } from './updates.ts'

/** What an updater says. `progress` comes while it downloads, where it can tell. */
export type UpdaterEvent = 'available' | 'none' | 'progress' | 'downloaded' | 'error'

/** What finds, downloads and installs a new version: Squirrel.Mac of Electron, or electron-updater on Windows. */
export interface Updater {
  check(): void
  install(): void
  /** Whether what it downloaded is not there any more, like when a virus scanner took it away. */
  gone?(): boolean
  on(event: 'available' | 'none', listener: () => void): void
  on(event: 'progress', listener: (progress: DownloadProgress) => void): void
  on(event: 'downloaded', listener: (version: string) => void): void
  on(event: 'error', listener: (error: Error) => void): void
}

/** Squirrel.Mac says so when the app runs where it cannot be replaced, which `canReplaceItself` did not see. */
export const READ_ONLY = /read-only volume/i

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface UpdateMachineDeps {
  platform: 'darwin' | 'win32'
  url: string
  updater: Updater
  fetchFeed: (url: string, method?: 'GET' | 'HEAD') => Promise<{ status: number; body: string } | null>
  getStatus: () => UpdateStatus | null
  onStatus: (next: Partial<UpdateStatus>) => void
  onStopAuto: () => void
  isRestarting?: () => boolean
  /** What was downloaded could not be installed, and this version runs on. */
  onNotInstalled?: () => void
  now?: () => number
}

/** Whether automatic update polling may stay armed in this updater state. */
export function canScheduleAuto(kind: UpdateState['kind'], restarting: boolean): boolean {
  return !restarting && kind !== 'unsupported' && kind !== 'elsewhere'
}

/**
 * Coordinates update checks and native updater events so a newer release (e.g. 0.1.3) is still discovered and
 * downloaded even when an older release (0.1.2) is already downloaded and waiting for restart.
 *
 * Crucially, while `ready`, we inspect the feed ourselves before calling `updater.check()`: on macOS, calling
 * `autoUpdater.checkForUpdates()` when the feed still serves the already-staged version causes Electron's
 * `auto_updater_mac.mm` to flip `g_update_available = false` and emit `update-not-available`.
 */
export function createUpdateMachine({
  platform,
  url,
  updater,
  fetchFeed,
  getStatus,
  onStatus,
  onStopAuto,
  isRestarting = () => false,
  onNotInstalled = () => {},
  now = () => Date.now(),
}: UpdateMachineDeps): { check: () => Promise<void> } {
  let stagedBackup: string | null = null
  let peeking = false
  let brokeOff = 0

  const settle = (state: UpdateState) => onStatus({ state, checkedAt: now() })

  updater.on('available', () => {
    // Its first bytes may have come before it says so.
    if (getStatus()?.state.kind !== 'downloading') onStatus({ state: { kind: 'downloading' } })
  })
  updater.on('progress', (progress) => {
    const kind = getStatus()?.state.kind
    if (kind === 'checking' || kind === 'downloading') onStatus({ state: { kind: 'downloading', progress } })
  })
  updater.on('none', () => {
    stagedBackup = null
    brokeOff = 0
    settle({ kind: 'idle' })
  })
  updater.on('downloaded', (version) => {
    stagedBackup = null
    brokeOff = 0
    // Keep periodic checks active so newer releases published before restart can replace this staged build.
    settle({ kind: 'ready', version })
  })
  updater.on('error', (error) => {
    const { kind } = getStatus()?.state ?? {}
    if (READ_ONLY.test(error.message)) {
      stagedBackup = null
      onStopAuto()
      onStatus({ state: { kind: 'elsewhere' } })
      return
    }
    // The updater says so only here when it cannot start the installer.
    if (isRestarting() && kind === 'ready') return onNotInstalled()
    if (stagedBackup !== null) {
      // On macOS, Squirrel.Mac preserves ShipItState.plist and g_update_available stays true across errors.
      const fallback = stagedBackup
      stagedBackup = null
      settle({ kind: 'ready', version: fallback })
      return
    }
    if (kind === 'downloading') {
      brokeOff += 1
      settle({ kind: 'failed', message: messageOf(error), brokeOff })
      return
    }
    void fetchFeed(url, 'HEAD').then((response) =>
      settle(response?.status === 404 ? { kind: 'idle' } : { kind: 'failed', message: messageOf(error) }),
    )
  })

  const check = async (): Promise<void> => {
    if (isRestarting()) return
    const status = getStatus()
    if (!status) return
    const { state, waitingFor } = status
    if (state.kind === 'idle' || state.kind === 'failed') {
      stagedBackup = null
      onStatus({ state: { kind: 'checking' } })
      try {
        updater.check()
      } catch (error) {
        settle({ kind: 'failed', message: messageOf(error) })
      }
      return
    }
    if (state.kind !== 'ready' || waitingFor !== null || peeking) return

    const staged = state.version
    peeking = true
    let response: { status: number; body: string } | null = null
    try {
      response = await fetchFeed(url, 'GET')
    } finally {
      peeking = false
    }
    if (isRestarting()) return
    const current = getStatus()
    if (current?.state.kind !== 'ready' || current.state.version !== staged || current.waitingFor !== null) return
    if (!response || response.status < 200 || response.status >= 300) return

    const latest = versionInFeed(response.body, platform)
    if (!latest || !isNewer(latest, staged)) {
      onStatus({ checkedAt: now() })
      return
    }

    stagedBackup = platform === 'darwin' ? staged : null
    onStatus({ state: { kind: 'checking' } })
    try {
      updater.check()
    } catch (error) {
      if (stagedBackup !== null) {
        const fallback = stagedBackup
        stagedBackup = null
        settle({ kind: 'ready', version: fallback })
      } else {
        settle({ kind: 'failed', message: messageOf(error) })
      }
    }
  }

  return { check }
}
