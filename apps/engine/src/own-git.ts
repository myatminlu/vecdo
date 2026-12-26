import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Result } from '@vecdo/protocol'
import { type FixedFile, type Getting, getFile, isDiskFull, whyNotGot } from './downloads.ts'
import { createOwn, makeOwnFolder } from './own-files.ts'
import { foundProgram, freeOn, isWindows } from './platform.ts'

// The git that Vecdo gets by itself on a Windows without one, as the owner decided on 2026-12-26: every task needs git,
// and nobody should have to know that. It is the portable Git for Windows of its maker, in Vecdo's data folder:
// - It needs no administrator and asks nothing. The installer of the same maker always asks an administrator (UAC), and
//   winget starts that one.
// - It brings Git Bash, which the smaller MinGit does not.
// - Nothing in the guard writes in the data folder (`keepData`), so no agent changes the git that the engine runs.
// - A git that is there, or that the user installs later, is always used before it, and never changed.
// Which one it is and its SHA-256 are written here: another one never runs. A newer Vecdo with a newer one here gets that
// one by itself (`isOldGit`), so that a security hole of git does not stay.

/** A git to get: a file that unpacks itself into a folder beside it, and how it does so without asking. */
export interface GitRelease extends FixedFile {
  version: string
  /** How much room it takes once it is unpacked, in bytes. */
  unpacked: number
  unpack: (file: string) => string[]
  /** What its own settings say from then on, never those of the user. */
  settings: Record<string, string>
  /** What installs the same git for the whole computer, where Vecdo cannot get it itself. `null`: nothing does. */
  installer: () => string[] | null
}

const VERSION = '2.56.1.2'
const FILES: Partial<Record<NodeJS.Architecture, Pick<GitRelease, 'bytes' | 'sha256'> & { name: string }>> = {
  x64: {
    name: `PortableGit-${VERSION}-64-bit.7z.exe`,
    bytes: 69_576_064,
    sha256: '61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391',
  },
  arm64: {
    name: `PortableGit-${VERSION}-arm64.7z.exe`,
    bytes: 66_947_504,
    sha256: '6f417e0941afd7fb2db81ffea2984bb77b8df23e595cb183bc38fb3b6d43e30e',
  },
}

/** The one for x64 took 426 MB on the Windows of GitHub on 2026-12-26. */
const UNPACKED = 500_000_000

/**
 * What the installer of Git for Windows sets, and the portable one does not: the sign-ins of its credential manager,
 * where the portable one asks in a window which to take, the certificates that Windows trusts, and the line ends that
 * the repositories of this user have from any other git on Windows.
 */
const SETTINGS = { 'credential.helper': 'manager', 'http.sslBackend': 'schannel', 'core.autocrlf': 'true' }

/** The git that Vecdo gets on this computer, `null` where it gets none. */
export function gitRelease(): GitRelease | null {
  const file = isWindows ? FILES[process.arch] : undefined
  if (!file) return null
  return {
    ...{ version: VERSION, bytes: file.bytes, sha256: file.sha256, unpacked: UNPACKED },
    address: `https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/${file.name}`,
    // Where GitHub keeps the files of its releases.
    hosts: ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'],
    // Without its questions and its window. Without a folder, whose name it could read wrongly, it takes its own.
    unpack: (exe) => [exe, '-y', '-gm2'],
    settings: SETTINGS,
    // winget as it was found when the engine started, never by its name (`findPrograms`).
    installer: () => {
      const winget = foundProgram('winget')
      if (!winget) return null
      return [
        ...[winget, 'install', '--id', 'Git.Git', '--exact', '--version', VERSION, '--source', 'winget'],
        ...['--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'],
      ]
    },
  }
}

/** The way out for the user where Vecdo cannot get it, after why it could not. */
export const GIT_BY_HAND = 'Or install Git for Windows yourself, from https://git-scm.com/downloads/win.'

/** Where the copies are in the data folder, each in a folder of its own with its version. */
const FOLDER = 'git'
/** The file that says that a copy is whole and was tried: one that broke off half way has none. */
const WHOLE = 'whole'
const gitIn = (copy: string) => join(copy, 'PortableGit', 'cmd', isWindows ? 'git.exe' : 'git')
const settingsIn = (copy: string) => join(copy, 'PortableGit', 'etc', 'gitconfig')

/** The copies of git in the data folder that are whole, the newest first. */
function copies(dataDir: string): string[] {
  const madeAt = (copy: string) => statSync(join(copy, WHOLE), { throwIfNoEntry: false })?.mtimeMs ?? 0
  try {
    return readdirSync(join(dataDir, FOLDER))
      .map((name) => join(dataDir, FOLDER, name))
      .filter((copy) => existsSync(join(copy, WHOLE)) && existsSync(gitIn(copy)))
      .sort((one, other) => madeAt(other) - madeAt(one))
  } catch {
    return [] // Vecdo never got one
  }
}

