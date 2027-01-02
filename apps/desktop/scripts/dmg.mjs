// Makes Vecdo.app and Vecdo.dmg from what `electron-vite build` put in out/, for Macs with Apple silicon, or with
// `VECDO_ARCH=x64` Vecdo-Intel.dmg for Intel Macs. `pnpm dmg` runs it after the build.
//
// With a "Developer ID Application" certificate in the keychain, the app and the .dmg are signed with it, and with the
// profile of notarytool `vecdo-notary` Apple notarizes both, so that they open on every Mac. Without the certificate,
// the app is signed by nobody, which is enough on the Mac that made it. `VECDO_SIGN_IDENTITY` and
// `VECDO_NOTARY_PROFILE` choose others. The passwords stay in the keychain: this script only knows their names. For a
// test, `VECDO_NOTARY_PROFILE=none` leaves notarizing out and `VECDO_DMG=0` makes only the app. The test of updates
// (scripts/update-test.mjs) makes another app with `VECDO_APP_NAME`, `VECDO_BUNDLE_ID` and `VECDO_VERSION`, so that
// it shares nothing with the Vecdo of the user: not its data, not its settings, not its updates.
//
// A release (.github/workflows/release.yml) keeps the profile in a keychain of its own, which `VECDO_NOTARY_KEYCHAIN`
// names: notarytool looks in the iCloud keychain otherwise. With `VECDO_REQUIRE_NOTARY=1` a missing certificate or
// profile stops the build, instead of making an app that other Macs block.
//
// The engine runs in a Node.js inside the app, the one of nodejs.org of the version that builds it, so that a Mac needs
// no Node.js of its own. Node.js does not strip the types of files in node_modules, so the app keeps the layout of the
// repository: the packages next to node_modules, linked the way pnpm links them.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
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
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses'
import { packager } from '@electron/packager'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(desktop, '../..')
const dist = join(desktop, 'dist')
const stage = join(tmpdir(), `vecdo-app-${process.pid}`)
/** The Node.js for the app, which goes to Contents/Resources/node. */
const nodeHome = join(tmpdir(), `vecdo-node-${process.pid}`)
const arch = process.env.VECDO_ARCH || process.arch
const appName = process.env.VECDO_APP_NAME || 'Vecdo'
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: '1' } })
const read = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const copy = (part) => cpSync(join(root, part), join(stage, part), { recursive: true })
/** Only what Electron needs with the hardened runtime, and the microphone for the voice of the user: no camera or the like. */
const ENTITLEMENTS = join(desktop, 'scripts/entitlements.plist')
/** What Node.js needs with it: its compiler, and native modules of others, like those of nodejs.org itself. */
const NODE_ENTITLEMENTS = join(desktop, 'scripts/entitlements.node.plist')

if (process.platform !== 'darwin') throw new Error('A .dmg is made on a Mac')
if (!existsSync(join(desktop, 'out/main/index.js'))) throw new Error('Build the app first: pnpm build')
if (!['arm64', 'x64'].includes(arch)) throw new Error(`VECDO_ARCH is arm64 or x64, not ${arch}`)
const wanted = readFileSync(join(root, '.node-version'), 'utf8').trim()
if (process.versions.node.split('.')[0] !== wanted.split('.')[0]) {
  throw new Error(`Build with Node.js ${wanted}, the version the app takes with it, not ${process.version}`)
}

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

/**
 * Puts the Node.js of nodejs.org of this version for `arch` in nodeHome/node: its program and its license. The archive
 * is checked against the checksums of nodejs.org, and kept for the next time.
 */
