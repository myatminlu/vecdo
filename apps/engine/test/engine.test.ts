import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { setImmediate as immediate, setTimeout as sleep } from 'node:timers/promises'
import { EngineClient } from '@vecdo/client'
import { type AgentEvent, PROTOCOL_VERSION, RETRIES, RequestError } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  addAccount,
  collect as collectFrom,
  connect as connectTo,
  ended,
  isEnd,
  newChat,
  temporaryFolder,
} from './helpers.ts'

/** An agent that reports what the generator yields and ignores requests to stop. */
const scripted = (events: () => AsyncGenerator<AgentEvent>): AgentAdapter => ({
  ...echoAdapter(),
  run: () => ({ events: events(), stop: () => {} }),
})

/** The `claude` account of these tests runs `other`, so that two kinds of agents can be compared. */
async function setup(other: AgentAdapter = echoAdapter()) {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: other, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const client = await connectTo(engine)
  const accounts = { echo: await addAccount(client, 'echo'), other: await addAccount(client, 'claude') }
  const { chat } = await newChat(client)
  const turn = (text: string, account: keyof typeof accounts = 'echo') => ({
    id: randomUUID(),
    chatId: chat.id,
    accountId: accounts[account],
    model: 'any',
    text,
  })
  const connect = () => connectTo(engine)
  const collect = (from = client, afterSeq = 0) => collectFrom(from, chat.id, afterSeq)
  return { engine, dataDir, client, connect, accounts, chat, turn, collect }
}

const countUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

test('a client starts a turn and gets its events in order', async () => {
  const { client, accounts, turn, collect } = await setup()
  const events = await collect()
  const started = await client.request('turn.start', turn('one two three'))
  expect(started.status).toBe('running')
  await ended(events)
  expect(events.map((e) => e.event)).toEqual([
    { type: 'turn.started', accountId: accounts.echo, model: 'any', effort: null, text: 'one two three' },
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
  expect(client.isClosed).toBe(false)
  client.close()
  await client.closed
  expect(client.isClosed).toBe(true)

  const second = await connect()
  await second.request('turn.start', turn('while away'))
  const after = await collect(second, before.length)
  await ended(after)
  expect([...before, ...after].map((e) => e.seq)).toEqual(countUpTo(before.length + after.length))
})

test('a client that unwatches a chat gets no more of it, and exactly what it missed when it watches again', async () => {
  const { client, connect, chat, turn, collect } = await setup()
  const shown = await collect()
  await client.request('turn.start', turn('first'))
  await ended(shown)
  const before = shown.length

  await client.unwatch(chat.id)
  await client.unwatch(chat.id) // twice changes nothing
  // Another client still follows the chat, and the events are stored as ever.
  const other = await collect(await connect())
  await client.request('turn.start', turn('while it is not shown'))
  await ended(other, 2)
  await sleep(50)
  expect(shown).toHaveLength(before)

  const again = await collect(client, before)
  await client.request('turn.start', turn('shown again'))
  await ended(again, 2)
  expect([...shown, ...again].map((e) => e.seq)).toEqual(countUpTo(before + again.length))
  expect([...shown, ...again]).toEqual(other)
  // A chat that is gone or never was can be unwatched: there is nothing to send of it.
  await client.unwatch(randomUUID())
})

test('an engine from before chat.unwatch is asked once, and its events are only not listened to', async () => {
  const { client, connect, chat, turn, collect } = await setup()
  const request = client.request.bind(client)
  const asked = vi
    .spyOn(client, 'request')
    .mockImplementation(((method: string, params: object) =>
      method === 'chat.unwatch'
        ? Promise.reject(new RequestError('invalid', 'Unknown method chat.unwatch'))
        : request(method as 'chat.watch', params as never)) as typeof client.request)
  const shown = await collect()
  await client.request('turn.start', turn('first'))
  await ended(shown)
  const before = shown.length
  await client.unwatch(chat.id)
  await client.unwatch(chat.id)
  expect(asked.mock.calls.filter(([method]) => method === 'chat.unwatch')).toHaveLength(1)
  await client.request('turn.start', turn('second'))
  await vi.waitFor(async () => expect((await client.request('chat.list', {}))[0]?.status).toBe('finished'), {
    timeout: 20_000,
  })
  await sleep(50)
  expect(shown).toHaveLength(before)
  // Watching again works with every engine.
  const again = await collect(client, before)
  expect([...shown, ...again].map((e) => e.seq)).toEqual(countUpTo(before + again.length))
  expect(again.filter(isEnd)).toHaveLength(1)
  // Anything else that goes wrong is said, like a connection that is closed.
  const closed = await connect()
  closed.close()
  await closed.closed
  await expect(closed.unwatch(chat.id)).rejects.toThrow('not open')
})

test('unwatching while the history is still sent stops it, and watching again goes on from there', async () => {
  const total = 3_000
  const text = 'x'.repeat(4_096) // large enough to fill the network buffers, so that the engine has to wait
  const { client, connect, chat, turn, collect } = await setup(
    scripted(async function* () {
      for (let n = 0; n < total; n++) yield { type: 'text.delta', text }
      yield { type: 'turn.finished' }
    }),
  )
  const live = await collect()
  await client.request('turn.start', turn('go', 'other'))
  await ended(live, 1, 60_000)
  await client.unwatch(chat.id)

  // The history is asked for and the chat left at once, like a tab that is opened and closed. Asked without the
  // client, which would not listen any more: what the engine itself still sends is counted.
  const history: typeof live = []
  const sending = client.watch(chat.id, 0, (event) => history.push(event))
  await Promise.all([sending, client.request('chat.unwatch', { chatId: chat.id })])
  await sleep(100)
  const sent = history.length
  expect(sent).toBeLessThan(total + 2)
  expect(history.map((e) => e.seq)).toEqual(countUpTo(sent))
  // The watch that was stopped did not make the chat live again: a new turn sends nothing.
  await client.request('turn.start', turn('while nothing is shown'))
  const other = await collect(await connect())
  await ended(other, 2)
  await sleep(50)
  expect(history).toHaveLength(sent)
  // Watching again after the last event that came brings the rest, once and in order.
  await client.watch(chat.id, sent, (event) => history.push(event))
  expect(history.map((e) => e.seq)).toEqual(countUpTo(other.length))
})

test('events that are added while the history is being sent arrive once and in order', async () => {
  const total = 3_000
  const text = 'x'.repeat(4_096) // large enough to fill the network buffers, so that the engine has to wait
  const { client, connect, turn, collect } = await setup(
    scripted(async function* () {
      for (let n = 0; n < total; n++) {
        await immediate()
        yield { type: 'text.delta', text }
      }
      yield { type: 'turn.finished' }
    }),
  )
  const first = await collect()
  await client.request('turn.start', turn('go', 'other'))
  await vi.waitFor(() => expect(first.length).toBeGreaterThan(1_500), { timeout: 30_000, interval: 1 })

  const late = await collect(await connect())
  expect(late.filter(isEnd)).toHaveLength(0) // still running, so events were added during the history
  await ended(late, 1, 60_000)
  // Without gaps, and all the words in their order. Vecdo may hold the end of a line back while it might still become a
  // password (`ChatMasker` of the protocol), so the words can come in one more piece.
  expect(late.map((e) => e.seq)).toEqual(countUpTo(late.length))
  expect(late.length).toBeGreaterThanOrEqual(total + 2)
  const words = late.flatMap(({ event }) => (event.type === 'text.delta' ? [event.text] : [])).join('')
  expect(words.length).toBe(text.length * total)
  expect(/^x+$/.test(words)).toBe(true)
}, 90_000) // a lot to write for a slow computer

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
  const { client, chat, turn } = await setup(echoAdapter({ delayMs: 60_000 }))
  const running = turn('a', 'other')
  await client.request('turn.start', running)
  // A second message goes to the turn that runs.
  expect((await client.request('turn.start', turn('b'))).id).toBe(running.id)
  const other = await client.request('chat.create', { ...chat, id: randomUUID(), title: 'Other' })
  expect((await client.request('turn.start', { ...turn('c'), chatId: other.id })).status).toBe('running')
  await client.request('turn.stop', { id: running.id })
  expect((await client.request('turn.start', turn('d'))).status).toBe('running')
})

