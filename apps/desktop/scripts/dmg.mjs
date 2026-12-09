// Makes Vecdo.app and Vecdo.dmg for this Mac from what `electron-vite build` put in out/. `pnpm dmg` runs it after the
// build.
//
// With a "Developer ID Application" certificate in the keychain, the app and the .dmg are signed with it, and with the
// profile of notarytool `vecdo-notary` Apple notarizes both, so that they open on every Mac. Without the certificate,
// the app is signed by nobody, which is enough on the Mac that made it. `VECDO_SIGN_IDENTITY` and
// `VECDO_NOTARY_PROFILE` choose others. The passwords stay in the keychain: this script only knows their names.
//
// The engine runs in the Node.js of the computer, which does not strip the types of files in node_modules. So the app
// keeps the layout of the repository: the packages next to node_modules, linked the way pnpm links them.
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packager } from '@electron/packager'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(desktop, '../..')
const dist = join(desktop, 'dist')
const stage = join(tmpdir(), `vecdo-app-${process.pid}`)
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: '1' } })
const read = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const copy = (part) => cpSync(join(root, part), join(stage, part), { recursive: true })
/** Only what Electron needs with the hardened runtime: no camera, microphone or the like. */
const ENTITLEMENTS = join(desktop, 'scripts/entitlements.plist')

if (process.platform !== 'darwin') throw new Error('A .dmg is made on a Mac')
if (!existsSync(join(desktop, 'out/main/index.js'))) throw new Error('Build the app first: pnpm build')

/** How Mach-O programs and libraries begin, of one architecture or several. */
const MACH_O = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca])

/**
 * Whether @electron/osx-sign signs this one by itself: programs, libraries and native modules, and the bundles of apps
 * and frameworks. It would sign every file that is not text, like each picture and font in node_modules, each with a
 * call to the time server of Apple; the signature of the app seals those anyway.
 */
function isCode(file) {
  if (statSync(file).isDirectory()) return true
  const head = Buffer.alloc(4)
  const fd = openSync(file, 'r')
  try {
    return readSync(fd, head, 0, 4, 0) === 4 && MACH_O.has(head.readUInt32BE(0))
  } finally {
    closeSync(fd)
  }
}

/** The certificate that signs for every Mac: the one named in VECDO_SIGN_IDENTITY, or the first Developer ID. */
function developerId() {
  if (process.env.VECDO_SIGN_IDENTITY) return process.env.VECDO_SIGN_IDENTITY
  const found = [
    ...read('security', ['find-identity', '-v', '-p', 'codesigning']).matchAll(/"(Developer ID Application: [^"]+)"/g),
  ]
  const names = [...new Set(found.map(([, name]) => name))]
  if (names.length > 1) console.log(`Signing with ${names[0]} of ${names.length}; choose with VECDO_SIGN_IDENTITY`)
  return names[0] ?? null
}

/** The profile of notarytool with the Apple ID that notarizes, when the keychain has it. */
function notaryProfile() {
  const profile = process.env.VECDO_NOTARY_PROFILE || 'vecdo-notary'
  try {
    read('xcrun', ['notarytool', 'history', '--keychain-profile', profile, '--output-format', 'json'])
    return profile
  } catch (error) {
    const why = String(error.stderr ?? error.message).trim()
    console.log(
      `Not notarized, so other Macs still block it (${why}). Save the profile once with: xcrun notarytool store-credentials ${profile} --apple-id <Apple ID> --team-id <Team ID>`,
    )
    return null
  }
}

/** Has Apple notarize a .dmg and staples the ticket to it, so that it also opens without the internet. */
function notarize(file, profile) {
  const submitted = read('xcrun', [
    'notarytool',
    'submit',
    file,
    '--keychain-profile',
    profile,
    '--wait',
    '--output-format',
    'json',
  ])
  const { id, status } = JSON.parse(submitted)
  if (status !== 'Accepted') {
    const log = read('xcrun', ['notarytool', 'log', id, '--keychain-profile', profile])
    throw new Error(`Apple did not notarize ${basename(file)}: ${status}\n${log}`)
  }
  run('xcrun', ['stapler', 'staple', file])
}