async function bundleNode() {
  const name = `node-${process.version}-darwin-${arch}`
  const cache = join(homedir(), 'Library/Caches/vecdo-build')
  const archive = join(cache, `${name}.tar.gz`)
  if (!existsSync(archive)) {
    const base = `https://nodejs.org/dist/${process.version}`
    const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text()
    const expected = sums
      .split('\n')
      .find((line) => line.endsWith(`  ${name}.tar.gz`))
      ?.split(' ')[0]
    if (!expected) throw new Error(`nodejs.org has no ${name}.tar.gz`)
    const response = await fetch(`${base}/${name}.tar.gz`)
    if (!response.ok) throw new Error(`Could not download ${name}.tar.gz: ${response.status}`)
    const body = Buffer.from(await response.arrayBuffer())
    if (createHash('sha256').update(body).digest('hex') !== expected)
      throw new Error(`${name}.tar.gz is not the one of nodejs.org`)
    mkdirSync(cache, { recursive: true })
    writeFileSync(archive, body)
  }
  const folder = join(nodeHome, 'node')
  mkdirSync(folder, { recursive: true })
  run('tar', ['-xzf', archive, '-C', folder, '--strip-components', '1', `${name}/bin/node`, `${name}/LICENSE`])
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

/** The keychain of the profile of notarytool, when it is not the iCloud keychain. */
const NOTARY_KEYCHAIN = process.env.VECDO_NOTARY_KEYCHAIN || null
const fromKeychain = (profile) => [
  ...(NOTARY_KEYCHAIN ? ['--keychain', NOTARY_KEYCHAIN] : []),
  '--keychain-profile',
  profile,
]
const NOTARY_REQUIRED = process.env.VECDO_REQUIRE_NOTARY === '1'

/** The profile of notarytool with the Apple ID or the API key that notarizes, when the keychain has it. */
function notaryProfile() {
  const profile = process.env.VECDO_NOTARY_PROFILE || 'vecdo-notary'
  if (profile === 'none' && !NOTARY_REQUIRED) return null
  try {
    read('xcrun', ['notarytool', 'history', ...fromKeychain(profile), '--output-format', 'json'])
    return profile
  } catch (error) {
    const why = String(error.stderr ?? error.message).trim()
    if (NOTARY_REQUIRED) throw new Error(`notarytool cannot use the profile ${profile}: ${why}`)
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
    ...fromKeychain(profile),
    '--wait',
    '--output-format',
    'json',
  ])
  const { id, status } = JSON.parse(submitted)
  if (status !== 'Accepted') {
    const log = read('xcrun', ['notarytool', 'log', id, ...fromKeychain(profile)])
    throw new Error(`Apple did not notarize ${basename(file)}: ${status}\n${log}`)
  }
  run('xcrun', ['stapler', 'staple', file])
}

/** The file that says the key of the device is tied to this app, which `src/main/device.ts` looks for. */
const TIED_MARK = 'device-key-tied'
const identity = developerId()
if (!identity && NOTARY_REQUIRED) throw new Error('A release is signed with a Developer ID, and the keychain has none')
const profile = identity ? notaryProfile() : null

