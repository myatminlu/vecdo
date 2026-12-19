import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { macGuard } from '../src/guard.ts'
import { NO_DEBUGGER, opensDebugger, withoutDebugger } from '../src/no-debugger.ts'
import { launchAgent, systemdUnit } from '../src/service.ts'

const WAITS = fileURLToPath(new URL('./fakes/engine-that-waits.ts', import.meta.url))
/** What Node.js writes when its debugger opens. */
const OPENED = /Debugger listening on (ws:\/\/\S+)/

/** A program that stays like the engine, started with these flags, once it has said its number and its flags. */
async function waiting(flags: string[], ...words: string[]) {
  // A port that the system picks, so that a debugger that opens here never meets another program's.
  const child = spawn(process.execPath, [...flags, '--inspect-port=0', WAITS, ...words], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  onTestFinished(() => void child.kill('SIGKILL'))
  let said = ''
  let errors = ''
  child.stdout.on('data', (chunk) => (said += chunk))
  child.stderr.on('data', (chunk) => (errors += chunk))
  while (!said.includes('\n')) {
    if (child.exitCode !== null) throw new Error(`It ended with ${child.exitCode}: ${errors}`)
    await sleep(20)
  }
  const line = said.slice(said.lastIndexOf('\n', said.length - 2) + 1)
  return { child, ...(JSON.parse(line) as { pid: number; flags: string[] }), errors: () => errors }
}

/** Asks a Node.js to open its debugger, the way any program of the user can. */
function ask(child: ChildProcess): void {
  if (process.platform === 'win32') {
    execFileSync(process.execPath, ['-e', `process._debugProcess(${child.pid})`], { stdio: 'ignore' })
  } else child.kill('SIGUSR1')
}

test('the test has teeth: a Node.js without the flag opens its debugger when it is asked', async () => {
  const { child, errors } = await waiting([])
  ask(child)
  await expect.poll(() => OPENED.test(errors()), { timeout: 10_000 }).toBe(true)
})

test('with the flag, asking opens no debugger, and the program goes on', async () => {
  const [, flag = ''] = withoutDebugger(process.execPath, WAITS)
  const { child, errors } = await waiting([flag])
  // Windows says that it found nothing to ask, which is the point.
  try {
    ask(child)
  } catch {}
  await sleep(1_500)
  expect(errors()).not.toMatch(OPENED)
  expect(child.exitCode).toBeNull()
  expect(child.signalCode).toBeNull()
})

test.skipIf(process.platform === 'win32')(
  'an engine that was started without the flag starts again in its own place, and opens none either',
  async () => {
    // Like the service of an older Vecdo, whose file names the engine without the flag.
    const { child, pid, flags, errors } = await waiting([], 'again')
    expect(pid).toBe(child.pid)
    expect(flags).toContain(NO_DEBUGGER)
    child.kill('SIGUSR1')
    await sleep(1_500)
    expect(errors()).not.toMatch(OPENED)
    expect(child.exitCode).toBeNull()
    expect(child.signalCode).toBeNull()
  },
)

test.skipIf(process.platform === 'win32')(
  'the app and `vecdo`, which Node.js starts without the flag, take the signal themselves and open no debugger',
  async () => {
    const { child, flags, errors } = await waiting([], 'deaf')
    expect(flags).not.toContain(NO_DEBUGGER)
    child.kill('SIGUSR1')
    await sleep(1_500)
    expect(errors()).not.toMatch(OPENED)
    expect(child.exitCode).toBeNull()
    expect(child.signalCode).toBeNull()
  },
)

test.runIf(process.platform === 'darwin')(
  'macOS: also from inside the data guard a signal opens no debugger in the engine',
  async () => {
    const folder = realpathSync(mkdtempSync(join(fileURLToPath(new URL('../node_modules', import.meta.url)), '.nd-')))
    onTestFinished(() => rmSync(folder, { recursive: true }))
    const { child, errors } = await waiting([NO_DEBUGGER])
    // The guard lets the signal through: that is what was measured. So the engine has to be deaf to it.
    const [file = '', ...args] = macGuard(['/bin/kill', '-USR1', String(child.pid)], [folder])
    const sent = spawn(file, args, { stdio: 'ignore' })
    await once(sent, 'exit')
    await sleep(1_500)
    expect(errors()).not.toMatch(OPENED)
    expect(child.exitCode).toBeNull()
    expect(child.signalCode).toBeNull()
  },
)

test('everything that starts the engine starts it with the flag', () => {
  expect(withoutDebugger('/usr/bin/node', '/app/main.ts')).toEqual(['/usr/bin/node', NO_DEBUGGER, '/app/main.ts'])
  const program = { command: withoutDebugger('/usr/bin/node', '/app/main.ts'), env: {}, log: '/tmp/engine.log' }
  expect(launchAgent(program)).toContain(`<string>/usr/bin/node</string><string>${NO_DEBUGGER}</string>`)
  expect(systemdUnit(program)).toContain(`ExecStart="/usr/bin/node" "${NO_DEBUGGER}" "/app/main.ts"`)
  expect(opensDebugger([], {})).toBe(true)
  expect(opensDebugger([NO_DEBUGGER], {})).toBe(false)
  expect(opensDebugger([], { NODE_OPTIONS: `--max-old-space-size=4096 ${NO_DEBUGGER}` })).toBe(false)
  // Who starts the engine: the app and `vecdo` through launch.ts, the service through main.ts.
  for (const name of ['launch.ts', 'main.ts']) {
    const source = readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
    expect(source, name).toContain('withoutDebugger(')
  }
  // The app and `vecdo`, which Electron and a plain `node` start, take the signal themselves, before anything else.
  for (const entry of ['../../desktop/src/main/index.ts', '../../cli/src/main.ts']) {
    const source = readFileSync(new URL(entry, import.meta.url), 'utf8')
    expect(source.match(/^import .*$/m)?.[0], entry).toBe("import '@vecdo/engine/no-debugger-signal'")
  }
})
