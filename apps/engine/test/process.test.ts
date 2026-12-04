import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'
import { type ChatEvent, EngineInfo } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url))

/** Starts the engine the way a user does, as its own process. */
function launch(dataDir: string) {
  const child = spawn(process.execPath, [MAIN], {
    env: { ...process.env, VECDO_HOME: dataDir, VECDO_ECHO: '1' },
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
    { timeout: 10_000 },
  )
  const client = await EngineClient.connect(info)
  onTestFinished(() => client.close())
  return client
}

const temporaryDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'vecdo-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('history survives a killed engine, and the cut-off turn is marked', async () => {
  const dataDir = temporaryDataDir()
  const first = launch(dataDir)
  let client = await connect(dataDir, first.child)
  const chatId = randomUUID()
  await client.request('chat.create', { id: chatId, title: 'Survivor' })
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const turn = { chatId, accountId: 'echo', model: 'any' }
  await client.request('turn.start', { ...turn, id: randomUUID(), text: 'word '.repeat(1_000) })
  await vi.waitFor(() => expect(events.length).toBeGreaterThan(5), { timeout: 10_000 })
  first.child.kill('SIGKILL')
  await client.closed

  const second = launch(dataDir)
  client = await connect(dataDir, second.child)
  expect(await client.request('chat.list', {})).toMatchObject([{ id: chatId, title: 'Survivor' }])
  const seenBefore = events.length
  await client.watch(chatId, seenBefore, (event) => events.push(event))
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })

  await client.request('turn.start', { ...turn, id: randomUUID(), text: 'continue' })
  await vi.waitFor(() => expect(events.at(-1)?.event.type).toBe('turn.finished'), { timeout: 10_000 })
  expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))
}, 30_000)

test('a second engine on the same folder refuses to start, and the first keeps working', async () => {
  const dataDir = temporaryDataDir()
  const first = launch(dataDir)
  const client = await connect(dataDir, first.child)
  const second = launch(dataDir)
  const [code] = await once(second.child, 'exit')
  expect(code).not.toBe(0)
  expect(second.output()).toContain('Another engine is already using')
  expect(await client.request('chat.list', {})).toEqual([])
}, 30_000)

test('a normal stop ends running turns and removes the address file', async () => {
  const dataDir = temporaryDataDir()
  const { child } = launch(dataDir)
  const client = await connect(dataDir, child)
  const chatId = randomUUID()
  await client.request('chat.create', { id: chatId, title: 'Stop' })
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const params = { id: randomUUID(), chatId, accountId: 'echo', model: 'any', text: 'word '.repeat(1_000) }
  await client.request('turn.start', params)
  child.kill('SIGTERM')
  const [code] = await once(child, 'exit')
  expect(code).toBe(0)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })
  expect(existsSync(join(dataDir, 'engine.json'))).toBe(false)
}, 30_000)