/** The git that Vecdo got itself, `null` when it has none. */
export function ownGit(dataDir: string): string | null {
  const [newest] = copies(dataDir)
  return newest ? gitIn(newest) : null
}

/** Whether Vecdo has a git of its own, but not the one that this version of Vecdo gets. */
export function isOldGit(dataDir: string, release: GitRelease | null): boolean {
  const [newest] = copies(dataDir)
  return !!release && !!newest && !basename(newest).startsWith(`${release.version}-`)
}

/** Removes what is left of older copies and of those that broke off. When the engine starts, so that nothing uses them. */
export function tidyOwnGits(dataDir: string): void {
  const [newest] = copies(dataDir)
  let names: string[] = []
  try {
    names = readdirSync(join(dataDir, FOLDER))
  } catch {
    return // Vecdo never got one
  }
  for (const name of names) {
    const copy = join(dataDir, FOLDER, name)
    // In the background, because it has thousands of files. One that a program still uses goes the next time.
    if (copy !== newest) void rm(copy, { recursive: true, force: true }).catch(() => {})
  }
}

/** How far the git is that comes now, from 0 to 1, where 1 is the unpacking. `null` when none comes. */
let part: number | null = null
export const gitProgress = (): number | null => part

/** Runs `work`, which gets git where there is none in one way or another, and until it ends git is one that comes. */
export async function whileGitComes<T>(work: (progress: (now: number) => void) => Promise<T>): Promise<T> {
  part = 0
  try {
    return await work((now) => {
      part = now
    })
  } finally {
    part = null
  }
}

type Run = (command: string[], cwd: string) => Promise<Result<'agent.install'>>

/** `full`: the disk has no room for it, so nothing else gets it there either. */
type Got = Result<'agent.install'> & { full?: true }

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`
/** With less than this a disk is full: what broke off then had no room. */
const FULL = 50_000_000

/** Gets git, tries it, and only then lets the engine find it. It never throws for what can go wrong on a computer. */
export async function getGit(
  release: GitRelease,
  dataDir: string,
  run: Run,
  { free = freeOn, ...getting }: Getting & { free?: typeof freeOn | undefined },
): Promise<Got> {
  // Before the download, which has room where the unpacking, seven times as large, has none any more. A disk that does
  // not say how much is free is tried.
  const needs = release.bytes + release.unpacked
  const room = (await free(dataDir)) ?? needs
  if (room < needs) {
    const output = `Git needs ${megabytes(needs)} on the disk, and only ${megabytes(room)} are free. Make room on it, then try again.`
    return { ok: false, full: true, output }
  }
  const copy = join(dataDir, FOLDER, `${release.version}-${randomUUID().slice(0, 8)}`)
  if (!makeOwnFolder(copy, dataDir)) throw new Error(`${copy} could not be made`)
  const file = join(copy, basename(new URL(release.address).pathname))
  let whole = false
  try {
    try {
      await getFile(release, file, getting)
    } catch (error) {
      if (getting.signal?.aborted) return { ok: false, output: 'Vecdo is shutting down.' }
      const output = `Vecdo could not download Git: ${whyNotGot(error, release)}`
      return { ok: false, output, ...(isDiskFull(error) ? { full: true } : {}) }
    }
    let done = await run(release.unpack(file), copy)
    for (const [name, value] of Object.entries(release.settings)) {
      if (done.ok) done = await run([gitIn(copy), 'config', '--file', settingsIn(copy), name, value], copy)
    }
    if (done.ok) done = await run([gitIn(copy), '--version'], copy)
    if (!done.ok) {
      // It unpacks without a word, also when another program took the room meanwhile.
      if (((await free(dataDir)) ?? FULL) < FULL) {
        const output = 'Vecdo downloaded Git, but the disk is full. Make room on it, then try again.'
        return { ok: false, full: true, output }
      }
      const said = done.output.split('\n').filter(Boolean).at(-1)
      return {
        ok: false,
        output: `Vecdo downloaded Git, but this computer did not let it start${said ? ` (${said})` : ''}: its antivirus or a policy may have stopped it.`,
      }
    }
    createOwn(join(copy, WHOLE), `${release.version}\n`)
    whole = true
    return { ok: true, output: done.output }
  } finally {
    try {
      if (whole) rmSync(file, { force: true })
      else await rm(copy, { recursive: true, force: true, maxRetries: 5 })
    } catch {
      // Held by something, like an antivirus that looks at it: gone the next time the engine starts.
    }
  }
}
