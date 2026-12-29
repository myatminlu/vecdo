import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type ChatEvent, type ChatPart, PART_EVENTS, withTextsJoined } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, newChat, temporaryFolder } from './helpers.ts'
import { counted, longChat, writeChat } from './long-chat.ts'

const adapters = () => {
  const echo = echoAdapter({ delayMs: 0 })
  return { echo, claude: echo, codex: echo, antigravity: echo }
}

/** An engine whose chats have so many turns already, by their place. */
async function setup(...turns: number[]) {
  const dataDir = join(temporaryFolder(), 'data')
  const first = await startEngine(dataDir, adapters())
  const setting = await connect(first)
  const accountId = await addAccount(setting, 'echo')
  const { workspace, chat } = await newChat(setting)
  const chatIds = [chat.id]
  while (chatIds.length < turns.length) {
    const next = { id: randomUUID(), workspaceId: workspace.id, title: 'Another' }
    chatIds.push((await setting.request('chat.create', next)).id)
  }
  await first.close()
  const chats = chatIds.map((id, n) => ({ id, events: longChat(id, turns[n] ?? 1, n + 1) }))
  for (const { id, events } of chats) writeChat(dataDir, id, accountId, events)
  const engine = await startEngine(dataDir, adapters())
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const say = (chatId: string, text: string, from = client) =>
    from.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'any', text })
  return { engine, client, chats, say }
}

const isMessage = ({ event }: ChatEvent) => ['turn.started', 'message.added', 'text.delta'].includes(event.type)
const wordsOf = (events: readonly ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'text.delta' ? [event.text] : [])).join('')
/** The events that no joining changes. */
const others = (events: readonly ChatEvent[]) => events.filter(({ event }) => event.type !== 'text.delta')

test('a long chat opens with its last part, and the parts before it have all the rest, once and in order', async () => {
  const { client, chats } = await setup(120)
  const { id, events } = chats[0] as (typeof chats)[number]
  const live: ChatEvent[] = []
  const newest = (await client.watch(id, 0, (event) => live.push(event), { messages: 50 })) as ChatPart
  // Only the answer has it: nothing is sent beside it.
  expect(live).toEqual([])
  expect(newest.start).toBeGreaterThan(0)
  expect(newest.events.at(-1)?.seq).toBe(events.length)
  expect(newest.events.length).toBeLessThan(events.length / 4)

  const parts = [newest]
  while ((parts[0]?.start ?? 0) > 0) {
    const until = parts[0]?.start ?? 0
    parts.unshift(await client.request('chat.earlier', { chatId: id, until, wanted: { messages: 50 } }))
  }
  expect(parts.length).toBeGreaterThan(3)
  for (const part of parts) {
    // It begins with a message, and never in the words of one: the event before them ended them.
    expect(part.events[0]?.seq).toBe(part.start + 1)
    expect(part.events[0] && isMessage(part.events[0])).toBe(true)
    // What its first turn had before it comes from that turn alone, and has nothing of the bulk.
    for (const event of part.before) {
      expect(event.turnId).toBe(part.events[0]?.turnId)
      expect(event.seq).toBeLessThanOrEqual(part.start)
      expect(['text.delta', 'tool.started', 'tool.finished', 'thinking']).not.toContain(event.event.type)
    }
    if (part.events[0]?.event.type !== 'turn.started') expect(part.before[0]?.event.type).toBe('turn.started')
  }
  const all = parts.flatMap((part) => part.events)
  expect(all).toEqual(withTextsJoined(events))
  expect(others(all)).toEqual(others(events))
  expect(wordsOf(all)).toBe(wordsOf(events))
})

test('opening a chat costs the same however long it is', async () => {
  const { client, chats } = await setup(60, 1_500)
  const [short, long] = chats
  if (!short || !long) throw new Error('Two chats were made')
  expect(long.events.length).toBeGreaterThan(20 * short.events.length)
  const open = (chatId: string) => counted(() => client.watch(chatId, 0, () => {}, { messages: 50 }))
  const [one, other] = [await open(short.id), await open(long.id)]
  // By what the database gives and what is sent, never by time: a page more or less is where the parts begin.
  expect(Math.abs(other.work.statements - one.work.statements)).toBeLessThanOrEqual(2)
  expect(other.work.rows).toBeLessThan(3_000)
  expect(other.result?.events.length).toBeLessThan(1_500)
  // Nor does reading what is before it depend on how much there is.
  const before = await counted(() =>
    client.request('chat.earlier', { chatId: long.id, until: other.result?.start ?? 0, wanted: { messages: 50 } }),
  )
  expect(before.work.rows).toBeLessThan(3_000)
})

