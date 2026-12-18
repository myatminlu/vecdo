import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, onTestFinished, test, vi } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { findOnPath, inPowerShell, inShell, killTree, systemProgram } from '../src/platform.ts'
import { JOB_STOP_MS, jobbed, shellStart, windowsHelper } from '../src/windows-helper.ts'
import { isAlive, temporaryFolder, temporaryRepository } from './helpers.ts'

// A stop on Windows asks first: Windows ends a program at once, and a git that is ended at once leaves its
// `index.lock`, after which nothing can be added, committed or merged in that repository. vecdo-windows.exe, which CI
// builds on Windows before the tests, sends Ctrl+C to the consoles of its job and ends the job for sure soon after.
// Elsewhere there is no helper, and these do not run.
const helper = windowsHelper()
const withHelper = test.runIf(helper !== null)
const guarded = helper !== null && (await windowsHasGuard(helper))

// Fails where the guard is expected, like in the job windows-guard, instead of skipping its test below.
test.runIf(process.env.VECDO_EXPECT_GUARD === '1')('this Windows has the guard, for the stop in it', () => {
  expect(guarded).toBe(true)
})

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
function inJob(command: string[], cwd: string, stdin: 'ignore' | 'pipe' = 'ignore') {
  const [file = '', ...args] = jobbed(command, helper)
  expect(file).toBe(helper)
  const child = spawn(file, args, {
    cwd,
    env: process.env,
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
async function slowAdd(then = '') {
  const repo = temporaryRepository()
  writeFileSync(join(repo, '.gitattributes'), 'slow.txt filter=slow\n')
  writeFileSync(join(repo, 'slow.txt'), 'slow\n')
  const lock = join(repo, '.git', 'index.lock')
  const job = inJob(inPowerShell(`git -c filter.slow.clean='sleep 60; cat' add slow.txt${then}`), repo)
  await vi.waitFor(() => expect(existsSync(lock), job.said()).toBe(true), { timeout: 60_000, interval: 50 })
  return { repo, lock, ...job }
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

/** The files that are added in a repository and not committed. */
const added = (repo: string) => git(repo, 'diff', '--cached', '--name-only').trim()

// Why a stop asks first.
withHelper('a git that is ended at once leaves its lock, and nothing can be added after it', async () => {
  const { repo, lock, child } = await slowAdd()
  killTree(child, 'SIGKILL')
  await ended(child)
  expect(existsSync(lock)).toBe(true)
  expect(() => git(repo, 'add', '.gitattributes')).toThrow(/index\.lock/)
})

// git itself hears Ctrl+C. The sh of Git for Windows and its sleep, which run the filter, do not without a terminal:
// they are held until the job is ended. The add was stopped, not finished: a git whose filter is ended goes on without
// it, adds the file and takes its lock away itself, which would look the same.
withHelper('a git that is asked to stop takes its lock away, and the next one adds', async () => {
  const { repo, lock, child, said } = await slowAdd()
  killTree(child)
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(false), SOON)
  await ended(child)
  expect(added(repo), said()).toBe('')
  git(repo, 'add', '.gitattributes')
  expect(added(repo)).toBe('.gitattributes')
})

/**
 * A git that holds the lock of the index under a parent like the engine that `vecdo` starts: without a console, in a
 * process group of its own, which ignores Ctrl+C, as everything does that it starts, unless the helper says otherwise.
 * The number of the helper that runs the git in its job.
 */
async function underAnEngineWithoutConsole() {
  const { repo, lock, command } = waitingGit()
  const engine = [
    "const [file, ...args] = process.argv.slice(1); const { spawn } = require('node:child_process')",
    "const child = spawn(file, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })",
    "console.log(child.pid); child.on('exit', () => process.exit())",
  ].join('; ')
  const parent = spawn(process.execPath, ['-e', engine, ...jobbed(command, helper)], {
    cwd: repo,
    env: process.env,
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
  return { pid, lock }
}

withHelper('a git is asked also when the engine has no console and ignores Ctrl+C itself', async () => {
  const { pid, lock } = await underAnEngineWithoutConsole()
  execFileSync(helper as string, ['stop', String(pid)], { stdio: 'pipe', windowsHide: true })
  await vi.waitFor(() => expect(existsSync(lock)).toBe(false), SOON)
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), SOON)
})

const IGNORES = "process.on('SIGINT', () => {}); process.on('SIGBREAK', () => {}); setInterval(() => {}, 1000)"

withHelper('a program that does not listen is ended for sure, with what it started', async () => {
  const folder = temporaryFolder()
  const script = [
    "const fs = require('node:fs'); const { spawn } = require('node:child_process')",
    `const child = spawn(process.execPath, ['-e', ${JSON.stringify(IGNORES)}], { stdio: 'ignore' })`,
    "process.on('SIGINT', () => fs.writeFileSync('asked', '')); process.on('SIGBREAK', () => {})",
    "fs.writeFileSync('pids', process.pid + ' ' + child.pid); setInterval(() => {}, 1000)",
  ].join('; ')
  const { child } = inJob([process.execPath, '-e', script], folder)
  const pids = await vi.waitFor(
    () => {
      const pids = readFileSync(join(folder, 'pids'), 'utf8').trim().split(' ').map(Number)
      expect(pids).toHaveLength(2)
      return pids
    },
    { timeout: 60_000, interval: 50 },
  )
  expect(pids.every(isAlive)).toBe(true)
  // Asked by the helper alone, not through `killTree`, which ends a job itself three seconds later: here only the
  // helper of the job can end it.
  execFileSync(helper as string, ['stop', String(child.pid)], { stdio: 'pipe', windowsHide: true })
  await vi.waitFor(() => expect(existsSync(join(folder, 'asked'))).toBe(true), SOON)
  await vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), SOON)
  await ended(child)
})

// Then `killTree` ends it at once, as it always did.
withHelper('a program that is no helper with a job cannot be asked to stop', () => {
  const asked = spawnSync(helper as string, ['stop', String(process.pid)], { encoding: 'utf8', windowsHide: true })
  expect(asked.status).toBe(1)
})

/**
 * A batch file that waits in a program, which notes when it gets Ctrl+C and ends, and then writes a file itself, starts
 * a program and says "after". What of it went on is told by `wentOn`.
 */
function batchFile(folder: string) {
  const node = `@"${process.execPath}" -e`
  const waits = [
    "const fs = require('node:fs')",
    "process.on('SIGINT', () => { fs.writeFileSync('asked', ''); process.exit(130) })",
    "fs.writeFileSync('waits', ''); setTimeout(() => {}, 60000)",
  ].join('; ')
  const steps = [
    `${node} "${waits}"`,
    '@echo yes> wrote-itself',
    `${node} "require('node:fs').writeFileSync('started-a-program', '')"`,
    '@echo after',
    '',
  ]
  writeFileSync(join(folder, 'steps.cmd'), steps.join('\r\n'))
}

const wentOn = (folder: string, said: string) => [
  ...['wrote-itself', 'started-a-program'].filter((name) => existsSync(join(folder, name))),
  ...(said.includes('after') ? ['after'] : []),
]

// Ctrl+C ends a program, not the script that started it: cmd.exe asks "Terminate batch job (Y/N)?", gets no answer, and
// goes on with the next line of a batch file, like the one of a check. A stop must never make a script skip a step and
// go on: what cmd.exe does itself, like `del`, `rd`, `move` or writing a file, as little as a program. So cmd.exe is
// held until the job is ended.
withHelper('a batch file that is asked to stop does not go on with its next lines', async () => {
  const folder = temporaryFolder()
  batchFile(folder)
  // Like a check: a line of cmd.exe in a job of the helper.
  const shell = shellStart(inShell('steps.cmd'), helper)
  const [file = '', ...args] = shell.command
  const child = spawn(file, args, { cwd: folder, ...shell.options, stdio: ['ignore', 'pipe', 'pipe'] })
  onTestFinished(() => killTree(child, 'SIGKILL'))
  let said = ''
  child.stdout.on('data', (data) => (said += data))
  child.stderr.on('data', (data) => (said += data))
  await vi.waitFor(() => expect(existsSync(join(folder, 'waits')), said).toBe(true), { timeout: 60_000, interval: 50 })
  killTree(child)
  await ended(child)
  // Its program has ended by Ctrl+C, and the helper does not wait for the cmd.exe that it holds.
  expect(Date.now() - statSync(join(folder, 'asked')).mtimeMs, said).toBeLessThan(JOB_STOP_MS / 2)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(wentOn(folder, said)).toEqual([])
})

// The sh of Git for Windows does not hear Ctrl+C without a terminal, and starts a program of Windows so that it ignores
// Ctrl+C: its git stayed, and was ended with its lock. So the helper holds such a shell with all under it, so that its
// script does not go on, but its git, which it makes hear Ctrl+C again. Here an alias of git runs the script, as a
// script of a project would.
withHelper('a git that a script of sh runs takes its lock away too, and the script does not go on', async () => {
  const { repo, lock, command } = waitingGit()
  const [program = ''] = command
  const script = 'alias.steps=!git update-index --index-info; echo yes > wrote-itself'
  const { child, said } = inJob([program, '-c', script, 'steps'], repo, 'pipe')
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(true), { timeout: 60_000, interval: 50 })
  killTree(child)
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(false), SOON)
  await ended(child)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(existsSync(join(repo, 'wrote-itself')), said()).toBe(false)
  git(repo, 'add', 'README.md')
})

