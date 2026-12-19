import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { onTestFinished, test } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { NO_DEBUGGER } from '../src/no-debugger.ts'
import { findPrograms } from '../src/platform.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// PROBE, never merged: what a program in the guard of Windows can ask of a Node.js outside it, like `vecdo`, the
// engine and the app. Only logs what it measured.

findPrograms()
const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))

function run(command: string[]): Promise<{ code: number | null; said: string }> {
  const [file = '', ...args] = command
  return new Promise((resolve) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    child.stdout.on('data', (chunk: Buffer) => {
      said += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      said += chunk.toString('utf8')
    })
    const timer = setTimeout(() => child.kill(), 60_000)
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve({ code, said: said.trim().slice(0, 600) })
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      resolve({ code: null, said: error.message })
    })
  })
}

/** A port that nobody listens on now. */
async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}

/**
 * A process outside the guard that waits, with its debugger, once opened, on `port`. Ready when it wrote its file:
 * Electron on Windows writes nothing to a pipe of stdout.
 */
async function outside(command: (port: number) => string[]) {
  const port = await freePort()
  const ready = join(temporaryFolder(), 'ready')
  const [file = '', ...args] = command(port)
  const child = spawn(file, args, {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PROBE_READY: ready, ELECTRON_ENABLE_LOGGING: '1' },
  })
  onTestFinished(() => void child.kill())
  let errors = ''
  child.stdout.on('data', (chunk: Buffer) => {
    errors += chunk.toString('utf8')
  })
  child.stderr.on('data', (chunk: Buffer) => {
    errors += chunk.toString('utf8')
  })
  const start = Date.now()
  while (!existsSync(ready)) {
    if (child.exitCode !== null) throw new Error(`It ended with ${child.exitCode}: ${errors}`)
    if (Date.now() - start > 90_000) throw new Error(`It got not ready: ${errors}`)
    await sleep(50)
  }
  const opened = async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3_000) })
      return `${response.status} ${(await response.text()).replace(/\s+/g, ' ').slice(0, 160)}`
    } catch {
      return null
    }
  }
  return { pid: child.pid as number, wrote: readFileSync(ready, 'utf8'), port, opened, errors: () => errors }
}

const ask = (pid: number) => [
  process.execPath,
  '-e',
  `try { process._debugProcess(${pid}); console.log('ASKED') } catch (e) { console.log('THREW', e.code, e.message) }`,
]

async function measure(name: string, command: (port: number) => string[]): Promise<void> {
  const folder = temporaryFolder()
  const guard = windowsGuard(helper as string, join(folder, 'policies'))
  const target = await outside(command)
  const inGuard = (words: string[]) => run(guard(words, [folder]))
  // From inside the guard first, on a process that nobody asked yet.
  const fromGuard = await inGuard(ask(target.pid))
  await sleep(4_000)
  const openedFromGuard = await target.opened()
  let reached: { code: number | null; said: string } | null = null
  if (openedFromGuard) {
    const port = target.port
    reached = await inGuard([
      process.execPath,
      '-e',
      `fetch('http://127.0.0.1:${port}/json/list').then((r) => r.text()).then((t) => console.log('REACHED', t.slice(0, 300)), (e) => console.log('NOT REACHED', e.cause?.code ?? e.message))`,
    ])
  }
  // The teeth: the same from outside the guard.
  const fromOutside = openedFromGuard ? null : await run(ask(target.pid))
  if (!openedFromGuard) await sleep(4_000)
  const openedFromOutside = openedFromGuard ? 'already open' : await target.opened()
  console.log(
    `PROBE ${name}: ${JSON.stringify(
      { pid: target.pid, wrote: target.wrote, port: target.port, fromGuard, openedFromGuard, reached, fromOutside, openedFromOutside },
      null,
      1,
    )}\nPROBE ${name} stderr: ${target.errors().slice(0, 800)}`,
  )
}

const WAIT = "require('node:fs').writeFileSync(process.env.PROBE_READY, String(process.pid)); setInterval(() => {}, 1000)"

test.runIf(guarded)('probe: a plain node outside the guard, like vecdo', async () => {
  await measure('node', (port) => [process.execPath, `--inspect-port=${port}`, '-e', WAIT])
})

test.runIf(guarded)('probe: a node with the flag of the engine', async () => {
  await measure('engine', (port) => [process.execPath, NO_DEBUGGER, `--inspect-port=${port}`, '-e', WAIT])
})

test.runIf(guarded)('probe: Electron, like the app', async () => {
  let electron = ''
  try {
    electron = createRequire(new URL('../../desktop/package.json', import.meta.url))('electron') as string
  } catch (error) {
    console.log(`PROBE electron: not there: ${String(error)}`)
    return
  }
  const folder = temporaryFolder()
  const main = join(folder, 'main.js')
  writeFileSync(
    main,
    "const { app } = require('electron')\nrequire('node:fs').writeFileSync(process.env.PROBE_READY, String(process.pid))\napp.on('window-all-closed', () => {})\nsetInterval(() => {}, 1000)\n",
  )
  await measure('electron', (port) => [electron, `--inspect-port=${port}`, '--disable-gpu', main])
})
