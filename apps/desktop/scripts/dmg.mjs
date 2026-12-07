// Makes Vecdo.app and Vecdo.dmg for this Mac from what `electron-vite build` put in out/, without a signature of a
// developer: for the person who builds it. `pnpm dmg` runs it after the build.
//
// The engine runs in the Node.js of the computer, which does not strip the types of files in node_modules. So the app
// keeps the layout of the repository: the packages next to node_modules, linked the way pnpm links them.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packager } from '@electron/packager'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(desktop, '../..')
const dist = join(desktop, 'dist')
const stage = join(tmpdir(), `vecdo-app-${process.pid}`)
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: '1' } })
const copy = (part) => cpSync(join(root, part), join(stage, part), { recursive: true })

if (process.platform !== 'darwin') throw new Error('A .dmg is made on a Mac')
if (!existsSync(join(desktop, 'out/main/index.js'))) throw new Error('Build the app first: pnpm build')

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
  })
  const app = join(built, 'Vecdo.app')
  // Apple Silicon only starts programs with a signature; this one is of nobody, which is enough on the Mac that made it.
  run('codesign', ['--force', '--deep', '--sign', '-', app])

  const folder = join(stage, 'dmg')
  mkdirSync(folder)
  run('ditto', [app, join(folder, 'Vecdo.app')])
  symlinkSync('/Applications', join(folder, 'Applications'))
  const dmg = join(dist, 'Vecdo.dmg')
  run('hdiutil', ['create', '-quiet', '-volname', 'Vecdo', '-srcfolder', folder, '-ov', '-format', 'UDZO', dmg])
  console.log(`Made ${app}\nand ${dmg}`)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
