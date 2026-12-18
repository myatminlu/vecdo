import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, onTestFinished, test, vi } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { findOnPath, inPowerShell, inShell, killTree } from '../src/platform.ts'
import { jobbed, shellStart, windowsHelper } from '../src/windows-helper.ts'
import { isAlive, temporaryFolder, temporaryRepository } from './helpers.ts'

// A stop on Windows asks first: Windows ends a program at once, and a git that is ended at once leaves its
// `index.lock`, after which nothing can be added, committed or merged in that repository. vecdo-windows.exe, which CI
// builds on Windows before the tests, sends Ctrl+C to the consoles of its job and ends the job for sure soon after.
// Elsewhere there is no helper, and these do not run.
const helper = windowsHelper()
const withHelper = test.runIf(helper !== null)
const guarded = helper !== null && (await windowsHasGuard(helper))

/** How long a stop may take on the runners of GitHub, which start and end programs slowly at times. */
const SOON = { timeout: 20_000, interval: 50 }

const git = (repo: string, ...args: string[]) =>
  execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: 'pipe', windowsHide: true })

const ended = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve()
    else child.on('exit', () => resolve())
  })

/** Starts a command in a job of the helper, like the engine does, and ends it for sure after the test. */
function inJob(command: string[], cwd: string, env: Record<string, string> = {}, stdin: 'ignore' | 'pipe' = 'ignore') {
  const [file = '', ...args] = jobbed(command, helper)
  expect(file).toBe(helper)
  const child = spawn(file, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: [stdin, 'pipe', 'pipe'],
    windowsHide: true,
  })
  let said = ''
  child.stdout?.on('data', (data) => (said += data))
  child.stderr?.on('data', (data) => (said += data))
  onTestFinished(async () => {
    killTree(child, 'SIGKILL')
    await ended(child)
  })
  return { child, said: () => said }
}

/**
 * A repository in which a git holds the lock of the index, started as `run_outside_guard` starts a command: in
 * PowerShell, in a job of the helper. git holds the lock for as long as the filter of the file runs.
 */
async function slowAdd(env: Record<string, string> = {}) {
  const repo = temporaryRepository()
  writeFileSync(join(repo, '.gitattributes'), 'slow.txt filter=slow\n')
  writeFileSync(join(repo, 'slow.txt'), 'slow\n')
  const lock = join(repo, '.git', 'index.lock')
  const trace = join(temporaryFolder(), 'trace')
  const job = inJob(inPowerShell("git -c filter.slow.clean='sleep 60; cat' add slow.txt"), repo, {
    VECDO_STOP_TRACE: trace,
    ...env,
  })
  await vi.waitFor(() => expect(existsSync(lock), job.said()).toBe(true), { timeout: 60_000, interval: 50 })
  return { repo, lock, trace, ...job }
}

/**
 * A repository in which a git holds the lock of the index for as long as its input stays open, without a shell: the
 * command for `inJob` with `stdin: 'pipe'`.
 */
function waitingGit() {
  const repo = temporaryRepository()
  const program = findOnPath('git.exe')
  if (!program) throw new Error('git is not on PATH')
  return { repo, lock: join(repo, '.git', 'index.lock'), command: [program, 'update-index', '--index-info'] }
}

const textOf = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '')

// PROBE: what the helper noted of a stop. Goes with the trace of the helper before this is merged.
const traced = (what: string, trace: string) => console.log(`PROBE ${what}:\n${textOf(trace) || '(no trace)'}`)

// Why a stop asks first.
withHelper('a git that is ended at once leaves its lock, and nothing can be added after it', async () => {
  const { repo, lock, child } = await slowAdd()
  killTree(child, 'SIGKILL')
  await ended(child)
  expect(existsSync(lock)).toBe(true)
  expect(() => git(repo, 'add', '.gitattributes')).toThrow(/index\.lock/)
})

withHelper('a git that is asked to stop takes its lock away, and the next one adds', async () => {
  const { repo, lock, child, trace, said } = await slowAdd()
  const asked = Date.now()
  killTree(child)
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(false), SOON)
  await ended(child)
  console.log(`PROBE a polite stop of git add took ${Date.now() - asked} ms, exit code ${child.exitCode}`)
  traced('git add in PowerShell', trace)
  git(repo, 'add', '.gitattributes')
})

