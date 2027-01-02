import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import { afterAll, expect, onTestFinished, test, vi } from 'vitest'
import { isAlive, temporaryRepository } from './helpers.ts'

// The launcher reads where the engine is from VECDO_HOME when it is loaded, and the engine it starts gets it too.
const home = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-launch-')))
process.env.VECDO_HOME = home
const { OtherVersion, openEngine, readInfo, stopEngine } = await import('../src/launch.ts')
const { codeOf } = await import('../src/code.ts')
const { EngineNotStarted } = await import('../src/not-started.ts')

afterAll(async () => {
  await stopEngine()
  // Windows still holds the files of a program for a moment after it has ended, as for `temporaryFolder`.
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
})

/** Makes the running engine look like one of another version, like one that still runs after an update. */
function pretendOlder(): void {
  const file = join(home, 'engine.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), code: 'older' }))
}

/** A task of the echo agent that waits for an answer, so that its turn runs. */
async function waitingTask(client: EngineClient): Promise<void> {
  // Cut off, it waits here. That it goes on by itself is tested in going-on.test.ts.
  await client.request('settings.set', { goOnAfterRestart: false })
  const accountId = randomUUID()
  await client.request('account.add', { id: accountId, family: 'echo', label: 'Parrot' })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Task' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Task' })
  const text = 'ask Which colour? | Teal | Red'
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  await vi.waitFor(async () => expect(await client.request('engine.status', {})).toEqual({ running: 1 }), 20_000)
}

test('an engine of another version is started again when it works on nothing, and else only when the user says so', async () => {
  const first = await openEngine()
  expect(readInfo()?.code).toBe(codeOf())
  const firstPid = readInfo()?.pid
  // The same version is used as it is.
  ;(await openEngine()).close()
  expect(readInfo()?.pid).toBe(firstPid)

  await waitingTask(first)
  first.close()
  pretendOlder()
  const refused = await openEngine().catch((error: unknown) => error)
  expect(refused).toBeInstanceOf(OtherVersion)
  expect(refused).toMatchObject({ running: 1, message: expect.stringContaining('with 1 task. When it is done') })
  expect(readInfo()?.pid).toBe(firstPid) // nothing was stopped

  const restarted = await openEngine({ restart: true })
  const secondPid = readInfo()?.pid
  expect(secondPid).not.toBe(firstPid)
  expect(readInfo()?.code).toBe(codeOf())
  // The turn that ran was cut off, and can go on.
  expect(await restarted.request('engine.status', {})).toEqual({ running: 0 })
  expect((await restarted.request('chat.list', {}))[0]?.status).toBe('interrupted')
  restarted.close()

  // Working on nothing, it is simply started again with this version.
  pretendOlder()
  ;(await openEngine()).close()
  expect(readInfo()?.pid).not.toBe(secondPid)
  expect(readInfo()?.code).toBe(codeOf())
}, 120_000)

test('two clients that start the engine at the same moment both get the one that won', async () => {
  await stopEngine()
  // Like the app and `vecdo`, or a window whose effects run twice while Vecdo is developed.
  const [first, second] = await Promise.all([openEngine(), openEngine()])
  const pid = readInfo()?.pid
  expect(await first.request('engine.status', {})).toEqual({ running: 0 })
  expect(await second.request('engine.status', {})).toEqual({ running: 0 })
  expect(readInfo()?.pid).toBe(pid)
  first.close()
  second.close()
})

