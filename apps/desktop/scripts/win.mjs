// Makes Vecdo for Windows from what `electron-vite build` put in out/: the app with its own Node.js, and the installer
// Vecdo-Setup-<version>.exe, which installs it for the user without an administrator, with latest.yml and the blockmap
// that electron-updater reads to update it, in apps/desktop/dist. It runs on Windows, like the job of CI does. Without
// a certificate it is signed by nobody, as the owner decided on 2026-12-10: Windows then shows "Windows protected your
// PC" at the first start, with More info and Run anyway.
//
// The engine runs in a Node.js inside the app, the one of nodejs.org of the version that builds it, with
// vecdo-windows.exe beside it (apps/engine/native/windows). Node.js does not strip the types of files in node_modules,
// and an installer of Windows cannot carry the links of pnpm, so the engine, the CLI and their packages are compiled to
// JavaScript here and installed without links. `VECDO_ARCH` is x64 (the default) or arm64.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packager } from '@electron/packager'
import { appUpdateYml } from '../src/shared/app-update.ts'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(desktop, '../..')
const dist = join(desktop, 'dist')
const stage = join(tmpdir(), `vecdo-win-${process.pid}`)
/** The Node.js for the app and the helper beside it, which go to resources\node. */
const nodeHome = join(tmpdir(), `vecdo-node-${process.pid}`)
/** What goes beside them in resources, and the settings of electron-builder. */
const resources = join(tmpdir(), `vecdo-resources-${process.pid}`)
/**
 * electron-builder, in a short folder: makensis cannot open files whose path is longer than 260 characters, like those
 * of the cache of `pnpm dlx`.
 */
const builder = join(tmpdir(), `vecdo-eb-${process.pid}`)
const arch = process.env.VECDO_ARCH || 'x64'
const appName = 'Vecdo'
const appId = 'org.vecdo.desktop'
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: '1' }, shell: false })
/**
 * pnpm, which runs this script (`pnpm win`): its own program, with the Node.js of this script, because Windows starts
 * the pnpm.cmd of PATH only through cmd.
 */
const pnpmProgram = () => {
  const own = process.env.npm_execpath
  if (!own || !/\.[cm]?js$/.test(own)) throw new Error('Run this with pnpm: pnpm win')
  return own
}
const pnpm = (args, cwd) => run(process.execPath, [pnpmProgram(), ...args], cwd)
/**
 * The store of pnpm that the install of the repository filled. pnpm takes a store on the drive of the folder it works
 * in, and the stage may be on another drive, like on the runners of GitHub (the repository on D:, temporary files on C:).
 */
const storeOfRepository = () =>
  execFileSync(process.execPath, [pnpmProgram(), 'store', 'path'], { cwd: root, encoding: 'utf8' })
    .trim()
    // pnpm adds the folder of its version, like v11, to --store-dir itself.
    .replace(/[\\/]v\d+$/, '')
const copy = (part) => cpSync(join(root, part), join(stage, part), { recursive: true })
/** The packages of this repository that the app runs, compiled to JavaScript in the stage. */
const OURS = ['apps/engine', 'apps/cli', 'packages/protocol', 'packages/client']

if (process.platform !== 'win32') throw new Error('Vecdo for Windows is made on Windows')
if (!existsSync(join(desktop, 'out/main/index.js'))) throw new Error('Build the app first: pnpm build')
if (!['x64', 'arm64'].includes(arch)) throw new Error(`VECDO_ARCH is x64 or arm64, not ${arch}`)
const wanted = readFileSync(join(root, '.node-version'), 'utf8').trim()
if (process.versions.node.split('.')[0] !== wanted.split('.')[0]) {
  throw new Error(`Build with Node.js ${wanted}, the version the app runs its engine with, not ${process.version}`)
}
/**
 * Where electron-updater of the app looks for new versions: the releases of Vecdo on GitHub. VECDO_UPDATE_URL is a
 * setting ONLY for the test of updates (win-update-test.mjs), never for a release, which appUpdateYml refuses there.
 */
const updateYml = appUpdateYml(process.env)

/**
 * Puts the Node.js of nodejs.org of this version for `arch` in nodeHome\node: bin\node.exe, where the app looks for it
 * as on macOS (insideApp in src/main/index.ts), and its license. The archive is checked against the checksums of
 * nodejs.org, and kept for the next time.
 */