/** The bash of Git for Windows, of the git on PATH: Git Bash, in which an agent's CLI runs its commands. */
function gitBash() {
  // Like C:/Program Files/Git/mingw64/libexec/git-core.
  const core = execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim()
  const bash = join(core, '..', '..', '..', 'bin', 'bash.exe')
  expect(existsSync(bash), bash).toBe(true)
  return bash
}

// Claude Code runs a command as a line of Git Bash, outside the data guard: its git is asked like any other.
withHelper('a git that a line of Git Bash runs takes its lock away, and the line does not go on', async () => {
  const { repo, lock } = waitingGit()
  const line = 'git update-index --index-info; echo yes > wrote-itself'
  const { child, said } = inJob([gitBash(), '-c', line], repo, 'pipe')
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(true), { timeout: 60_000, interval: 50 })
  killTree(child)
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(false), SOON)
  await ended(child)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(existsSync(join(repo, 'wrote-itself')), said()).toBe(false)
  git(repo, 'add', 'README.md')
})

// The command of run_outside_guard runs in PowerShell, which ends its whole line on Ctrl+C.
withHelper('a line of PowerShell that is asked to stop does not go on with what comes after its git', async () => {
  const { repo, lock, child, said } = await slowAdd('; Set-Content -Path wrote-itself -Value yes')
  killTree(child)
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(false), SOON)
  await ended(child)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(existsSync(join(repo, 'wrote-itself')), said()).toBe(false)
  expect(added(repo), said()).toBe('')
})

