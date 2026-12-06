// Downloads Electron the first time the app starts. `pnpm install` does not run Electron's own install script (see
// allowBuilds in pnpm-workspace.yaml), so that installs, CI and the checks stay fast.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const electron = dirname(createRequire(import.meta.url).resolve('electron/package.json'))
if (!existsSync(join(electron, 'path.txt'))) {
  console.log('Downloading Electron, once…')
  execFileSync(process.execPath, [join(electron, 'install.js')], { stdio: 'inherit' })
}
