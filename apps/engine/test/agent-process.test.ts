import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AgentProcess } from '../src/agent-process.ts'
import { isAlive, temporaryFolder } from './helpers.ts'

const readPids = (folder: string) =>
  vi.waitFor(
    () => {
      const pids = readFileSync(join(folder, 'pids'), 'utf8').trim().split(' ').map(Number)
      expect(pids).toHaveLength(2)
      return pids
    },
    { timeout: 20_000 },
  )

/** A slow computer, like the Macs of GitHub, takes a while to start them and to end them. */
const gone = (pids: number[]) => vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), { timeout: 20_000 })

test('agents end when the engine is killed', async () => {
  const folder = temporaryFolder()
  const script = fileURLToPath(new URL('fakes/engine-that-dies.ts', import.meta.url))
  const engine = spawn(process.execPath, [script, folder], { stdio: 'ignore' })
  onTestFinished(() => void engine.kill('SIGKILL'))
  const pids = await readPids(folder)
  expect(pids.every(isAlive)).toBe(true)
  engine.kill('SIGKILL')
  await gone(pids)
}, 60_000)

test('what an agent leaves running ends with it', async () => {
  const folder = temporaryFolder()
  const agent = new AgentProcess(['/bin/sh', '-c', 'sleep 1000 & echo "$$ $!" > pids; echo done'], {
    cwd: folder,
    env: process.env,
  })
  const lines = []
  for await (const line of agent.lines) lines.push(line)
  expect(lines).toEqual(['done'])
  await gone(await readPids(folder))
}, 60_000)

test('a process that has ended but is not collected by its parent yet counts as ended', async () => {
  const folder = temporaryFolder()
  // The shell becomes a sleep that never collects the child it started.
  const parent = spawn('/bin/sh', ['-c', 'sleep 0.1 & echo $! > pid; exec sleep 30'], { cwd: folder, stdio: 'ignore' })
  onTestFinished(() => void parent.kill('SIGKILL'))
  const pid = await vi.waitFor(() => Number(readFileSync(join(folder, 'pid'), 'utf8').trim()) || Promise.reject())
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: 10_000 })
  // It is still there, as a zombie.
  expect(() => process.kill(pid, 0)).not.toThrow()
})

test('a command that does not exist ends with an explanation', async () => {
  const agent = new AgentProcess(['/does/not/exist'], { cwd: temporaryFolder(), env: {} })
  agent.send({ hello: true })
  for await (const _ of agent.lines);
  await agent.finish()
  expect(agent.stderr).toContain('ENOENT')
  expect(existsSync('/does/not/exist')).toBe(false)
})