// A shell that does not hear Ctrl+C must not look ended to the program that started it before that one has heard
// Ctrl+C itself, or its script goes on: here PowerShell, with the next command of its line, after a git whose alias
// runs in the sh of Git for Windows.
withHelper('a line of PowerShell does not go on either when a shell under it does not hear Ctrl+C', async () => {
  const repo = temporaryRepository()
  const line = "git -c alias.steps='!echo yes > started; sleep 60' steps; Set-Content -Path wrote-itself -Value yes"
  const { child, said } = inJob(inPowerShell(line), repo)
  await vi.waitFor(() => expect(existsSync(join(repo, 'started')), said()).toBe(true), {
    timeout: 60_000,
    interval: 50,
  })
  killTree(child)
  await ended(child)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(existsSync(join(repo, 'wrote-itself')), said()).toBe(false)
})

// The same in a job with many consoles, like the one of an agent's CLI, which starts each command on a console of its
// own: Ctrl+C reaches them one after the other, so the one of PowerShell late, whichever way round Windows names them.
withHelper('nor does it go on when Ctrl+C reaches its console late, after those of many other programs', async () => {
  const repo = temporaryRepository()
  const line = "git -c alias.steps='!echo yes > started; sleep 60' steps; Set-Content -Path wrote-itself -Value yes"
  const idle = [systemProgram('ping.exe'), '-n', '120', '127.0.0.1']
  const script = [
    "const fs = require('node:fs'); const { spawn } = require('node:child_process')",
    "const start = ([file, ...args]) => spawn(file, args, { stdio: 'ignore', windowsHide: true })",
    `const many = () => { for (let i = 0; i < 40; i++) start(${JSON.stringify(idle)}) }`,
    `many(); setTimeout(() => { start(${JSON.stringify(inPowerShell(line))}); setTimeout(many, 1000) }, 1000)`,
    "setTimeout(() => fs.writeFileSync('all-there', ''), 4000); setInterval(() => {}, 1000)",
  ].join('; ')
  const { child, said } = inJob([process.execPath, '-e', script], repo)
  const there = () => ['started', 'all-there'].filter((name) => existsSync(join(repo, name)))
  await vi.waitFor(() => expect(there(), said()).toHaveLength(2), { timeout: 60_000, interval: 50 })
  killTree(child)
  await ended(child)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(existsSync(join(repo, 'wrote-itself')), said()).toBe(false)
})

// An agent's CLI starts its commands without a window, and so each on a console of its own.
withHelper('every console of a job is asked, also the one of a program that was started without a window', async () => {
  const folder = temporaryFolder()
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
  const { child } = inJob([process.execPath, '-e', script], folder)
  await vi.waitFor(() => expect(existsSync(join(folder, 'listens'))).toBe(true), { timeout: 60_000, interval: 50 })
  killTree(child)
  await vi.waitFor(() => expect(existsSync(join(folder, 'asked-outer'))).toBe(true), SOON)
  await vi.waitFor(() => expect(existsSync(join(folder, 'asked-inner'))).toBe(true), SOON)
  await ended(child)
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
    const { other, got } = await bystander(folder)
    const { child, said } = inJob(inPowerShell(sitsOn(other.pid as number)), folder)
    await vi.waitFor(() => expect(textOf(join(folder, 'attached')), said()).toContain('True'), {
      timeout: 60_000,
      interval: 50,
    })
    killTree(child)
    await ended(child)
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(existsSync(got)).toBe(false)
    expect(other.exitCode).toBe(null)
  },
)