async function bundleNode() {
  const name = `node-${process.version}-win-${arch}`
  const cache = join(tmpdir(), 'vecdo-node-archives')
  const archive = join(cache, `${name}.zip`)
  if (!existsSync(archive)) {
    const base = `https://nodejs.org/dist/${process.version}`
    const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text()
    const expected = sums
      .split('\n')
      .find((line) => line.endsWith(`  ${name}.zip`))
      ?.split(' ')[0]
    if (!expected) throw new Error(`nodejs.org has no ${name}.zip`)
    const body = Buffer.from(await (await fetch(`${base}/${name}.zip`)).arrayBuffer())
    if (createHash('sha256').update(body).digest('hex') !== expected) {
      throw new Error(`${name}.zip is not the one of nodejs.org`)
    }
    mkdirSync(cache, { recursive: true })
    writeFileSync(archive, body)
  }
  const folder = join(nodeHome, 'node')
  mkdirSync(join(folder, 'bin'), { recursive: true })
  // The tar of Windows reads zip files too.
  run('tar', ['-xf', archive, '-C', folder, '--strip-components', '1', `${name}/node.exe`, `${name}/LICENSE`])
  renameSync(join(folder, 'node.exe'), join(folder, 'bin', 'node.exe'))
}

/**
 * vecdo-windows.exe, which keeps agents in a job and in the data guard and secrets in the Credential Manager, built for
 * `arch` in its folder, whose .cargo/config.toml keeps the telemetry of MXC off. It goes next to node.exe, where the
 * engine looks for it (windowsHelper).
 */
function bundleHelper() {
  const folder = join(root, 'apps/engine/native/windows')
  const target = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
  run('cargo', ['build', '--release', '--locked', '--target', target], folder)
  copyFileSync(
    join(folder, 'target', target, 'release', 'vecdo-windows.exe'),
    join(nodeHome, 'node', 'bin', 'vecdo-windows.exe'),
  )
}

/** All files below a folder. */
const filesIn = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))

/**
 * The TypeScript of our packages as JavaScript, with the imports of .ts files renamed, and the packages pointing to it.
 * Node.js runs it from node_modules then, where it does not strip types.
 */
