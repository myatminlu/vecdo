import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { constants, getPriority, setPriority } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { AgentProcess, runLogin } from '../src/agent-process.ts'
import { runCheck } from '../src/checks.ts'
import { startEngine } from '../src/engine.ts'
import { givingWay } from '../src/give-way.ts'
import { type Guard, macGuard, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { runOutside } from '../src/task-tools.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

const onMac = process.platform === 'darwin'
/** The highest priority of the class "utility" of macOS. A usual program has 31. */
const UTILITY = 20

/** The priority of a program as the system has it: on macOS what counts there, elsewhere its `nice`. */
const priorityOf = (pid: number) =>
  onMac ? Number(execFileSync('/bin/ps', ['-o', 'pri=', '-p', String(pid)], { encoding: 'utf8' })) : getPriority(pid)

/** Whether this can be tested here: not in a data guard, like that of a task that works on Vecdo. */
const allowed = (() => {
  try {
    if (!onMac) setPriority(getPriority())
    return priorityOf(process.pid) > -21
  } catch {
    return false
  }
})()

const own = getPriority()
const { PRIORITY_BELOW_NORMAL, PRIORITY_LOW } = constants.priority
/** What a program that gives way has: `nice` counts from the priority of the engine, a class of Windows does not. */
const lower =
  process.platform === 'win32'
    ? Math.max(own, PRIORITY_BELOW_NORMAL)
    : Math.min(own + PRIORITY_BELOW_NORMAL, PRIORITY_LOW)
// These tests may run in a check of Vecdo, which gives way itself: then nothing here has a usual priority.
const usual = allowed && (onMac ? priorityOf(process.pid) > UTILITY : own < lower)

/** `true`, or the priority that it has instead, so that a test that fails says it. */
function givesWay(pid: number): true | string {
  const priority = priorityOf(pid)
  if (onMac ? priority <= UTILITY : priority === lower) return true
  return `it has ${priority}, the engine ${own}`
}

/** A program that starts another at once and says their ids in a file. Both run until `look` has seen them. */
function family() {
  const folder = temporaryFolder()
  const file = join(folder, 'family.cjs')
  writeFileSync(
    file,
    `const { renameSync, writeFileSync } = require('node:fs')
    const { join } = require('node:path')
    const wait = "setInterval(() => require('node:fs').existsSync('seen') && process.exit(), 50)"
    const child = require('node:child_process').spawn(process.execPath, ['-e', wait], { cwd: __dirname, stdio: 'ignore' })
    writeFileSync(join(__dirname, 'new'), process.pid + ' ' + child.pid)
    renameSync(join(__dirname, 'new'), join(__dirname, 'pids'))
    child.on('exit', () => console.log('done'))`,
  )
  const look = async () => {
    const pids = await vi.waitFor(() => readFileSync(join(folder, 'pids'), 'utf8').split(' ').map(Number), {
      timeout: 20_000,
    })
    try {
      return pids.map(givesWay)
    } finally {
      writeFileSync(join(folder, 'seen'), '')
    }
  }
  return { folder, command: [process.execPath, file], line: `"${process.execPath}" "${file}"`, look }
}

const never = new AbortController().signal

test.runIf(allowed)('an agent and what it starts give way', async () => {
  const { folder, command, look } = family()
  const agent = new AgentProcess(command, { cwd: folder, env: process.env })
  expect(await look()).toEqual([true, true])
  const lines = []
  for await (const line of agent.lines) lines.push(line)
  expect(lines).toEqual(['done'])
  // The engine itself stays as it was.
  expect(getPriority()).toBe(own)
})

test.runIf(usual)('a sign-in does not, which may open the browser of the user', async () => {
  const { command, look } = family()
  const login = runLogin(command, process.env)
  expect(await look()).not.toContain(true)
  expect(await login).toMatchObject({ code: 0, said: 'done' })
})

test.runIf(allowed)('a check gives way', async () => {
  const { folder, line, look } = family()
  const check = runCheck(line, folder, (command) => command, [folder], never)
  expect(await look()).toEqual([true, true])
  expect(await check).toMatchObject({ ok: true, output: 'done' })
})

test.runIf(allowed)('a command outside the guard gives way', async () => {
  const { folder, line, look } = family()
  const outside = runOutside(process.platform === 'win32' ? `& ${line}` : line, folder, () => false)
  expect(await look()).toEqual([true, true])
  expect(await outside).toMatchObject({ code: 0, output: 'done' })
})

test.runIf(allowed && process.platform !== 'win32')('a command gives way in the same process', async () => {
  const folder = temporaryFolder()
  const [file = '', ...rest] = givingWay(['/bin/sh', '-c', 'echo $$ > pid; sleep 60'])
  expect(file).toMatch(/^\/.*\/(nice|taskpolicy)$/)
  const child = spawn(file, rest, { cwd: folder, stdio: 'ignore', detached: true })
  const pid = child.pid ?? 0
  onTestFinished(() => {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {} // it has ended
  })
  await vi.waitFor(() => expect(readFileSync(join(folder, 'pid'), 'utf8').trim()).toBe(String(pid)), {
    timeout: 10_000,
  })
  expect(givesWay(pid)).toBe(true)
})

const helper = windowsHelper()
const guarded = onMac || (helper !== null && (await windowsHasGuard(helper)))

test.runIf(allowed && guarded)('an agent and a check give way in the data guard too', async () => {
  const guard: Guard = helper ? windowsGuard(helper, join(temporaryFolder(), 'policies')) : macGuard
  const one = family()
  const command = guard(one.command, [one.folder])
  const agent = new AgentProcess(command, { cwd: one.folder, env: process.env })
  expect(await one.look(), agent.stderr).toEqual([true, true])
  await agent.finish()
  const two = family()
  const check = runCheck(two.line, two.folder, guard, [two.folder], never)
  expect(await two.look()).toEqual([true, true])
  expect(await check).toMatchObject({ ok: true, output: 'done' })
})

test.runIf(allowed)('a server of tools that is a program gives way', async () => {
  const folder = temporaryFolder()
  const said = join(folder, 'pid')
  const program = join(folder, 'server.mjs')
  const notes = JSON.stringify(new URL('fakes/notes-mcp.mjs', import.meta.url).href)
  writeFileSync(
    program,
    `import { writeFileSync } from 'node:fs'
    writeFileSync(${JSON.stringify(said)}, String(process.pid))
    await import(${notes})`,
  )
  const engine = await startEngine(
    join(folder, 'data'),
    { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
    { guard: (command) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const command = [process.execPath, program, 'stdio']
  const added = await client.request('mcp.add', { id: randomUUID(), name: 'notes', command })
  expect(added.status).toBe('connected')
  expect(givesWay(Number(readFileSync(said, 'utf8')))).toBe(true)
})
