import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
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
const OPENED = /Debugger listening on (ws:\/\/\S+)/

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

/** A process outside the guard that says its number and waits. */
async function outside(command: string[]) {
  const [file = '', ...args] = command
  const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  onTestFinished(() => void child.kill())
  let said = ''
  let errors = ''
  child.stdout.on('data', (chunk: Buffer) => {
    said += chunk.toString('utf8')
  })
  child.stderr.on('data', (chunk: Buffer) => {
    errors += chunk.toString('utf8')
  })
  const start = Date.now()
  while (!said.includes('\n')) {
    if (child.exitCode !== null) throw new Error(`It ended with ${child.exitCode}: ${errors}`)
    if (Date.now() - start > 90_000) throw new Error(`It said no number: ${said} ${errors}`)
    await sleep(50)
  }
  return {
    pid: Number(said.trim().split('\n').at(-1)),
    opened: () => OPENED.exec(errors)?.[1] ?? null,
    errors: () => errors,
  }
}

const ask = (pid: number) => [
  process.execPath,
  '-e',
  `try { process._debugProcess(${pid}); console.log('ASKED') } catch (e) { console.log('THREW', e.code, e.message) }`,
]

async function measure(name: string, command: string[]): Promise<void> {
  const folder = temporaryFolder()
  const guard = windowsGuard(helper as string, join(folder, 'policies'))
  const target = await outside(command)
  const inGuard = (words: string[]) => run(guard(words, [folder]))
  // From inside the guard first, on a process that nobody asked yet.
  const fromGuard = await inGuard(ask(target.pid))
  await sleep(4_000)
  const openedFromGuard = target.opened()
  let reached: { code: number | null; said: string } | null = null
  if (openedFromGuard) {
    const port = new URL(openedFromGuard).port
    reached = await inGuard([
      process.execPath,
      '-e',
      `fetch('http://127.0.0.1:${port}/json/list').then((r) => r.text()).then((t) => console.log('REACHED', t.slice(0, 300)), (e) => console.log('NOT REACHED', e.cause?.code ?? e.message))`,
    ])
  }
  // The teeth: the same from outside the guard.
  const fromOutside = openedFromGuard ? null : await run(ask(target.pid))
  if (!openedFromGuard) await sleep(4_000)
  const openedFromOutside = openedFromGuard ? 'already open' : target.opened()
  console.log(
    `PROBE ${name}: ${JSON.stringify(
      { pid: target.pid, fromGuard, openedFromGuard, reached, fromOutside, openedFromOutside },
      null,
      1,
    )}\nPROBE ${name} stderr: ${target.errors().slice(0, 800)}`,
  )
}

const WAIT = "console.log(process.pid); setInterval(() => {}, 1000)"

test.runIf(guarded)('probe: a plain node outside the guard, like vecdo', async () => {
  await measure('node', [process.execPath, '--inspect-port=0', '-e', WAIT])
})

test.runIf(guarded)('probe: a node with the flag of the engine', async () => {
  await measure('engine', [process.execPath, NO_DEBUGGER, '--inspect-port=0', '-e', WAIT])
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
    "const { app } = require('electron')\nconsole.log(process.pid)\napp.on('window-all-closed', () => {})\nsetInterval(() => {}, 1000)\n",
  )
  await measure('electron', [electron, '--inspect-port=0', '--disable-gpu', main])
})