test('a client that was away goes on without a gap, or gets the last part when it missed more than that', async () => {
  const { client, chats, say } = await setup(80)
  const { id, events } = chats[0] as (typeof chats)[number]
  const near = events.length - 5
  const little = await client.watch(id, near, () => {}, { messages: 50 })
  expect(little).toMatchObject({ start: near, before: [] })
  expect(little?.events).toEqual(withTextsJoined(events.slice(near)))
  // Nothing new is an empty part.
  expect(await client.watch(id, events.length, () => {}, { messages: 50 })).toMatchObject({
    ...{ start: events.length, events: [], before: [] },
  })
  const much = await client.watch(id, 10, () => {}, { messages: 50 })
  expect(much?.start).toBeGreaterThan(10)

  // What happens from now on comes as before, after the part and without a gap to it.
  const live: ChatEvent[] = []
  const part = await client.watch(id, 0, (event) => live.push(event), { messages: 50 })
  await say(id, 'one two')
  await ended(live)
  expect(live.map(({ seq }) => seq)).toEqual(live.map((_, n) => (part?.events.at(-1)?.seq ?? 0) + 1 + n))
  // A client from before the parts still gets every event, as it was stored.
  const old = await collect(client, id)
  expect(old).toHaveLength(events.length + live.length)
  expect(old.slice(0, events.length)).toEqual(events)
})

test('a part that comes while the agent writes and older ones that are read meanwhile lose and double nothing', async () => {
  const { client, chats, say } = await setup(60)
  const { id, events } = chats[0] as (typeof chats)[number]
  const words = Array.from({ length: 300 }, (_, n) => `w${n}`).join(' ')
  await say(id, words)
  const live: ChatEvent[] = []
  const part = await client.watch(id, 0, (event) => live.push(event), { messages: 20 })
  const older: ChatPart[] = []
  for (let until = part?.start ?? 0; until > 0; until = older[0]?.start ?? 0)
    older.unshift(await client.request('chat.earlier', { chatId: id, until, wanted: { messages: 20 } }))
  const after = part?.events.at(-1)?.seq ?? 0
  const isOver = () => [...(part?.events ?? []), ...live].filter(({ event }) => event.type === 'turn.finished')
  await expect.poll(() => isOver().some(({ seq }) => seq > events.length), { timeout: 20_000 }).toBe(true)
  const fresh = live.filter(({ seq }) => seq > after)
  expect(fresh.map(({ seq }) => seq)).toEqual(fresh.map((_, n) => after + 1 + n))
  const all = [...older.flatMap((one) => one.events), ...(part?.events ?? []), ...fresh]
  const stored = await collect(client, id)
  expect(others(all)).toEqual(others(stored))
  expect(wordsOf(all)).toBe(wordsOf(stored))
  expect(wordsOf(all).endsWith(words)).toBe(true)
})

test('a part reaches back to a time or to an event, and ends at the next message when it has too much', async () => {
  const { client, chats } = await setup(200)
  const { id, events } = chats[0] as (typeof chats)[number]
  const old = events[Math.floor(events.length / 2)] as ChatEvent
  const earlier = (wanted: { messages: number; since?: number; seq?: number }) =>
    client.request('chat.earlier', { chatId: id, until: events.length, wanted })
  const toEvent = await earlier({ messages: 1, seq: old.seq })
  expect(toEvent.start).toBeLessThan(old.seq)
  expect(toEvent.start).toBeGreaterThan(old.seq - 500)
  const since = await earlier({ messages: 1, since: old.at })
  expect(since.events[0]?.at).toBeLessThanOrEqual(old.at)
  expect(since.start).toBeGreaterThan(old.seq - 500)
  // One message is the least that a part has, and it is whole.
  const one = await earlier({ messages: 1 })
  expect(one.events.filter(isMessage).length).toBeGreaterThan(0)
  expect(one.events.length).toBeLessThan(20)
  const most = await earlier({ messages: 500 })
  expect(most.events.length).toBeLessThan(PART_EVENTS + 500)
  // A chat that is not there says so, as for every other request.
  const nowhere = { chatId: randomUUID(), until: 5, wanted: { messages: 1 } }
  await expect(client.request('chat.earlier', nowhere)).rejects.toThrow()
})
