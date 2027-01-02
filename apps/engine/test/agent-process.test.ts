import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AgentProcess, cleanEnv, detectCli, START, whyItDoesNotRun } from '../src/agent-process.ts'
import { isAlive, temporaryFolder } from './helpers.ts'

/**
 * A slow computer takes a while to start them and to end them: the Macs of GitHub, and the slow container, where every
 * test file shares a quarter of a CPU and agents once took more than 20 seconds to end.
 */
const SLOW_MS = 60_000

const readPids = (folder: string) =>
  vi.waitFor(
    () => {
      const pids = readFileSync(join(folder, 'pids'), 'utf8').trim().split(' ').map(Number)
      expect(pids).toHaveLength(2)
      return pids
    },
    { timeout: SLOW_MS },
  )

const gone = (pids: number[]) => vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), { timeout: SLOW_MS })

test('agents end when the engine is killed', async () => {
  const folder = temporaryFolder()
  const script = fileURLToPath(new URL('fakes/engine-that-dies.ts', import.meta.url))
  const engine = spawn(process.execPath, [script, folder], { stdio: 'ignore' })
  onTestFinished(() => void engine.kill('SIGKILL'))
  const pids = await readPids(folder)
  expect(pids.every(isAlive)).toBe(true)
  engine.kill('SIGKILL')
  await gone(pids)
}, 150_000)

// The watcher of sh is for macOS and Linux. On Windows the job of vecdo-windows.exe ends the agent, as the test above shows.
test.skipIf(process.platform === 'win32')(
  'an agent does not run on when the engine is gone while it starts it',
  async () => {
    const folder = temporaryFolder()
    const script = 'trap "" TERM; sleep 1000 & echo "$$ $!" > pids; wait'
    const agent = spawn('/bin/sh', ['-c', START, '/bin/sh', '-c', script], {
      cwd: folder,
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    })
    onTestFinished(() => {
      try {
        process.kill(-(agent.pid ?? 0), 'SIGKILL')
      } catch {} // it has ended, as it should
    })
    // Like an engine that is killed right after it has started the agent: its end of the watcher's pipe closes.
    ;(agent.stdio[3] as Socket).destroy()
    await new Promise((resolve) => agent.on('exit', resolve))
    // Either it never got to start, or everything it started has ended with it.
    if (existsSync(join(folder, 'pids'))) await gone(await readPids(folder))
  },
  150_000,
)

// The watcher runs outside the guard: the cat and sleep of the system, never one that an agent made in a folder of PATH
// that stays open in the guard, like a temporary one (the review of 2026-12-11). Kill and trap are of sh itself.
test.skipIf(process.platform === 'win32')(
  'the watcher of an agent runs no program by its name',
  async () => {
    const folder = temporaryFolder()
    const planted = join(folder, 'bin')
    mkdirSync(planted)
    for (const name of ['cat', 'sleep', 'kill', 'trap']) {
      writeFileSync(join(planted, name), `#!/bin/sh\necho ${name} >> "${join(folder, 'ran')}"\n`, { mode: 0o755 })
    }
    const agent = spawn('/bin/sh', ['-c', START, '/bin/sh', '-c', 'echo "$$" > pid'], {
      cwd: folder,
      detached: true,
      env: { ...process.env, PATH: `${planted}${delimiter}${process.env.PATH ?? ''}` },
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    })
    const group = -(agent.pid ?? 0)
    onTestFinished(() => {
      try {
        process.kill(group, 'SIGKILL')
      } catch {} // it has ended, as it should
    })
    await new Promise((resolve) => agent.on('exit', resolve))
    // The end of the engine closes: the watcher ends the group, politely first, then after a while for sure.
    ;(agent.stdio[3] as Socket).destroy()
    const ended = () => {
      try {
        process.kill(group, 0)
        return false
      } catch {
        return true
      }
    }
    await vi.waitFor(() => expect(ended()).toBe(true), { timeout: SLOW_MS })
    expect(existsSync(join(folder, 'pid'))).toBe(true)
    expect(existsSync(join(folder, 'ran'))).toBe(false)
  },
  150_000,
)

test('what an agent leaves running ends with it', async () => {
  const folder = temporaryFolder()
  // On Windows a Node.js that starts another one, which runs on, like `sleep 1000 &` of the shell elsewhere.
  const windows = [
    process.execPath,
    '-e',
    "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true }); c.unref(); require('node:fs').writeFileSync('pids', process.pid + ' ' + c.pid); console.log('done')",
  ]
  const unix = ['/bin/sh', '-c', 'sleep 1000 & echo "$$ $!" > pids; echo done']
  const agent = new AgentProcess(process.platform === 'win32' ? windows : unix, { cwd: folder, env: process.env })
  const lines = []
  for await (const line of agent.lines) lines.push(line)
  expect(lines).toEqual(['done'])
  await gone(await readPids(folder))
}, 150_000)