/**
 * A git that holds the lock of the index under a parent like the engine that `vecdo` starts: without a console, in a
 * process group of its own, which ignores Ctrl+C, as everything does that it starts, unless the helper says otherwise.
 * The number of the helper that runs the git in its job.
 */
async function underAnEngineWithoutConsole(env: Record<string, string> = {}) {
  const { repo, lock, command } = waitingGit()
  const trace = join(temporaryFolder(), 'trace')
  const engine = [
    "const [file, ...args] = process.argv.slice(1); const { spawn } = require('node:child_process')",
    "const child = spawn(file, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })",
    "console.log(child.pid); child.on('exit', () => process.exit())",
  ].join('; ')
  const parent = spawn(process.execPath, ['-e', engine, ...jobbed(command, helper)], {
    cwd: repo,
    env: { ...process.env, VECDO_STOP_TRACE: trace, ...env },
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })
  onTestFinished(() => {
    try {
      execFileSync('taskkill.exe', ['/PID', String(parent.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } catch {} // it has ended, as it should
  })
  const line = await new Promise<string>((resolve) => createInterface({ input: parent.stdout }).once('line', resolve))
  const pid = Number(line)
  expect(pid).toBeGreaterThan(0)
  await vi.waitFor(() => expect(existsSync(lock)).toBe(true), { timeout: 60_000, interval: 50 })
  return { pid, lock, trace }
}

withHelper('a git is asked also when the engine has no console and ignores Ctrl+C itself', async () => {
  const { pid, lock, trace } = await underAnEngineWithoutConsole()
  execFileSync(helper as string, ['stop', String(pid)], { stdio: 'pipe', windowsHide: true })
  await vi.waitFor(() => expect(existsSync(lock)).toBe(false), SOON)
  traced('git update-index under an engine without a console', trace)
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), SOON)
})

// PROBE: that the test above tells: whether a git that inherits the ignoring of the engine leaves its lock.
withHelper('PROBE a git that inherits the ignoring of Ctrl+C from the engine', async () => {
  const { pid, lock, trace } = await underAnEngineWithoutConsole({ VECDO_STOP_KEEP_IGNORE: '1' })
  execFileSync(helper as string, ['stop', String(pid)], { stdio: 'pipe', windowsHide: true })
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), SOON)
  traced('ignoring kept, git update-index under an engine without a console', trace)
  console.log(`PROBE ignoring kept: the lock is left: ${existsSync(lock)}`)
})

const IGNORES = "process.on('SIGINT', () => {}); process.on('SIGBREAK', () => {}); setInterval(() => {}, 1000)"

withHelper('a program that does not listen is ended for sure, with what it started', async () => {
  const folder = temporaryFolder()
  const trace = join(folder, 'trace')
  const script = [
    "const fs = require('node:fs'); const { spawn } = require('node:child_process')",
    `const child = spawn(process.execPath, ['-e', ${JSON.stringify(IGNORES)}], { stdio: 'ignore' })`,
    "process.on('SIGINT', () => fs.writeFileSync('asked', '')); process.on('SIGBREAK', () => {})",
    "fs.writeFileSync('pids', process.pid + ' ' + child.pid); setInterval(() => {}, 1000)",
  ].join('; ')
  const { child } = inJob([process.execPath, '-e', script], folder, { VECDO_STOP_TRACE: trace })
  const pids = await vi.waitFor(
    () => {
      const pids = readFileSync(join(folder, 'pids'), 'utf8').trim().split(' ').map(Number)
      expect(pids).toHaveLength(2)
      return pids
    },
    { timeout: 60_000, interval: 50 },
  )
  expect(pids.every(isAlive)).toBe(true)
  const asked = Date.now()
  // Once, and never the end for sure: the helper ends its job itself.
  killTree(child)
  await vi.waitFor(() => expect(existsSync(join(folder, 'asked'))).toBe(true), SOON)
  await vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), SOON)
  await ended(child)
  console.log(`PROBE a program that does not listen ended ${Date.now() - asked} ms after it was asked`)
  traced('a program that does not listen', trace)
})