try {
  await bundleNode()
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
  // Michroma, the face of the logo, is in the app's pictures and pages; its licence goes with it.
  copy('docs/brand/fonts/Michroma/OFL.txt')
  run('pnpm', ['install', '--prod', '--frozen-lockfile', '--offline', '--filter', '@vecdo/desktop...'], stage)
  // Only the owner may change the files, like on the Macs that install it: a delta of an update fits only an app that is
  // the same to the byte, modes included.
  run('chmod', ['-R', 'go-w', stage])

  // The app starts apps/desktop/out/main/index.js, and the links of pnpm point to the packages next to it.
  // Electron names the folder of the app's own data after productName.
  const version =
    process.env.VECDO_VERSION || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version || '0.0.0'
  writeFileSync(
    join(stage, 'package.json'),
    `${JSON.stringify({ name: 'vecdo', productName: appName, version, private: true, main: 'apps/desktop/out/main/index.js' }, null, 2)}\n`,
  )

  const electron = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('electron/package.json'), 'utf8'))
  const [built] = await packager({
    dir: stage,
    // A folder whose name ends in .noindex, so that Spotlight lists only the Vecdo of Applications, not this copy.
    out: join(dist, 'app.noindex'),
    name: appName,
    icon: join(root, 'docs/brand/app-icon/macos/vecdo.icns'),
    // Under its own name: macOS keeps the icons of apps by the file they name, and notifications went on showing the
    // one of Electron, which the app has in electron.icns until the packager writes ours over it. That one is taken out.
    extendInfo: {
      CFBundleIconFile: 'vecdo.icns',
      // What macOS shows when it asks the user for the microphone, the first time they press its button. The app of
      // Electron comes with words of its own for this, which say nothing.
      NSMicrophoneUsageDescription:
        'Vecdo listens while the microphone button of a message is on, and sends what you say to Google with your own key.',
    },
    afterCopyExtraResources: [
      ({ buildPath }) => rmSync(join(buildPath, `${appName}.app`, 'Contents', 'Resources', 'electron.icns')),
      // Before it is signed: the program of the app runs no code but its own. Else whoever starts it as Node.js, with
      // the options of Node.js or with a debugger, would be "Vecdo" to the keychain, which keeps the key of this device
      // for the app alone (`src/main/device.ts`, AGENTS.md). Vecdo itself needs none of the three: the engine runs with
      // the Node.js beside it.
      async ({ buildPath }) => {
        await flipFuses(join(buildPath, `${appName}.app`), {
          version: FuseVersion.V1,
          [FuseV1Options.RunAsNode]: false,
          [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
          [FuseV1Options.EnableNodeCliInspectArguments]: false,
        })
        // Only an app that a Developer ID signs says that its key is tied to it: the keychain tells such an app from
        // every other program, which it cannot for one that nobody signed.
        if (identity) writeFileSync(join(buildPath, `${appName}.app`, 'Contents', 'Resources', TIED_MARK), '')
      },
    ],
    platform: 'darwin',
    arch,
    electronVersion: electron.version,
    appBundleId: process.env.VECDO_BUNDLE_ID || 'org.vecdo.desktop',
    appCategoryType: 'public.app-category.developer-tools',
    // Node.js reads the engine, so nothing is packed into an archive, and the links stay links.
    asar: false,
    extraResource: [join(nodeHome, 'node')],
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
        optionsForFile: (file) =>
          basename(file) === `${appName}.app`
            ? { entitlements: ENTITLEMENTS }
            : file.endsWith(join('Contents', 'Resources', 'node', 'bin', 'node'))
              ? { entitlements: NODE_ENTITLEMENTS }
              : {},
      },
    }),
    ...(profile && {
      osxNotarize: { keychainProfile: profile, ...(NOTARY_KEYCHAIN && { keychain: NOTARY_KEYCHAIN }) },
    }),
  })
  const app = join(built, `${appName}.app`)
  // Apple Silicon only starts programs with a signature; this one is of nobody, which is enough on the Mac that made it.
  if (!identity) run('codesign', ['--force', '--deep', '--sign', '-', app])
  run('codesign', ['--verify', '--deep', '--strict', app])

  if (process.env.VECDO_DMG === '0') console.log(`Made ${app}`)
  else {
    const folder = join(stage, 'dmg')
    mkdirSync(folder)
    run('ditto', [app, join(folder, 'Vecdo.app')])
    symlinkSync('/Applications', join(folder, 'Applications'))
    const dmg = join(dist, arch === 'x64' ? 'Vecdo-Intel.dmg' : 'Vecdo.dmg')
    run('hdiutil', ['create', '-quiet', '-volname', 'Vecdo', '-srcfolder', folder, '-ov', '-format', 'UDZO', dmg])
    if (identity) run('codesign', ['--sign', identity, '--timestamp', dmg])
    if (profile) notarize(dmg, profile)
    console.log(`Made ${app}\nand ${dmg}`)
  }
  console.log(
    profile
      ? `Signed by ${identity} and notarized by Apple: it opens on every Mac.`
      : identity
        ? `Signed by ${identity}, but not notarized: other Macs still block it.`
        : 'Signed for this Mac only: other Macs block it until it is signed with a Developer ID (see README).',
  )
} finally {
  rmSync(stage, { recursive: true, force: true })
  rmSync(nodeHome, { recursive: true, force: true })
}