function compile() {
  const config = {
    compilerOptions: {
      ...{ target: 'ES2024', module: 'NodeNext', verbatimModuleSyntax: true, erasableSyntaxOnly: true },
      ...{ allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true },
      // The types were checked by `pnpm check`.
      ...{ noCheck: true, skipLibCheck: true, types: [], declaration: false, sourceMap: false },
    },
    include: OURS.map((part) => `${part}/src`),
  }
  writeFileSync(join(stage, 'tsconfig.build.json'), JSON.stringify(config))
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(stage, 'tsconfig.build.json')])
  for (const part of OURS) {
    for (const file of filesIn(join(stage, part, 'src'))) if (file.endsWith('.ts')) rmSync(file)
    const manifest = join(stage, part, 'package.json')
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replaceAll(/\.ts(["'])/g, '.js$1'))
  }
  const bin = join(stage, 'apps/cli/bin/vecdo.js')
  writeFileSync(bin, readFileSync(bin, 'utf8').replace("'../src/main.ts'", "'../src/main.js'"))
}

/**
 * Copies a file or folder with what each link in it leads to in place of the link, as an installer of Windows cannot
 * carry links. cpSync keeps the links inside a folder even with `dereference`.
 */
function copyResolved(from, to, above = new Set()) {
  const real = realpathSync(from)
  if (!statSync(real).isDirectory()) return copyFileSync(real, to)
  if (above.has(real)) return // a link back to a folder it is in
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(real)) copyResolved(join(real, name), join(to, name), new Set([...above, real]))
}

/**
 * The packages of this repository, which pnpm links into the node_modules of the app (with node-linker=hoisted not at
 * the top), become real folders there, with the packages they link to in turn. Their own folders in the stage are not
 * needed then.
 */
function withoutLinks() {
  for (const place of [stage, join(stage, 'apps/desktop')]) {
    const scope = join(place, 'node_modules', '@vecdo')
    if (!existsSync(scope)) continue
    for (const name of readdirSync(scope)) {
      const link = join(scope, name)
      if (!lstatSync(link).isSymbolicLink()) continue
      const target = realpathSync(link)
      // A junction of Windows is a folder: unlink refuses it, rmdir takes it away without what it leads to.
      try {
        unlinkSync(link)
      } catch {
        rmdirSync(link)
      }
      copyResolved(target, link)
    }
  }
  for (const part of OURS) rmSync(join(stage, part), { recursive: true, force: true })
  // What the app starts first, so that a change of pnpm cannot leave it without the engine.
  const engine = join(stage, 'apps/desktop/node_modules/@vecdo/engine/package.json')
  if (!existsSync(engine)) throw new Error(`The engine is not where the app looks for it: ${engine}`)
}

try {
  await bundleNode()
  bundleHelper()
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
    ...['apps/engine/src', 'apps/engine/drizzle', 'apps/engine/skills', 'apps/cli/src', 'apps/cli/bin'],
    ...['packages/protocol/src', 'packages/client/src'],
  ])
    copy(part)
  copy('apps/desktop/out')
  // The fonts in the app's pages, and their licences: Michroma, the face of the logo, and Noto Sans Myanmar for Burmese.
  copy('docs/brand/fonts/Michroma/OFL.txt')
  const noto = join(root, 'apps/desktop/node_modules/@fontsource/noto-sans-myanmar/LICENSE')
  mkdirSync(join(stage, 'licenses'), { recursive: true })
  copyFileSync(noto, join(stage, 'licenses', 'Noto-Sans-Myanmar-OFL.txt'))
  compile()
  // Without links, as npm would make it, so that the installer can carry it.
  pnpm(
    [
      'install',
      '--prod',
      '--frozen-lockfile',
      '--offline',
      `--store-dir=${storeOfRepository()}`,
      '--filter',
      '@vecdo/desktop...',
      '--config.node-linker=hoisted',
    ],
    stage,
  )
  withoutLinks()

  // The app starts apps/desktop/out/main/index.js. Electron names the folder of the app's own data after productName.
  const version =
    process.env.VECDO_VERSION || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version || '0.0.0'
  writeFileSync(
    join(stage, 'package.json'),
    `${JSON.stringify({ name: 'vecdo', productName: appName, version, private: true, main: 'apps/desktop/out/main/index.js' }, null, 2)}\n`,
  )
  // The icon of the notification area (main/tray.ts), and where electron-updater looks for new versions (updateYml).
  mkdirSync(resources, { recursive: true })
  copyFileSync(join(root, 'docs/brand/app-icon/macos/vecdo-icon-1024.png'), join(resources, 'icon.png'))
  writeFileSync(join(resources, 'app-update.yml'), updateYml)

  // Electron as the app has it, like scripts/dmg.mjs.
  const electron = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('electron/package.json'), 'utf8'))
  const icon = join(root, 'docs/brand/app-icon/windows/vecdo.ico')
  const [built] = await packager({
    dir: stage,
    out: join(dist, 'app'),
    name: appName,
    executableName: appName,
    icon,
    platform: 'win32',
    arch,
    electronVersion: electron.version,
    appCopyright: 'Copyright © 2026 Myat Min Lu',
    win32metadata: { CompanyName: appName, FileDescription: appName, ProductName: appName, InternalName: appName },
    // Node.js reads the engine, so nothing is packed into an archive.
    asar: false,
    extraResource: [join(nodeHome, 'node'), join(resources, 'icon.png'), join(resources, 'app-update.yml')],
    prune: false,
    overwrite: true,
    quiet: true,
  })
  console.log(`Made ${built}`)

  // How many files the installer has to find at the end, to say that Vecdo is installed.
  const include = join(resources, 'install.nsh')
  writeFileSync(
    include,
    `!define VECDO_FILES ${filesIn(built).length}\n!include "${join(desktop, 'scripts', 'win-install.nsh')}"\n`,
  )

  // electron-builder makes only the installer of what packager made. It is not a package of the repository, because
  // nothing else needs its size: pnpm gets this version of it for this step, without links.
  const config = {
    appId,
    productName: appName,
    // The version and Electron of what packager made, not those of apps/desktop/package.json.
    // The name gives the folders: %LOCALAPPDATA%\Programs\vecdo, and vecdo-updater for the updates, as in
    // app-update.yml. That of apps/desktop/package.json would make them @vecdodesktop.
    extraMetadata: { name: 'vecdo', version },
    electronVersion: electron.version,
    directories: { output: dist },
    win: { icon },
    nsis: {
      // For this user, in %LOCALAPPDATA%\Programs\Vecdo, without an administrator and without questions. What the user
      // sees, up to the page at the end that says that it is done, is in win-install.nsh.
      oneClick: true,
      perMachine: false,
      artifactName: `Vecdo-Setup-${version}.exe`,
      shortcutName: appName,
      // The data of Vecdo stays in ~\vecdo when it is uninstalled.
      deleteAppDataOnUninstall: false,
      // Also, at the end of an uninstall that the user started, a message that it is done and where the data stays.
      include,
    },
    // So that latest.yml and the blockmap are written, which electron-updater reads in the release.
    publish: { provider: 'github', owner: 'myatminlu', repo: 'vecdo' },
  }
  const configFile = join(resources, 'electron-builder.json')
  writeFileSync(configFile, JSON.stringify(config))
  mkdirSync(builder, { recursive: true })
  writeFileSync(join(builder, 'package.json'), '{ "private": true }\n')
  // Without the build script of electron-winstaller, which is for Squirrel.Windows, not for NSIS.
  pnpm(['add', 'electron-builder@26.18.0', '--config.node-linker=hoisted', '--config.strict-dep-builds=false'], builder)
  run(process.execPath, [
    ...[join(builder, 'node_modules/electron-builder/cli.js'), '--prepackaged', built, '--win', 'nsis', `--${arch}`],
    ...['--publish', 'never', '--config', configFile],
  ])
  const setup = join(dist, `Vecdo-Setup-${version}.exe`)
  console.log(`Made ${setup}\nand ${join(dist, 'latest.yml')}`)
  console.log(`In ${relative(root, dist)}: ${readdirSync(dist).join(', ')}`)
} finally {
  for (const folder of [stage, nodeHome, resources, builder]) rmSync(folder, { recursive: true, force: true })
}
