// What a release of Vecdo carries so that Vecdo can update itself, and where the app finds it. No Electron here, so that
// the script that makes a release and the tests use it too.
//
// On macOS, Squirrel.Mac of Electron reads a feed, a JSON file in each GitHub Release, downloads the delta from the
// running version when the feed has one and else the whole app as a zip, checks its digest and that Apple's signature is
// of the same developer, and installs it when the app restarts.

/** Where the releases of Vecdo are. */
export const RELEASES = 'https://github.com/myatminlu/vecdo/releases'

/** The Macs a release is made for: with Apple silicon, and with Intel. */
export type MacArch = 'arm64' | 'x64'

export const isMacArch = (arch: string): arch is MacArch => arch === 'arm64' || arch === 'x64'

/** The feed of the Macs of one kind, in every release. */
export const feedName = (arch: MacArch) => `RELEASES-darwin-${arch}.json`

/** The feed of the newest release. GitHub never counts a draft or a pre-release as the newest. */
export const feedUrl = (arch: MacArch) => `${RELEASES}/latest/download/${feedName(arch)}`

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
