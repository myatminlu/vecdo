// Makes what a GitHub Release needs so that Vecdo updates itself, for the Macs of one kind, from the app that `pnpm dmg`
// made: the app as a zip, a delta from the version before it, and the feed that Squirrel.Mac of Electron reads (see
// src/shared/updates.ts). They go to dist/release.
//
//   node scripts/update-files.mjs --arch arm64
//
// The delta is made from the newest release on GitHub: its own feed names its zip, whose digest is checked. With
// `--previous <zip or app>` it is made from that one, and with `--previous none` there is none. `--base-url` is where the
// files will be, the release of this version on GitHub unless said otherwise, like a server on this Mac for a test.
//
// BinaryDelta of Sparkle (MIT) makes the delta. It is only used here, and the app does not carry it: Squirrel.Mac applies
// it. It is checked against the digest of its release, and kept for the next time.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  deltaName,
  feedName,
  feedOf,
  feedUrl,
  isMacArch,
  isReleaseVersion,
  RELEASES,
  zipName,
} from '../src/shared/updates.ts'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const SPARKLE = {
  version: '2.10.1',
  sha256: '1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27',
}

const { values: options } = parseArgs({
  options: {
    arch: { type: 'string', default: process.arch },
    app: { type: 'string' },
    previous: { type: 'string', default: 'latest' },
    'base-url': { type: 'string' },
    out: { type: 'string', default: join(desktop, 'dist', 'release') },
  },
})
const { arch, out } = options
if (process.platform !== 'darwin') throw new Error('The files of a Mac release are made on a Mac')
if (!isMacArch(arch)) throw new Error(`--arch is arm64 or x64, not ${arch}`)

const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })
const read = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const megabytes = (bytes) => `${(bytes / 1_000_000).toFixed(1)} MB`

/** A value of the Info.plist of an app. */
const plist = (app, key) =>
  read('plutil', ['-extract', key, 'raw', '-o', '-', join(app, 'Contents', 'Info.plist')]).trim()

/** The SHA-256 in hex and the size of a file. */
async function digestOf(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return { sha256: hash.digest('hex'), size: lstatSync(file).size }
}

/** Downloads a file of the web to `file`. */
async function download(url, file) {
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`Could not download ${url}: ${response.status}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file))
}

/**
 * Files that others than the owner may change. A delta only fits an app that is the same to the byte, modes included, so
 * the app has none of them, like on the Macs that install it.
 */
function writableByOthers(folder) {
  const found = []
  for (const name of readdirSync(folder, { recursive: true })) {
    const stat = lstatSync(join(folder, name))
    if (!stat.isSymbolicLink() && (stat.mode & 0o022) !== 0) found.push(name)
  }
  return found
}

/** The app in a zip of a release, unpacked in a folder of its own. */
function unzip(zip, folder) {
  run('ditto', ['-x', '-k', zip, folder])
  const app = readdirSync(folder).find((name) => name.endsWith('.app'))
  if (!app) throw new Error(`${basename(zip)} has no app in it`)
  return join(folder, app)
}

/** The zip of the newest release on GitHub in `folder`, checked against its feed, or `null` before the first release. */
async function newestRelease(folder) {
  const response = await fetch(feedUrl(arch))
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Could not read the feed of the newest release: ${response.status}`)
  const { updateTo } = (await response.json()).releases[0]
  const zip = join(folder, basename(new URL(updateTo.url).pathname))
  await download(updateTo.url, zip)
  const { sha256, size } = await digestOf(zip)
  if (sha256 !== updateTo.sha256 || size !== updateTo.size)
    throw new Error(`${basename(zip)} is not the one its feed names`)
  return zip
}

/** The app of the version before this one, for the delta, or `null` for none. */
async function previousApp(folder) {
  if (options.previous === 'none') return null
  if (options.previous.endsWith('.app')) return options.previous
  const zip = options.previous === 'latest' ? await newestRelease(folder) : options.previous
  return zip && unzip(zip, join(folder, 'app'))
}

/** BinaryDelta of Sparkle, from its release on GitHub, kept for the next time. */
async function binaryDelta() {
  const folder = join(homedir(), 'Library/Caches/vecdo-build', `sparkle-${SPARKLE.version}`)
  const tool = join(folder, 'bin', 'BinaryDelta')
  if (existsSync(tool)) return tool
  mkdirSync(folder, { recursive: true })
  const archive = join(folder, `Sparkle-${SPARKLE.version}.tar.xz`)
  await download(
    `https://github.com/sparkle-project/Sparkle/releases/download/${SPARKLE.version}/${basename(archive)}`,
    archive,
  )
  if ((await digestOf(archive)).sha256 !== SPARKLE.sha256) {
    rmSync(archive)
    throw new Error(`${basename(archive)} is not the one of Sparkle`)
  }
  run('tar', ['-xJf', archive, '-C', folder, 'bin/BinaryDelta', 'LICENSE'])
  rmSync(archive)
  return tool
}

const app = options.app ?? join(desktop, 'dist', 'app.noindex', `Vecdo-darwin-${arch}`, 'Vecdo.app')
if (!existsSync(app)) throw new Error(`There is no ${app}. Make it first: VECDO_ARCH=${arch} pnpm dmg`)
const version = plist(app, 'CFBundleShortVersionString')
if (!isReleaseVersion(version)) throw new Error(`A release has a version like 0.2.0, not ${version}`)
// Squirrel.Mac compares the CFBundleVersion of the running app with the version that a delta is from.
if (plist(app, 'CFBundleVersion') !== version) throw new Error(`The CFBundleVersion of ${app} is not ${version}`)
run('codesign', ['--verify', '--deep', '--strict', app])
const writable = writableByOthers(app)
if (writable.length > 0) throw new Error(`Others may change ${writable.length} files of the app, like ${writable[0]}`)

const baseUrl = (options['base-url'] ?? `${RELEASES}/download/v${version}`).replace(/\/$/, '')
mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'vecdo-update-files-'))
try {
  const zip = join(out, zipName(version, arch))
  rmSync(zip, { force: true })
  // ditto keeps the links of the frameworks and the signatures, which a plain zip would break.
  run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip])
  const zipped = await digestOf(zip)

  let delta
  const previous = await previousApp(work)
  if (previous) {
    const from = plist(previous, 'CFBundleVersion')
    if (from === version) throw new Error(`The release before is ${version} already. Raise the version first.`)
    const tool = await binaryDelta()
    const file = join(out, deltaName(from, version, arch))
    rmSync(file, { force: true })
    run(tool, ['create', '--version', '4', '--compression', 'lzma', previous, app, file])
    // Applied to the version before, it gives this app, or BinaryDelta says why not.
    run(tool, ['apply', previous, join(work, 'applied.app'), file])
    delta = { from, url: `${baseUrl}/${basename(file)}`, ...(await digestOf(file)) }
  }

  const feed = feedOf({ version, date: new Date(), zip: { url: `${baseUrl}/${basename(zip)}`, ...zipped }, delta })
  writeFileSync(join(out, feedName(arch)), `${JSON.stringify(feed, null, 2)}\n`)
  console.log(`Vecdo ${version} for ${arch === 'arm64' ? 'Apple silicon' : 'Intel'} in ${out}:`)
  console.log(`  ${basename(zip)}  ${megabytes(zipped.size)}`)
  if (delta) console.log(`  ${basename(delta.url)}  ${megabytes(delta.size)}, from ${delta.from}`)
  else console.log('  no delta, so every Mac downloads the whole app')
  console.log(`  ${feedName(arch)}, with the files at ${baseUrl}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
