import { join } from 'node:path'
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
import { foundProgram, isWindows, systemProgram, takeProgram } from './platform.ts'

// The GitHub CLI, `gh`, that Vecdo gets on a computer without one, once the user pressed "Connect GitHub"
// (github-sign-in.ts): that of GitHub itself, a fixed file (own-programs.ts). It signs in to GitHub and keeps that
// sign-in, so that Vecdo never sees it. One of the user always counts more, also one that they install later.

const VERSION = '2.108.0'
const FILES: Record<string, Pick<OwnRelease, 'bytes' | 'sha256'> & { name: string }> = {
  'darwin-arm64': {
    name: `gh_${VERSION}_macOS_arm64.zip`,
    bytes: 14_320_655,
    sha256: '1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509',
  },
  'darwin-x64': {
    name: `gh_${VERSION}_macOS_amd64.zip`,
    bytes: 15_944_025,
    sha256: '6cbee34b495083414c5d24539741b1cd0628ac96f8ee1007ca205f1a4a3f50c4',
  },
  'win32-x64': {
    name: `gh_${VERSION}_windows_amd64.zip`,
    bytes: 15_420_133,
    sha256: 'fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7',
  },
  'win32-arm64': {
    name: `gh_${VERSION}_windows_arm64.zip`,
    bytes: 13_839_077,
    sha256: 'b5c83ab9c836e89ebbe779902495565903b9eddf98688c7bf4af8898693c087e',
  },
}
/** The largest one took 43 MB. */
const UNPACKED = 45_000_000

/** The GitHub CLI that Vecdo gets on this computer, `null` where it gets none. */
export function ghRelease(): OwnRelease | null {
  const file = FILES[`${process.platform}-${process.arch}`]
  if (!file) return null
  return {
    ...{ version: VERSION, bytes: file.bytes, sha256: file.sha256, unpacked: UNPACKED },
    address: `https://github.com/cli/cli/releases/download/v${VERSION}/${file.name}`,
    hosts: ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'],
    // The tar of both systems reads a zip too. That for a Mac has all in a folder with its version, that for Windows not.
    unpack: (zip) =>
      isWindows
        ? [systemProgram('tar.exe'), '-xf', zip]
        : [systemProgram('tar'), '-xf', zip, '--strip-components', '1'],
  }
}

const GH: OwnProgram = {
  name: 'GitHub’s own tool',
  folder: 'github-cli',
  at: (copy) => join(copy, isWindows ? 'bin/gh.exe' : 'bin/gh'),
}

/** The one that Vecdo got itself, `null` when it has none. */
export const ownGh = (dataDir: string): string | null => ownCopy(GH, dataDir)

/** When the engine starts: the one that Vecdo got before, where the user has none. */
export function findGh(dataDir: string): void {
  const own = foundProgram('gh') ? null : ownGh(dataDir)
  if (own) takeProgram('gh', own)
}

/** Whether Vecdo has one of its own, but not the one that this version of Vecdo gets. */
export const isOldGh = (dataDir: string, release: OwnRelease | null): boolean => isOldCopy(GH, dataDir, release)

/** Removes what is left of older copies and of those that broke off. When the engine starts, so that nothing uses them. */
export const tidyOwnGhs = (dataDir: string): void => tidyCopies(GH, dataDir)

/** Gets it, tries it, and only then lets the engine find it. It never throws for what can go wrong on a computer. */
export const getGh = (release: OwnRelease, dataDir: string, run: Run, getting: GettingCopy): Promise<Got> =>
  getCopy(GH, release, dataDir, run, getting)
