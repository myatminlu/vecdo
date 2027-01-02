// What a release of Vecdo carries so that Vecdo can update itself, and where the app finds it. No Electron here, so that
// the script that makes a release and the tests use it too.
//
// On macOS, Squirrel.Mac of Electron reads a feed, a JSON file in each GitHub Release, downloads the delta from the
// running version when the feed has one and else the whole app as a zip, checks its digest and that Apple's signature is
// of the same developer, and installs it when the app restarts.

import type { InstallNow } from '@vecdo/protocol'

/** Where the releases of Vecdo are. */
export const RELEASES = 'https://github.com/myatminlu/vecdo/releases'

/** The Macs a release is made for: with Apple silicon, and with Intel. */
export type MacArch = 'arm64' | 'x64'

export const isMacArch = (arch: string): arch is MacArch => arch === 'arm64' || arch === 'x64'

/** The feed of the Macs of one kind, in every release. */
export const feedName = (arch: MacArch) => `RELEASES-darwin-${arch}.json`

/** The feed of the newest release. GitHub never counts a draft or a pre-release as the newest. */
export const feedUrl = (arch: MacArch) => `${RELEASES}/latest/download/${feedName(arch)}`

/** What electron-updater reads in the newest release for Windows: the version and the digest of its installer. */
export const WINDOWS_FEED = `${RELEASES}/latest/download/latest.yml`

/**
 * How Vecdo itself asks for a feed or a file of a release. GitHub gives everybody who asks a cookie with a random number
 * (`_octo`, for a year), by which it would know this installation again: none is kept, and none is sent.
 */
export const ASK_AS_ANYBODY = { cache: 'no-store', credentials: 'omit' } as const

/** The whole app as a zip, like Vecdo-0.2.0-arm64-mac.zip. */
export const zipName = (version: string, arch: MacArch) => `Vecdo-${version}-${arch}-mac.zip`

/** What changed since one version, like Vecdo-0.1.0-to-0.2.0-arm64.delta. */
export const deltaName = (from: string, version: string, arch: MacArch) => `Vecdo-${from}-to-${version}-${arch}.delta`

/** The page of a release, for "What's new". */
export const releasePage = (version: string) => `${RELEASES}/tag/v${version}`

/** A file of a release, as the feed names it. `sha256` in hex. */
export interface Download {
  url: string
  sha256: string
  size: number
}

/** The feed in the JSON file format of Squirrel.Mac, with the one release it offers. */
export interface Feed {
  currentRelease: string
  releases: {
    version: string
    updateTo: Download & {
      version: string
      name: string
      pub_date: string
      /** Squirrel.Mac takes it instead of the zip when `from_version` is the CFBundleVersion of the running app. */
      delta?: Download & { from_version: string }
    }
  }[]
}

/** A version that Squirrel.Mac and the tags of GitHub both read the same way: numbers only, like 0.2.0. */
export const isReleaseVersion = (version: string) => /^\d+\.\d+\.\d+$/.test(version)

/** The feed of a release: its zip, and the delta from the version before it when there is one. */
export function feedOf({
  version,
  date,
  zip,
  delta,
}: {
  version: string
  date: Date
  zip: Download
  delta?: Download & { from: string }
}): Feed {
  if (!isReleaseVersion(version)) throw new Error(`A release has a version like 0.2.0, not ${version}`)
  if (delta && delta.from === version) throw new Error(`A delta from ${version} to itself updates nothing`)
  const download = ({ url, sha256, size }: Download) => {
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`Not a SHA-256 in hex: ${sha256}`)
    if (!Number.isSafeInteger(size) || size <= 0) throw new Error(`Not the size of a file: ${size}`)
    return { url, sha256, size }
  }
  return {
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          name: `Vecdo ${version}`,
          pub_date: date.toISOString(),
          ...download(zip),
          ...(delta && { delta: { from_version: delta.from, ...download(delta) } }),
        },
      },
    ],
  }
}

/** How often Vecdo looks for a new version by itself, after it looked when it started. */
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

/** How far the download of a new version is, in bytes. All of it there, it is still checked and unpacked. */
export interface DownloadProgress {
  /** The version it downloads, `null` when the updater does not name it. */
  version: string | null
  received: number
  total: number
}

/** Where the app is with new versions of itself. */
export type UpdateState =
  /** It cannot update itself: built on this computer, or on a system that has no updates yet. */
  | { kind: 'unsupported'; why: 'built-here' | 'system' }
  /** It cannot replace itself where it is, like in the .dmg or in Downloads. */
  | { kind: 'elsewhere' }
  | { kind: 'idle' }
  | { kind: 'checking' }
  /** `progress`: how far it is, once something came. */
  | { kind: 'downloading'; progress?: DownloadProgress }
  /** Downloaded and checked: it installs when the app restarts. */
  | { kind: 'ready'; version: string }
  /** `brokeOff`: how many downloads of it broke off one after the other, when it was not the looking that failed. */
  | { kind: 'failed'; message: string; brokeOff?: number }

/** What the window knows about the updates of Vecdo. */
export interface UpdateStatus {
  /** The version that runs. */
  version: string
  /** Whether Vecdo looks for new versions by itself. Off, it only looks when the user asks. */
  auto: boolean
  /** When it last looked, `null` before. */
  checkedAt: number | null
  state: UpdateState
  /** The version before, on the first start after an update, until the user closes the note. */
  updatedFrom: string | null
  /** The version that a restart should have installed, when this one still runs, until the user closes the note. */
  notInstalled: string | null
  /** How many tasks a restart waits for, after "When they are done". `null`: no restart waits. */
  waitingFor: number | null
  /** What else that restart waits for: what the engine installs or updates. */
  installing?: InstallNow[]
}

/**
 * When the app restarts into the new version, or moves itself to Applications. `ask`: only when the engine runs no task,
 * else it says how many it runs. `now`: also then, and the tasks go on after the restart. `idle`: when they are done, and
 * nothing is installed or updated.
 */
export type RestartWhen = 'ask' | 'now' | 'idle'

/** The version in the name of a release, like "Vecdo 0.2.0", which Squirrel.Mac gives when the update is ready. */
export const versionInName = (name: string) => name.match(/\d+\.\d+\.\d+/)?.[0] ?? null

/** The version that a restart should have installed (`installing`), when a start finds that `version` still runs. */
export const notInstalledOf = (installing: unknown, version: string): string | null =>
  typeof installing === 'string' && isReleaseVersion(installing) && isNewer(installing, version) ? installing : null

/** What version a release feed offers, from Squirrel.Mac JSON or electron-updater `latest.yml`. */
export function versionInFeed(body: string, platform: 'darwin' | 'win32'): string | null {
  if (platform === 'darwin') {
    try {
      const parsed = JSON.parse(body) as { currentRelease?: unknown }
      return typeof parsed?.currentRelease === 'string' && isReleaseVersion(parsed.currentRelease)
        ? parsed.currentRelease
        : null
    } catch {
      return null
    }
  }
  const match = /^version:\s*['"]?(\d+\.\d+\.\d+)['"]?\s*$/m.exec(body)
  return match?.[1] && isReleaseVersion(match[1]) ? match[1] : null
}

/** Whether `version` comes after `than`, number by number, like 0.10.0 after 0.9.0. */
export function isNewer(version: string, than: string): boolean {
  const a = version.split('.').map(Number)
  const b = than.split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return false
}
