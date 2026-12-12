// Tries the installer that `pnpm win` made, as a user would get it, on Windows like the job of CI: it installs Vecdo for
// this user without questions, starts the engine with the Node.js and from the folder that the app uses, asks it
// something, stops it, and removes Vecdo again. The engine works in a temporary folder, never in the data of the user.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'

if (process.platform !== 'win32') throw new Error('The installer of Windows is tried on Windows')
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const setup = existsSync(dist) && readdirSync(dist).find((name) => /^Vecdo-Setup-.+\.exe$/.test(name))
if (!setup) throw new Error(`There is no installer in ${dist}: make it first with pnpm win`)
/** Where the installer puts Vecdo for this user (the name of electron-builder in scripts/win.mjs). */
const app = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'vecdo')
const resources = join(app, 'resources')

/** Waits until `done`, at most `ms`. */
async function until(what, done, ms = 60_000) {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() > end) throw new Error(`${what} did not happen within ${ms / 1000} seconds`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

// Installed for this user, without an administrator and without questions.
execFileSync(join(dist, setup), ['/S'], { stdio: 'inherit' })
await until('The installation', () => existsSync(join(app, 'Vecdo.exe')))
const node = join(resources, 'node', 'bin', 'node.exe')
for (const path of [node, join(resources, 'node', 'bin', 'vecdo-windows.exe'), join(resources, 'app-update.yml')]) {
  if (!existsSync(path)) throw new Error(`The installer put no ${path}, which the app needs`)
}
console.log(`Installed in ${app}`)

// Opened twice, as a tester did on 2026-12-12: the second Vecdo leaves at once with 0, without "A JavaScript error
// occurred in the main process", which waits for a click and so keeps it running, and the first one runs on.
const twice = mkdtempSync(join(tmpdir(), 'vecdo-twice-'))
const vecdo = join(app, 'Vecdo.exe')
/** Vecdo as the user starts it, with its data and its engine in a temporary folder, and what it printed. */
const start = () => {
  const started = spawn(vecdo, [], { env: { ...process.env, VECDO_HOME: twice }, stdio: ['ignore', 'pipe', 'pipe'] })
  started.said = ''
  const keep = (data) => {
    started.said += data
  }
  started.stdout.on('data', keep)
  started.stderr.on('data', keep)
  return started
}
/** Ends a process and all that it started, which an engine of Vecdo started on its own is not. */
const stop = (pid) => {
  try {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // It had ended already.
  }
}
const first = start()
try {
  // Running once it has started its engine, as the window asks it to on its first screen.
  await until('The start of Vecdo', () => existsSync(join(twice, 'engine.json')) || first.exitCode !== null, 120_000)
  if (first.exitCode !== null) throw new Error(`Vecdo ended at once with ${first.exitCode}: ${first.said}`)
  const second = start()
  try {
    await until('The end of the second Vecdo', () => second.exitCode !== null, 30_000)
  } catch (error) {
    throw new Error(`${error.message}: it still runs, like with a dialog of an error. It printed: ${second.said}`)
  } finally {
    stop(second.pid)
  }
  if (second.exitCode !== 0) throw new Error(`The second Vecdo ended with ${second.exitCode}: ${second.said}`)
  if (/JavaScript error|Uncaught|TypeError/.test(second.said))
    throw new Error(`The second Vecdo printed an error: ${second.said}`)
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  if (first.exitCode !== null) throw new Error(`The first Vecdo ended with the second: ${first.exitCode} ${first.said}`)
  console.log('Vecdo opened a second time left at once with 0, and the first one ran on')
} finally {
  stop(first.pid)
  // Its engine, which it started apart from itself.
  const info = join(twice, 'engine.json')
  if (existsSync(info)) stop(JSON.parse(readFileSync(info, 'utf8')).pid)
}
await until('The end of Vecdo', () => first.exitCode !== null || first.signalCode !== null, 30_000)

// The engine as the app starts it (src/main/index.ts and @vecdo/engine/launch), and an answer of it.
const engine = join(resources, 'app', 'apps', 'desktop', 'node_modules', '@vecdo', 'engine')
const main = join(engine, JSON.parse(readFileSync(join(engine, 'package.json'), 'utf8')).exports['./main'])
const home = mkdtempSync(join(tmpdir(), 'vecdo-try-'))
const child = spawn(node, [main], { env: { ...process.env, VECDO_HOME: home }, stdio: 'inherit', windowsHide: true })
try {
  await until('The start of the engine', () => existsSync(join(home, 'engine.json')) || child.exitCode !== null)
  if (child.exitCode !== null) throw new Error(`The engine of the app ended with ${child.exitCode}`)
  const client = await EngineClient.connect(JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8')))
  const settings = await client.request('settings.get', {})
  client.close()
  console.log(`The engine of the app answers: ${Object.keys(settings).length} settings`)
} finally {
  child.kill()
}
await until('The end of the engine', () => child.exitCode !== null || child.signalCode !== null, 30_000)

// Removed again, also without questions. The uninstaller goes on from a copy of itself, so its end says nothing.
const uninstaller = readdirSync(app).find((name) => /^Uninstall .+\.exe$/.test(name))
if (!uninstaller) throw new Error(`There is no uninstaller in ${app}`)
execFileSync(join(app, uninstaller), ['/S'], { stdio: 'inherit' })
await until('The removal', () => !existsSync(join(app, 'Vecdo.exe')))
rmSync(home, { recursive: true, force: true, maxRetries: 5 })
rmSync(twice, { recursive: true, force: true, maxRetries: 5 })
console.log('Vecdo was installed, its engine answered, and it was removed again')