test('a stopped turn ends as stopped by the user', async () => {
  const { client, turn, collect } = await setup(echoAdapter({ delayMs: 60_000 }))
  const events = await collect()
  const params = turn('never said', 'other')
  await client.request('turn.start', params)
  expect((await client.request('turn.stop', { id: params.id })).status).toBe('stopped')
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
})

test.each([
  ['throws', () => Promise.reject(new Error('boom')), 'boom'],
  ['ends without a result', () => Promise.resolve(), 'The agent ended without a result'],
])('an agent that %s fails the turn and keeps the engine running', async (_name, ending, message) => {
  const { client, turn, collect } = await setup(
    scripted(async function* () {
      yield { type: 'text.delta', text: 'half' }
      await ending()
    }),
  )
  const events = await collect()
  const failing = turn('x', 'other')
  await client.request('turn.start', failing)
  await ended(events)
  // A crash may pass, so it was tried again ten times first, and the chat said so each time.
  const tries = events.flatMap(({ event }) => (event.type === 'retry' ? [event.attempt] : []))
  expect(tries).toEqual(countUpTo(RETRIES))
  const failure = { reason: 'crashed', message: expect.stringContaining(message) }
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.failed', ...failure })
  // The chat says why, for a client that does not read its events, like a notification.
  const [listed] = await client.request('chat.list', {})
  expect(listed?.lastTurn).toMatchObject({ id: failing.id, status: 'failed', failure })
  expect((await client.request('turn.start', turn('still works'))).status).toBe('running')
})

test('requests with bad input are refused', async () => {
  const { client, chat, turn } = await setup()
  await expect(client.request('turn.start', { ...turn('x'), accountId: randomUUID() })).rejects.toMatchObject({
    code: 'not_found',
  })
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
  // Windows has no such modes: the folder of the user keeps others out there.
  if (process.platform !== 'win32') {
    expect(statSync(join(dataDir, 'engine.json')).mode & 0o777).toBe(0o600)
    expect(statSync(dataDir).mode & 0o777).toBe(0o700)
  }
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