test.skipIf(process.platform === 'win32')(
  'the engine runs in its own folder, not in the folder of whoever started it, which agents may write',
  async () => {
    ;(await openEngine()).close()
    const pid = String(readInfo()?.pid)
    // As the system says: on Linux in /proc, on macOS with lsof.
    const cwd =
      process.platform === 'linux'
        ? readlinkSync(`/proc/${pid}/cwd`)
        : execFileSync('/usr/sbin/lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], { encoding: 'utf8' })
            .split('\n')
            .find((line) => line.startsWith('n'))
            ?.slice(1)
    // The tests run in the repository: an engine that took their folder would be elsewhere (H3).
    expect(cwd).toBe(home)
  },
)

/** A program that runs the engine like Node.js, after `first` in the shell. */
function nodeAfter(first: string): string {
  const program = join(home, 'node-after')
  writeFileSync(program, `#!/bin/sh\n${first}\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 })
  return program
}

test.skipIf(process.platform === 'win32')(
  'an engine that takes long to start on a busy computer is waited for, and one that ends is told at once',
  async () => {
    await stopEngine()
    // Its engine begins only once the launcher has waited for it for 30 s, by a clock that the test puts ahead.
    const [begun, goOn] = [join(home, 'begun'), join(home, 'go-on')]
    const now = Date.now
    let ahead = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead)
    onTestFinished(() => clock.mockRestore())
    // It ends with the folder of the test, so that nothing goes on when the test fails.
    const waits = `: > '${begun}'; until [ -e '${goOn}' ]; do [ -e '${begun}' ] || exit 1; sleep 0.1; done`
    const opened = openEngine({ node: nodeAfter(waits) })
    await vi.waitFor(() => expect(existsSync(begun)).toBe(true), 20_000)
    ahead = 30_000
    await new Promise((resolve) => setTimeout(resolve, 500))
    writeFileSync(goOn, '')
    const client = await opened
    expect(await client.request('engine.status', {})).toEqual({ running: 0 })
    client.close()
    clock.mockRestore()

    await stopEngine()
    // Also one that a signal ends, like when it crashes or the memory is full, which leaves no exit code.
    for (const [end, why] of [
      ['exit 3', 'It ended with an error that Vecdo does not know.'],
      ['kill -9 $$', 'Something on this computer ended it (SIGKILL).'],
      ["echo 'Error: ENOSPC: no space left on device' >&2; exit 1", 'The disk is full.'],
    ] as const) {
      const started = performance.now()
      const failed = await openEngine({ node: nodeAfter(end) }).catch((error: unknown) => error)
      expect(failed, end).toBeInstanceOf(EngineNotStarted)
      expect(failed).toMatchObject({ why: expect.stringContaining(why), log: join(home, 'engine.log') })
      expect(String(failed)).toContain('The engine did not start. ')
      expect(performance.now() - started, end).toBeLessThan(30_000)
    }
    // What an engine before this one left in the log says nothing about this one.
    await expect(openEngine({ node: nodeAfter('exit 3') })).rejects.toThrow('that Vecdo does not know')
    await expect(openEngine({ node: join(home, 'gone') })).rejects.toThrow('A part of Vecdo is missing')
  },
)

test('only who ends the engine for good says so: what its tasks left running goes on while another one comes', async () => {
  const asks = vi.spyOn(EngineClient.prototype, 'request')
  onTestFinished(() => asks.mockRestore())
  ;(await openEngine()).close()
  // Like the app before an update.
  expect(await stopEngine()).toBe(true)
  expect(asks).toHaveBeenCalledWith('engine.quit', {})
  asks.mockClear()
  ;(await openEngine()).close()
  // Like `vecdo quit`.
  expect(await stopEngine(undefined, undefined, { forGood: true })).toBe(true)
  expect(asks).toHaveBeenCalledWith('engine.quit', { forGood: true })
})

// Like one of 0.1.6, which waits for ever for an agent that never ends.
test.skipIf(process.platform === 'win32')(
  'an engine that takes the order to stop and never ends is ended, so that the next one can start',
  async () => {
    await stopEngine()
    const never = new URL('fakes/never-ends.mjs', import.meta.url).href
    ;(await openEngine({ node: nodeAfter(`export NODE_OPTIONS='--import=${never}'`) })).close()
    const pid = readInfo()?.pid ?? 0
    const file = join(home, 'never-ends')
    writeFileSync(file, '')
    onTestFinished(() => rmSync(file, { force: true }))
    expect(await stopEngine(undefined, 1_500)).toBe(true)
    expect(isAlive(pid)).toBe(false)
    rmSync(file)
    const client = await openEngine()
    expect(readInfo()?.pid).not.toBe(pid)
    expect(await client.request('engine.status', {})).toEqual({ running: 0 })
    client.close()
  },
)
