import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type ChatEvent, EngineInfo } from '@vecdo/protocol'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { addAccount, connect as connectTo, ended, newChat, notOnWindowsYet, temporaryFolder } from './helpers.ts'

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url))

/**
 * When the test that runs ends, less a second. A wait for a started process gets all the time of its test, which is
 * the time of the project for a slow computer (vitest.config.ts), and still says what was not there: a Mac of GitHub
 * started an engine later than 10 s (run 50753826780).
 */
let ends = 0
beforeEach(({ task }) => {
  ends = Date.now() + task.timeout - 1_000
})
const left = () => ends - Date.now()

/** Starts the engine the way a user does, as its own process. */
function launch(dataDir: string) {
  const child = spawn(process.execPath, [MAIN], {
    env: { ...process.env, VECDO_HOME: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  onTestFinished(() => void child.kill('SIGKILL'))
  let output = ''
  child.stdout.on('data', (data) => (output += data))
  child.stderr.on('data', (data) => (output += data))
  return { child, output: () => output }
}

async function connect(dataDir: string, child: ChildProcess) {
  const info = await vi.waitFor(
    () => {
      const found = EngineInfo.parse(JSON.parse(readFileSync(join(dataDir, 'engine.json'), 'utf8')))
      expect(found.pid).toBe(child.pid)
      return found
    },
    { timeout: left() },
  )
  return connectTo({ ...info, dataDir })
}

test('history survives a killed engine, and the cut-off turn is marked', async () => {
  const dataDir = temporaryFolder()
  const first = launch(dataDir)
  let client = await connect(dataDir, first.child)
  // That it goes on by itself is tested in going-on.test.ts. Here the cut-off turn waits.
  await client.request('settings.set', { goOnAfterRestart: false })
  const accountId = await addAccount(client, 'echo')
  const { chat, workspace } = await newChat(client)
  const chatId = chat.id
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const turn = { chatId, accountId, model: 'any' }
  await client.request('turn.start', { ...turn, id: randomUUID(), text: 'word '.repeat(1_000) })
  await vi.waitFor(() => expect(events.length).toBeGreaterThan(5), { timeout: left() })
  first.child.kill('SIGKILL')
  await client.closed

  const second = launch(dataDir)
  client = await connect(dataDir, second.child)
  expect(await client.request('chat.list', { workspaceId: workspace.id })).toMatchObject([
    { id: chat.id, lastTurn: { status: 'interrupted' } },
  ])
  const seenBefore = events.length
  await client.watch(chatId, seenBefore, (event) => events.push(event))
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })

  await client.request('turn.start', { ...turn, id: randomUUID(), text: 'continue' })
  await ended(events, 2, left())
  expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))
})

test('a second engine on the same folder refuses to start, and the first keeps working', async () => {
  const dataDir = temporaryFolder()
  const first = launch(dataDir)
  const client = await connect(dataDir, first.child)
  const second = launch(dataDir)
  const [code] = await once(second.child, 'exit')
  // Without an error, so that the service of the session does not start it again and again.
  expect(code).toBe(0)
  expect(second.output()).toContain('Another engine is already using')
  expect(await client.request('account.list', {})).toEqual([])
})

// SIGTERM ends a process at once on Windows; the test below stops it there.
notOnWindowsYet('a normal stop ends running turns and removes the address file', async () => {
  const dataDir = temporaryFolder()
  const { child } = launch(dataDir)
  const client = await connect(dataDir, child)
  const accountId = await addAccount(client, 'echo')
  const chatId = (await newChat(client)).chat.id
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const params = { id: randomUUID(), chatId, accountId, model: 'any', text: 'word '.repeat(1_000) }
  await client.request('turn.start', params)
  child.kill('SIGTERM')
  const [code] = await once(child, 'exit')
  expect(code).toBe(0)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })
  expect(existsSync(join(dataDir, 'engine.json'))).toBe(false)
})

test('a client can stop the engine the same way, also on Windows, which has no SIGTERM', async () => {
  const dataDir = temporaryFolder()
  const { child } = launch(dataDir)
  const client = await connect(dataDir, child)
  const accountId = await addAccount(client, 'echo')
  const chatId = (await newChat(client)).chat.id
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const params = { id: randomUUID(), chatId, accountId, model: 'any', text: 'word '.repeat(1_000) }
  await client.request('turn.start', params)
  expect(await client.request('engine.quit', {})).toEqual({})
  const [code] = await once(child, 'exit')
  expect(code).toBe(0)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })
  expect(existsSync(join(dataDir, 'engine.json'))).toBe(false)
})