// In the data guard a program runs in a container of Windows, in the job of the helper around it.
test.runIf(guarded)('a git in the data guard of Windows is asked too, and takes its lock away', async () => {
  const { repo, lock, command } = waitingGit()
  const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
  const { child, said } = inJob(guard(command, [repo]), repo, 'pipe')
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(true), { timeout: 60_000, interval: 50 })
  killTree(child)
  await vi.waitFor(() => expect(existsSync(lock), said()).toBe(false), SOON)
  await ended(child)
  git(repo, 'add', 'README.md')
})

// There too the helper around the guard holds the cmd.exe that runs in it.
test.runIf(guarded)('a batch file in the data guard of Windows does not go on with its next lines either', async () => {
  const folder = temporaryFolder()
  batchFile(folder)
  const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
  const { child, said } = inJob(guard([systemProgram('cmd.exe'), '/d', '/c', 'steps.cmd'], [folder]), folder)
  await vi.waitFor(() => expect(existsSync(join(folder, 'waits')), said()).toBe(true), {
    timeout: 60_000,
    interval: 50,
  })
  killTree(child)
  await ended(child)
  expect(existsSync(join(folder, 'asked')), said()).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(wentOn(folder, said())).toEqual([])
})

// PROBE, to be removed: whether the shell of Git for Windows runs in the data guard, with the git of this computer and
// with the release candidate of 2.98, whose runtime was changed for containers of Windows
// (git-for-windows/msys2-runtime#148).
test.runIf(guarded)(
  'PROBE: the shell of Git for Windows in the data guard, of this computer and of 2.98',
  () => {
    const folder = temporaryFolder()
    const arch = process.arch === 'arm64' ? 'arm64' : '64-bit'
    const release = 'https://github.com/git-for-windows/git/releases/download/v2.98.0-rc1.windows.1'
    const zip = join(folder, 'mingit.zip')
    const run = (file: string, args: string[], cwd = folder) => {
      const done = spawnSync(file, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 300_000 })
      return `exit ${done.status}${done.error ? ` (${done.error.message})` : ''}: ${`${done.stdout}${done.stderr}`.trim().slice(0, 600)}`
    }
    console.log('PROBE download:', run('curl.exe', ['-sSL', '-o', zip, `${release}/MinGit-2.98.0-rc1-${arch}.zip`]))
    const root = join(folder, 'mingit')
    mkdirSync(root)
    console.log('PROBE unpack:', run('tar.exe', ['-xf', zip, '-C', root]))
    const newGit = join(root, 'cmd', 'git.exe')
    const oldGit = findOnPath('git.exe') ?? 'git.exe'
    console.log('PROBE versions:', run(oldGit, ['--version']), '|', run(newGit, ['--version']))
    const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const scripts = {
      echo: 'echo started',
      'a pipe and a subshell': 'echo hi | while read word; do echo "got $word"; done',
      'a substitution': 'echo "sub $(echo inner)"',
      '/dev/null': 'echo quiet > /dev/null && echo done',
      'a program of Windows': 'git --version',
      'a file': 'echo yes > wrote && echo wrote',
    }
    for (const [name, program] of Object.entries({ 'this computer': oldGit, '2.98': newGit })) {
      for (const [what, script] of Object.entries(scripts)) {
        const repo = temporaryRepository()
        const [file = '', ...args] = guard([program, '-c', `alias.probe=!${script}`, 'probe'], [repo])
        console.log(`PROBE ${name}, ${what}, in the guard:`, run(file, args, repo))
      }
      const repo = temporaryRepository()
      mkdirSync(join(repo, '.git', 'hooks'), { recursive: true })
      writeFileSync(join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "hook ran"\nexit 0\n')
      writeFileSync(join(repo, 'new.txt'), 'new\n')
      const inGuard = (args: string[]) => {
        const [file = '', ...rest] = guard([program, ...args], [repo])
        return run(file, rest, repo)
      }
      console.log(`PROBE ${name}, add in the guard:`, inGuard(['add', 'new.txt']))
      console.log(`PROBE ${name}, commit with a hook in the guard:`, inGuard(['commit', '-m', 'Probe']))
      // Many times, for a shell that only starts at times. A guard is made for one start.
      const tries = Array.from({ length: 30 }, () => inGuard(['-c', 'alias.probe=!echo started | cat', 'probe']))
      const failed = tries.filter((said) => !said.includes('started'))
      console.log(
        `PROBE ${name}, the shell started ${tries.length - failed.length} of ${tries.length} times`,
        failed[0],
      )
    }
  },
  900_000,
)