// Like a server that an agent starts with `setsid`: the end of its group does not reach it, and it holds the output of
// the agent for as long as it runs. Waiting for the end of that output, a task stayed "running" for good, Stop got no
// answer and the engine could not end, so that no update came in (2026-12-25).
test('an agent that has ended counts as ended, also while a program that it left holds its output', async () => {
  const folder = temporaryFolder()
  const file = join(folder, 'pids')
  const runsOn = [fileURLToPath(new URL('fakes/runs-on.mjs', import.meta.url)), file]
  const holds = `
    const holder = require('node:child_process').spawn(process.execPath, ${JSON.stringify(runsOn)}, {
      stdio: ['ignore', 'inherit', 'inherit'],
      detached: true,
    })
    holder.unref()
    require('node:fs').writeFileSync('pids', process.pid + ' ' + holder.pid)
    console.log('done')`
  const agent = new AgentProcess([process.execPath, '-e', holds], { cwd: folder, env: process.env })
  const started = readPids(folder)
  onTestFinished(() => rmSync(file, { force: true })) // what it left ends then
  const lines = []
  for await (const line of agent.lines) lines.push(line)
  expect(lines).toEqual(['done'])
  await agent.finish()
  const [pid = 0, holder = 0] = await started
  expect(isAlive(pid)).toBe(false)
  // On Windows everything that the agent started is in its job, which has ended.
  if (process.platform !== 'win32') expect(isAlive(holder)).toBe(true)
}, 60_000)

// Windows keeps no zombies.
test.skipIf(process.platform === 'win32')(
  'a process that has ended but is not collected by its parent yet counts as ended',
  async () => {
    // The shell becomes a cat that never collects the child it started. While it is still a shell it would, and a slow
    // one is that for a while, so the child ends only once the cat has answered.
    const parent = spawn('/bin/sh', ['-c', 'sleep 1000 & echo $!; exec cat'], { stdio: ['pipe', 'pipe', 'ignore'] })
    onTestFinished(() => void parent.kill('SIGKILL'))
    const pid = Number(String((await once(parent.stdout, 'data'))[0]))
    expect(pid).toBeGreaterThan(1)
    onTestFinished(() => void process.kill(pid, 'SIGKILL'))
    parent.stdin.write('Are you the cat?')
    await once(parent.stdout, 'data')
    process.kill(pid, 'SIGKILL')
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: 10_000 })
    // It is still there, as a zombie.
    expect(() => process.kill(pid, 0)).not.toThrow()
  },
)

test('a command that does not exist ends with an explanation', async () => {
  const agent = new AgentProcess(['/does/not/exist'], { cwd: temporaryFolder(), env: {} })
  agent.send({ hello: true })
  for await (const _ of agent.lines);
  await agent.finish()
  expect(agent.stderr).toContain('ENOENT')
  expect(existsSync('/does/not/exist')).toBe(false)
})

test('what a program is given replaces a variable of the user that Windows takes for the same', () => {
  vi.stubEnv('NPM_CONFIG_CACHE', 'of the user')
  onTestFinished(() => void vi.unstubAllEnvs())
  const caches = (windows: boolean) =>
    Object.entries(cleanEnv({ npm_config_cache: 'of the task' }, windows)).filter(([name]) =>
      /^npm_config_cache$/i.test(name),
    )
  expect(caches(true)).toEqual([['npm_config_cache', 'of the task']])
  // Elsewhere they are two, and each program knows which one it reads.
  expect(caches(false)).toContainEqual(['NPM_CONFIG_CACHE', 'of the user'])
})

// A program of its own for each: a script that sh runs, which Windows does not start as a program.
test.skipIf(process.platform === 'win32')('a CLI that does not run is told from one that is only slow', async () => {
  const program = (script: string) => {
    const path = join(temporaryFolder(), 'codex')
    writeFileSync(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    return path
  }
  const found = (script: string, timeout?: number) => {
    const path = program(script)
    return detectCli('codex', path, [], timeout).then((cli) => cli?.version)
  }
  expect(await found('echo codex-cli 1.2.3')).toBe('1.2.3')
  expect(await found('echo codex-cli 1.2.3; exit 3')).toBe('1.2.3')
  // Nothing is known of these: a virus scanner may look at a new program for longer than Vecdo waits.
  expect(await found('echo hello')).toBeNull()
  expect(await found('exec sleep 30', 200)).toBeNull()
  // The words of the program are not told: nobody knows what is in them.
  await expect(found('echo no library >&2; exit 127')).rejects.toThrow(/^it ended with 127$/)
  await expect(found('kill -9 $$')).rejects.toThrow(/^it ended with SIGKILL$/)
  expect(await detectCli('codex', join(temporaryFolder(), 'gone'))).toBeNull()
})

test('a program that something holds for a moment is not told as one that does not run', () => {
  const failed = (code: string) => Object.assign(new Error(`spawn ${code}`), { code })
  for (const code of ['EBUSY', 'ETXTBSY', 'EAGAIN', 'EMFILE', 'ENOMEM'])
    expect(whyItDoesNotRun(failed(code))).toBeNull()
  for (const code of ['UNKNOWN', 'EPERM', 'EACCES']) expect(whyItDoesNotRun(failed(code))).toBe(`spawn ${code}`)
})
