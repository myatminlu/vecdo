// PROBE (never merged): the install half of an update on Windows, from the testers' kit. The kit's Vecdo 0.1.0 is
// installed, then the new installer runs exactly as electron-updater's NsisUpdater.doInstall starts it after
// quitAndInstall(true, true): `--updated /S --force-run`. It must end by itself, leave the new version in the same folder,
// keep the data in ~\vecdo, and start Vecdo again.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [kitFolder, newSetup] = process.argv.slice(2)
const kit = readdirSync(kitFolder).find((name) => /^Vecdo-Setup-.+\.exe$/.test(name))
const app = join(process.env.LOCALAPPDATA, 'Programs', 'vecdo')
const versionOf = () => JSON.parse(readFileSync(join(app, 'resources', 'app', 'package.json'), 'utf8')).version
const until = async (what, done, ms) => {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() > end) throw new Error(`${what} did not happen within ${ms / 1000} s`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}
const vecdos = () =>
  execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq Vecdo.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((line) => line.startsWith('"Vecdo.exe"'))

console.log(`PROBE kit: ${kit}`)
execFileSync(join(kitFolder, kit), ['/S'], { stdio: 'inherit' })
await until('The install of the kit', () => existsSync(join(app, 'Vecdo.exe')), 120_000)
console.log(`PROBE installed from the kit: ${versionOf()}`)
const data = join(homedir(), 'vecdo')
mkdirSync(data, { recursive: true })
writeFileSync(join(data, 'probe-marker.txt'), 'kept')

const started = Date.now()
const update = spawnSync(newSetup, ['--updated', '/S', '--force-run'], { stdio: 'inherit', timeout: 300_000 })
console.log(`PROBE the update installer ended with ${update.status} after ${Date.now() - started} ms`)
await until('The new version', () => existsSync(join(app, 'resources', 'app', 'package.json')) && versionOf() !== '0.1.0', 120_000)
console.log(`PROBE installed now: ${versionOf()}`)
console.log(`PROBE data kept: ${existsSync(join(data, 'probe-marker.txt'))}`)
await until('Vecdo started again (--force-run)', () => vecdos().length > 0, 60_000).catch((error) => console.log(`PROBE ${error.message}`))
console.log(`PROBE Vecdo running after the update: ${vecdos().length} processes`)
spawnSync('taskkill.exe', ['/IM', 'Vecdo.exe', '/T', '/F'], { stdio: 'ignore' })
const info = join(data, 'engine.json')
if (existsSync(info)) spawnSync('taskkill.exe', ['/PID', String(JSON.parse(readFileSync(info, 'utf8')).pid), '/T', '/F'], { stdio: 'ignore' })
const ok = update.status === 0 && versionOf() === JSON.parse(readFileSync('package.json', 'utf8')).version && existsSync(join(data, 'probe-marker.txt'))
console.log(`PROBE update install ${ok ? 'OK' : 'FAILED'}`)
process.exit(ok ? 0 : 1)