// An agent's CLI starts its commands without a window, and so each on a console of its own.
withHelper('every console of a job is asked, also the one of a program that was started without a window', async () => {
  const folder = temporaryFolder()
  const trace = join(folder, 'trace')
  const inner = [
    "const fs = require('node:fs')",
    "process.on('SIGINT', () => { fs.writeFileSync('asked-inner', ''); process.exit() })",
    "fs.writeFileSync('listens', ''); setInterval(() => {}, 1000)",
  ].join('; ')
  const script = [
    "const fs = require('node:fs'); const { spawn } = require('node:child_process')",
    `spawn(process.execPath, ['-e', ${JSON.stringify(inner)}], { stdio: 'ignore', windowsHide: true })`,
    "process.on('SIGINT', () => { fs.writeFileSync('asked-outer', ''); process.exit() })",
    'setInterval(() => {}, 1000)',
  ].join('; ')
  const { child } = inJob([process.execPath, '-e', script], folder, { VECDO_STOP_TRACE: trace })
  await vi.waitFor(() => expect(existsSync(join(folder, 'listens'))).toBe(true), { timeout: 60_000, interval: 50 })
  killTree(child)
  await vi.waitFor(() => expect(existsSync(join(folder, 'asked-outer'))).toBe(true), SOON)
  await vi.waitFor(() => expect(existsSync(join(folder, 'asked-inner'))).toBe(true), SOON)
  await ended(child)
  traced('two consoles in a job', trace)
})

/** A program outside every job, on a console of its own, which notes when it gets Ctrl+C. */
async function bystander(folder: string) {
  const got = join(folder, 'interrupted')
  const script = `process.on('SIGINT', () => require('node:fs').writeFileSync(${JSON.stringify(got)}, '')); console.log('ready'); setInterval(() => {}, 1000)`
  const other = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  onTestFinished(() => void other.kill())
  await new Promise((resolve) => other.stdout.once('data', resolve))
  return { other, got }
}

/** A program in a job that leaves its console for the one of the program `pid`, and says whether it got there. */
const sitsOn = (pid: number) =>
  [
    '$api = Add-Type -Name Console -Namespace VecdoTest -PassThru -MemberDefinition \'[DllImport("kernel32.dll")] public static extern bool FreeConsole(); [DllImport("kernel32.dll")] public static extern bool AttachConsole(uint pid);\'',
    '[void]$api::FreeConsole()',
    `Set-Content -Path attached -Value ($api::AttachConsole(${pid}))`,
    'Start-Sleep -Seconds 60',
  ].join('\n')

// A program in a job can attach itself to the console of any program of the user, like that of the engine or of a
// terminal. The helper sends Ctrl+C only to a console on which every program is of its job.
withHelper(
  'a stop never interrupts a program outside the job, also when one of the job sits on its console',
  async () => {
    const folder = temporaryFolder()
    const trace = join(folder, 'trace')
    const { other, got } = await bystander(folder)
    const { child, said } = inJob(inPowerShell(sitsOn(other.pid as number)), folder, { VECDO_STOP_TRACE: trace })
    await vi.waitFor(() => expect(textOf(join(folder, 'attached')), said()).toContain('True'), {
      timeout: 60_000,
      interval: 50,
    })
    killTree(child)
    await ended(child)
    traced('a program of the job on the console of another', trace)
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(existsSync(got)).toBe(false)
    expect(other.exitCode).toBe(null)
  },
)

// PROBE: that the test above tells: without the look at who is on the console, the program outside is interrupted.
withHelper('PROBE without the look at the console, the program outside the job is interrupted', async () => {
  const folder = temporaryFolder()
  const trace = join(folder, 'trace')
  const { other, got } = await bystander(folder)
  const { child, said } = inJob(inPowerShell(sitsOn(other.pid as number)), folder, {
    VECDO_STOP_TRACE: trace,
    VECDO_STOP_UNCHECKED: '1',
  })
  await vi.waitFor(() => expect(textOf(join(folder, 'attached')), said()).toContain('True'), {
    timeout: 60_000,
    interval: 50,
  })
  killTree(child)
  await ended(child)
  traced('unchecked, a program of the job on the console of another', trace)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  console.log(`PROBE unchecked: the program outside was interrupted: ${existsSync(got)}`)
})

