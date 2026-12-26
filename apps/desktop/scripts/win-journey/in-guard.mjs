// Starts programs in the data guard of the Vecdo that is installed, as its engine does, and says what came of each: the
// Node.js of the app runs this file, with the guard of its engine (`windowsGuard`) and its helper beside that Node.js.
// Only the network is closed, because the proxy of the engine is not here. Nothing of the guard is replaced or opened.
//
//   <node.exe of Vecdo> in-guard.mjs <folder of the engine> <file with the programs as JSON>
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [engine = '', file = ''] = process.argv.slice(2)
const load = (name) => import(pathToFileURL(join(engine, 'src', name)).href)
const { windowsGuard, windowsGuardState } = await load('guard.js')
const { windowsHelper } = await load('windows-helper.js')
const helper = windowsHelper()
const say = (said) => console.log(JSON.stringify(said))
const LIMIT_MS = 90_000

if (!helper) say({ name: 'guard-check', ok: false, said: 'The app has no helper for Windows' })
else {
  const began = Date.now()
  const { ok, said } = await windowsGuardState(helper)
  say({ name: 'guard-check', ok, said, ms: Date.now() - began })
  const guard = windowsGuard(helper, join(tmpdir(), 'journey-guard'))
  for (const program of JSON.parse(readFileSync(file, 'utf8'))) say(await run(guard, program))
}

/** `input`: what it is told. `until`: the words that show that it works. Without them it has to end with 0. */
function run(guard, { name, command, cwd, writable, input = '', until = null }) {
  mkdirSync(cwd, { recursive: true })
  const began = Date.now()
  return new Promise((resolve) => {
    let said = ''
    let child
    const done = (ok, code) => {
      clearTimeout(limit)
      child?.kill()
      resolve({ name, ok, code, ms: Date.now() - began, said: said.trim().slice(-600) })
    }
    const limit = setTimeout(() => done(false, 'too long'), LIMIT_MS)
    try {
      const [program = '', ...args] = guard(command, writable)
      child = spawn(program, args, { cwd, stdio: 'pipe', windowsHide: true })
    } catch (error) {
      said = String(error)
      return done(false, 'not started')
    }
    const hear = (data) => {
      said += data
      if (until && said.includes(until)) done(true, null)
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    child.stdin.on('error', () => {})
    if (input) child.stdin.write(input)
    else child.stdin.end()
    child.on('error', (error) => {
      said += error.message
      done(false, 'not started')
    })
    child.on('close', (code) => done(until ? said.includes(until) : code === 0, code))
  })
}