const identity = developerId()
const profile = identity ? notaryProfile() : null

try {
  // The workspace as pnpm knows it, so that the lockfile fits, with only the sources that the app needs.
  for (const file of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.npmrc', '.node-version', 'patches']) {
    if (existsSync(join(root, file))) copy(file)
  }
  for (const folder of ['apps', 'packages']) {
    for (const name of readdirSync(join(root, folder))) {
      if (existsSync(join(root, folder, name, 'package.json'))) copy(join(folder, name, 'package.json'))
    }
  }
  for (const part of [
    ...['apps/engine/src', 'apps/engine/drizzle', 'apps/engine/skills'],
    ...['packages/protocol/src', 'packages/client/src'],
  ])
    copy(part)
  copy('apps/desktop/out')
  run('pnpm', ['install', '--prod', '--frozen-lockfile', '--offline', '--filter', '@vecdo/desktop...'], stage)

  // The app starts apps/desktop/out/main/index.js, and the links of pnpm point to the packages next to it.
  const { version = '0.0.0' } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  writeFileSync(
    join(stage, 'package.json'),
    `${JSON.stringify({ name: 'vecdo', productName: 'Vecdo', version, private: true, main: 'apps/desktop/out/main/index.js' }, null, 2)}\n`,
  )

  const electron = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('electron/package.json'), 'utf8'))
  const [built] = await packager({
    dir: stage,
    out: dist,
    name: 'Vecdo',
    platform: 'darwin',
    arch: process.arch,
    electronVersion: electron.version,
    appBundleId: 'org.vecdo.desktop',
    appCategoryType: 'public.app-category.developer-tools',
    // The Node.js of the computer reads the engine, so nothing is packed into an archive, and the links stay links.
    asar: false,
    prune: false,
    derefSymlinks: false,
    overwrite: true,
    quiet: true,
    // Every program and native module in it is signed with the hardened runtime, which notarizing needs. The helpers
    // of Electron keep the entitlements that @electron/osx-sign gives them.
    ...(identity && {
      osxSign: {
        identity,
        continueOnError: false,
        ignore: (file) => !isCode(file),
        optionsForFile: (file) => (basename(file) === 'Vecdo.app' ? { entitlements: ENTITLEMENTS } : {}),
      },
    }),
    ...(profile && { osxNotarize: { keychainProfile: profile } }),
  })
  const app = join(built, 'Vecdo.app')
  // Apple Silicon only starts programs with a signature; this one is of nobody, which is enough on the Mac that made it.
  if (!identity) run('codesign', ['--force', '--deep', '--sign', '-', app])
  run('codesign', ['--verify', '--deep', '--strict', app])

  const folder = join(stage, 'dmg')
  mkdirSync(folder)
  run('ditto', [app, join(folder, 'Vecdo.app')])
  symlinkSync('/Applications', join(folder, 'Applications'))
  const dmg = join(dist, 'Vecdo.dmg')
  run('hdiutil', ['create', '-quiet', '-volname', 'Vecdo', '-srcfolder', folder, '-ov', '-format', 'UDZO', dmg])
  if (identity) run('codesign', ['--sign', identity, '--timestamp', dmg])
  if (profile) notarize(dmg, profile)
  console.log(`Made ${app}\nand ${dmg}`)
  console.log(
    profile
      ? `Signed by ${identity} and notarized by Apple: it opens on every Mac.`
      : identity
        ? `Signed by ${identity}, but not notarized: other Macs still block it.`
        : 'Signed for this Mac only: other Macs block it until it is signed with a Developer ID (see README).',
  )
} finally {
  rmSync(stage, { recursive: true, force: true })
}