// PROBE: whether git takes its lock away on Ctrl+Break too.
withHelper('PROBE what git does with Ctrl+Break', async () => {
  const { lock, child, trace } = await slowAdd({ VECDO_STOP_EVENT: 'break' })
  killTree(child)
  await ended(child)
  traced('Ctrl+Break', trace)
  console.log(`PROBE Ctrl+Break: the lock is left: ${existsSync(lock)}, exit code ${child.exitCode}`)
})

// PROBE: what cmd.exe says and how long it takes when a check is stopped, whose command is a batch file like pnpm.cmd.
withHelper('PROBE what cmd.exe does with a batch file when it is asked to stop', async () => {
  const folder = temporaryFolder()
  const trace = join(folder, 'trace')
  writeFileSync(
    join(folder, 'probe.cmd'),
    ['@echo started', `@"${process.execPath}" -e "setTimeout(() => {}, 60000)"`, '@echo after', ''].join('\r\n'),
  )
  const shell = shellStart(inShell('probe.cmd'), helper)
  const [file = '', ...args] = shell.command
  const child = spawn(file, args, {
    cwd: folder,
    env: { ...process.env, VECDO_STOP_TRACE: trace },
    ...shell.options,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  onTestFinished(() => killTree(child, 'SIGKILL'))
  let said = ''
  child.stdout.on('data', (data) => (said += data))
  child.stderr.on('data', (data) => (said += data))
  await vi.waitFor(() => expect(said).toContain('started'), { timeout: 60_000, interval: 50 })
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const asked = Date.now()
  killTree(child)
  await ended(child)
  traced('cmd.exe with a batch file', trace)
  console.log(
    `PROBE cmd.exe ended ${Date.now() - asked} ms after it was asked, exit code ${child.exitCode}, said ${said.length} letters: ${JSON.stringify(said.slice(0, 600))}`,
  )
})

// In the data guard a program runs in a container of Windows, in the job of the helper around it.
test.runIf(guarded)('a git in the data guard of Windows is asked too, and takes its lock away', async () => {
  const { repo, lock, command } = waitingGit()
  const trace = join(temporaryFolder(), 'trace')
  const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
  const { child, said } = inJob(guard(command, [repo]), repo, { VECDO_STOP_TRACE: trace }, 'pipe')
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(true), { timeout: 60_000, interval: 50 })
  const asked = Date.now()
  killTree(child)
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(false), SOON)
  await ended(child)
  console.log(`PROBE a polite stop of git in the guard took ${Date.now() - asked} ms, exit code ${child.exitCode}`)
  traced('git update-index in the guard', trace)
  git(repo, 'add', 'README.md')
})

// PROBE: the same with the command of run_outside_guard, whose filter runs in the sh of Git for Windows.
test.runIf(guarded)('PROBE a git add with a slow filter in the data guard of Windows', async () => {
  const repo = temporaryRepository()
  writeFileSync(join(repo, '.gitattributes'), 'slow.txt filter=slow\n')
  writeFileSync(join(repo, 'slow.txt'), 'slow\n')
  const lock = join(repo, '.git', 'index.lock')
  const trace = join(temporaryFolder(), 'trace')
  const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
  const command = guard(inPowerShell("git -c filter.slow.clean='sleep 60; cat' add slow.txt"), [repo])
  const { child, said } = inJob(command, repo, { VECDO_STOP_TRACE: trace })
  const held = await vi
    .waitFor(() => expect(existsSync(lock)).toBe(true), { timeout: 60_000, interval: 50 })
    .then(() => true)
    .catch(() => false)
  killTree(child)
  await ended(child)
  traced('git add in PowerShell in the guard', trace)
  console.log(
    `PROBE in the guard: the lock was held: ${held}, is left: ${existsSync(lock)}, said: ${said().slice(-600)}`,
  )
})
