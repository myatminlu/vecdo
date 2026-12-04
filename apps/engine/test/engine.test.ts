import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as immediate, setTimeout as sleep } from 'node:timers/promises'
import { EngineClient } from '@vecdo/client'
import { type AgentEvent, type ChatEvent, PROTOCOL_VERSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'

/** An agent that reports what the generator yields and ignores requests to stop. */
const scripted = (events: () => AsyncGenerator<AgentEvent>): AgentAdapter => ({
  run: () => ({ events: events(), stop: () => {} }),
})

async function setup(accounts: Record<string, AgentAdapter> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'vecdo-'))
  const engine = await startEngine(dataDir, new Map(Object.entries({ echo: echoAdapter({ delayMs: 0 }), ...accounts })))
  onTestFinished(async () => {
    await engine.close()
    rmSync(dataDir, { recursive: true })
  })
  const connect = async () => {
    const client = await EngineClient.connect(engine)
    onTestFinished(() => client.close())
    return client
  }
  const client = await connect()
  const chat = await client.request('chat.create', { id: randomUUID(), title: 'Test' })
  const turn = (text: string, accountId = 'echo') => ({
    id: randomUUID(),
    chatId: chat.id,
    accountId,
    model: 'any',
    text,
  })
  const collect = async (from = client, afterSeq = 0) => {
    const events: ChatEvent[] = []
    await from.watch(chat.id, afterSeq, (event) => events.push(event))
    return events
  }
  return { engine, dataDir, client, connect, chat, turn, collect }
}

const isEnd = (e: ChatEvent) => ['turn.finished', 'turn.failed', 'turn.stopped'].includes(e.event.type)
const ended = (events: ChatEvent[], turns = 1) =>
  vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(turns), { timeout: 10_000 })
const countUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

test('a client starts a turn and gets its events in order', async () => {
  const { client, turn, collect } = await setup()
  const events = await collect()
  const started = await client.request('turn.start', turn('one two three'))
  expect(started.status).toBe('running')
  await ended(events)
  expect(events.map((e) => e.event)).toEqual([
    { type: 'turn.started', accountId: 'echo', model: 'any', text: 'one two three' },
    { type: 'text.delta', text: 'one ' },
    { type: 'text.delta', text: 'two ' },
    { type: 'text.delta', text: 'three' },
    { type: 'turn.finished' },
  ])
  expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5])
})

test('a client that connects again gets exactly what it missed', async () => {
  const { client, connect, turn, collect } = await setup()
  const before = await collect()
  await client.request('turn.start', turn('first'))
  await ended(before)
  client.close()
  await client.closed

  const second = await connect()
  await second.request('turn.start', turn('while away'))
  const after = await collect(second, before.length)
  await ended(after)
  expect([...before, ...after].map((e) => e.seq)).toEqual(countUpTo(before.length + after.length))
})

test('events that are added while the history is being sent arrive once and in order', async () => {
  const total = 3_000
  const text = 'x'.repeat(4_096) // large enough to fill the network buffers, so that the engine has to wait
  const { client, connect, turn, collect } = await setup({
    fast: scripted(async function* () {
      for (let n = 0; n < total; n++) {
        await immediate()
        yield { type: 'text.delta', text }
      }
      yield { type: 'turn.finished' }
    }),
  })
  const first = await collect()
  await client.request('turn.start', turn('go', 'fast'))
  await vi.waitFor(() => expect(first.length).toBeGreaterThan(1_500), { timeout: 10_000, interval: 1 })

  const late = await collect(await connect())
  expect(late.filter(isEnd)).toHaveLength(0) // still running, so events were added during the history
  await ended(late)
  expect(late.map((e) => e.seq)).toEqual(countUpTo(total + 2))
})

