import { dirname, join } from 'node:path'
import type { Result } from '@vecdo/protocol'
import { createOwn, makeOwnFolder } from './own-files.ts'
import {
  type GettingCopy,
  type Got,
  getCopy,
  isOldCopy,
  type OwnProgram,
  type OwnRelease,
  ownCopy,
  type Run,
  tidyCopies,
} from './own-programs.ts'
import { foundProgram, isWindows, systemProgram } from './platform.ts'

// The git that Vecdo gets on a computer without one (own-programs.ts), because every task needs git and nobody should
// have to know that. A git that is there, or that the user installs later, is always used before it, and never changed.
// A newer Vecdo with a newer one here gets that one by itself (`isOldGit`), so that a security hole of git does not stay.
//
// On Windows it comes by itself, as the owner decided on 2026-12-26: the portable Git for Windows of its maker.
// - It needs no administrator and asks nothing. The installer of the same maker always asks an administrator (UAC), and
//   winget starts that one.
// - It brings Git Bash, which the smaller MinGit does not.
// On a Mac it comes only once the user pressed "Install git": the one that GitHub Desktop brings along. Apple's own comes
// only with its developer tools, through a window of Apple, and those take more than a gigabyte.

/** A git to get, and what its own settings say. */
export interface GitRelease extends OwnRelease {
  /** What its own settings say from then on, never those of the user. */
  settings: Record<string, string>
  /** What installs the same git for the whole computer, where Vecdo cannot get it itself. `null`: nothing does. */
  installer: () => string[] | null
  /** Who it is from, for the user, before they press the button that gets it. Without it Vecdo gets it by itself. */
  from?: string
  /** Makes the folders that the unpacking needs. */
  prepare?: (copy: string) => void
  /** What it needs besides what was unpacked. */
  complete?: (copy: string) => void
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

/** Where GitHub keeps the files of its releases. */
const HOSTS = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']

const MAC_VERSION = '2.56.1'
const MAC_FILES: typeof FILES = {
  arm64: {
    name: `dugite-native-v${MAC_VERSION}-43cd244-macOS-arm64.tar.gz`,
    bytes: 63_505_301,
    sha256: '50d3cc0c2370304a137f52083912607b458fd05b2e1fed323379a8d264b5582a',
  },
  x64: {
    name: `dugite-native-v${MAC_VERSION}-43cd244-macOS-x64.tar.gz`,
    bytes: 67_474_483,
    sha256: '4522e2bdcc52c8f205f5fe561d337a24fa0a16d190ac47eb85fcc09a5fdb9da4',
  },
}
/** The larger one, for a Mac with an Apple chip, took 157 MB. */
const MAC_UNPACKED = 160_000_000

/**
 * That git looks for its parts where it was built, and not where it is. So it starts through this, which says where they
 * are, as GitHub Desktop does it. Its own settings take in those that the user has for the whole Mac.
 */
const MAC_START = `#!/bin/sh
root=\${0%/*}/..
GIT_EXEC_PATH=$root/libexec/git-core GIT_TEMPLATE_DIR=$root/share/git-core/templates
GIT_CONFIG_SYSTEM=\${GIT_CONFIG_SYSTEM-$root/etc/gitconfig}
export GIT_EXEC_PATH GIT_TEMPLATE_DIR GIT_CONFIG_SYSTEM
exec "$root/bin/git" "$@"
`

function macRelease(): GitRelease | null {
  const file = MAC_FILES[process.arch]
  if (!file) return null
  return {
    ...{ version: MAC_VERSION, bytes: file.bytes, sha256: file.sha256, unpacked: MAC_UNPACKED, hosts: HOSTS },
    address: `https://github.com/desktop/dugite-native/releases/download/v${MAC_VERSION}-1/${file.name}`,
    from: 'GitHub Desktop',
    prepare: (copy) => {
      if (!makeOwnFolder(dirname(gitIn(copy)), copy)) throw new Error(`${dirname(gitIn(copy))} could not be made`)
    },
    unpack: (file) => [systemProgram('tar'), '-xzf', file, '-C', TOP],
    complete: (copy) => createOwn(gitIn(copy), MAC_START, 0o755),
    ...{ settings: {}, installer: () => null },
  }
}

/** The git that Vecdo gets on this computer, `null` where it gets none. */
export function gitRelease(): GitRelease | null {
  if (process.platform === 'darwin') return macRelease()
  const file = isWindows ? FILES[process.arch] : undefined
  if (!file) return null
  return {
    ...{ version: VERSION, bytes: file.bytes, sha256: file.sha256, unpacked: UNPACKED, hosts: HOSTS },
    address: `https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/${file.name}`,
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
export const GIT_BY_HAND = isWindows
  ? 'Or install Git for Windows yourself, from https://git-scm.com/downloads/win.'
  : 'Or run "xcode-select --install" in the Terminal, which installs the git of Apple.'

/** The folder in a copy that has all of git. */
const TOP = 'PortableGit'
const gitIn = (copy: string) => join(copy, TOP, 'cmd', isWindows ? 'git.exe' : 'git')
const settingsIn = (copy: string) => join(copy, TOP, 'etc', 'gitconfig')
const GIT: OwnProgram = { name: 'Git', folder: 'git', at: gitIn }

/** The git that Vecdo got itself, `null` when it has none. */
export const ownGit = (dataDir: string): string | null => ownCopy(GIT, dataDir)

/** Whether Vecdo has a git of its own, but not the one that this version of Vecdo gets. */
export const isOldGit = (dataDir: string, release: GitRelease | null): boolean => isOldCopy(GIT, dataDir, release)

/** Removes what is left of older copies and of those that broke off. When the engine starts, so that nothing uses them. */
export const tidyOwnGits = (dataDir: string): void => tidyCopies(GIT, dataDir)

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

/** Gets git, tries it, and only then lets the engine find it. It never throws for what can go wrong on a computer. */
export function getGit(
  release: GitRelease,
  dataDir: string,
  run: Run,
  getting: Omit<GettingCopy, 'prepare' | 'finish'>,
): Promise<Got> {
  const finish = async (copy: string) => {
    release.complete?.(copy)
    let done: Result<'agent.install'> = { ok: true, output: '' }
    for (const [name, value] of Object.entries(release.settings)) {
      if (done.ok) done = await run([gitIn(copy), 'config', '--file', settingsIn(copy), name, value], copy)
    }
    return done
  }
  return getCopy(GIT, release, dataDir, run, { ...getting, prepare: release.prepare, finish })
}