test('repeating a request does not do the work twice', async () => {
  const { client, turn, collect } = await setup()
  const events = await collect()
  const params = turn('once')
  await client.request('turn.start', params)
  await ended(events)
  expect((await client.request('turn.start', params)).status).toBe('finished')
  await sleep(50)
  expect(events.filter((e) => e.event.type === 'turn.started')).toHaveLength(1)
})

test('a chat runs one turn at a time, other chats are not blocked', async () => {
  const { client, turn } = await setup({ slow: echoAdapter({ delayMs: 60_000 }) })
  const running = turn('a', 'slow')
  await client.request('turn.start', running)
  await expect(client.request('turn.start', turn('b'))).rejects.toMatchObject({ code: 'busy' })
  const other = await client.request('chat.create', { id: randomUUID(), title: 'Other' })
  expect((await client.request('turn.start', { ...turn('c'), chatId: other.id })).status).toBe('running')
  await client.request('turn.stop', { id: running.id })
  expect((await client.request('turn.start', turn('d'))).status).toBe('running')
})

test('a stopped turn ends as stopped by the user', async () => {
  const { client, turn, collect } = await setup({ slow: echoAdapter({ delayMs: 60_000 }) })
  const events = await collect()
  const params = turn('never said', 'slow')
  await client.request('turn.start', params)
  expect((await client.request('turn.stop', { id: params.id })).status).toBe('stopped')
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
})

test.each([
  ['throws', () => Promise.reject(new Error('boom')), 'boom'],
  ['ends without a result', () => Promise.resolve(), 'The agent ended without a result'],
])('an agent that %s fails the turn and keeps the engine running', async (_name, ending, message) => {
  const { client, turn, collect } = await setup({
    broken: scripted(async function* () {
      yield { type: 'text.delta', text: 'half' }
      await ending()
    }),
  })
  const events = await collect()
  await client.request('turn.start', turn('x', 'broken'))
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.failed', reason: 'crashed', message })
  expect((await client.request('turn.start', turn('still works'))).status).toBe('running')
})

test('requests with bad input are refused', async () => {
  const { client, chat, turn } = await setup()
  await expect(client.request('turn.start', turn('x', 'nobody'))).rejects.toMatchObject({ code: 'not_found' })
  await expect(client.request('chat.watch', { chatId: randomUUID(), afterSeq: 0 })).rejects.toMatchObject({
    code: 'not_found',
  })
  await expect(client.request('chat.watch', { chatId: chat.id, afterSeq: -1 })).rejects.toMatchObject({
    code: 'invalid',
  })
  await expect(client.request('toString' as never, {} as never)).rejects.toMatchObject({ code: 'invalid' })
})

test('only clients with the token and the same protocol get in', async () => {
  const { engine, dataDir } = await setup()
  await expect(EngineClient.connect({ url: engine.url, token: 'guess' })).rejects.toMatchObject({
    code: 'unauthorized',
  })
  expect(await firstAnswer(engine.url, { id: 1, method: 'chat.list', params: {} })).toMatchObject({
    code: 'unauthorized',
  })
  expect(
    await firstAnswer(engine.url, {
      id: 1,
      method: 'hello',
      params: { token: engine.token, protocol: PROTOCOL_VERSION + 1 },
    }),
  ).toMatchObject({ code: 'protocol_mismatch' })
  expect(statSync(join(dataDir, 'engine.json')).mode & 0o777).toBe(0o600)
  expect(statSync(dataDir).mode & 0o777).toBe(0o700)
})

/** Sends one raw message and resolves with the answer once the engine has closed the connection. */
async function firstAnswer(url: string, message: unknown): Promise<unknown> {
  const socket = new WebSocket(url)
  const answers: unknown[] = []
  socket.addEventListener('open', () => socket.send(JSON.stringify(message)))
  socket.addEventListener('message', (m) => answers.push(JSON.parse(String(m.data))))
  await new Promise((resolve) => socket.addEventListener('close', resolve))
  expect(answers).toHaveLength(1)
  return answers[0]
}
