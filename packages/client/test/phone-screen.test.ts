import type { PhoneMessage, PhoneNews } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  canChoose,
  EMPTY_SCREEN,
  nextScreen,
  type PhoneDraft,
  type PhoneItem,
  type PhoneScreen,
  phoneAnswer,
  phoneChoice,
  stillComes,
} from '../src/index.ts'

// What a phone shows of what the computer tells it (`phone-screen.ts`).

const CHAT = '6f1c2a52-6c6e-4c55-9c4b-0f5c3f2f7a11'
const event = (seq: number, turnId: string, news: PhoneNews): PhoneMessage => ({
  type: 'event',
  event: { seq, turnId, at: seq * 1_000, event: news },
})
const said = (id: string, text = 'Hi', phone: string | null = null): PhoneNews => ({
  ...{ type: 'said', id, text, files: 0, phone },
})
const after = (messages: PhoneMessage[], from: PhoneScreen = EMPTY_SCREEN) => messages.reduce(nextScreen, from)
const begun: PhoneMessage = { type: 'chat', chatId: CHAT, after: 0 }
/** The items without where and when they came. */
const plain = (items: PhoneItem[]) => items.map(({ id: _, turnId: __, at: ___, ...item }) => item)

test('a turn of the bot becomes what the user wrote, what it did, and one answer between its steps', () => {
  const screen = after([
    begun,
    event(1, 'a', said('a', 'How is it going?', 'Pixel')),
    event(3, 'a', { type: 'step', id: 'one', tool: 'read_task' }),
    event(4, 'a', { type: 'step', id: 'two', tool: 'new_task' }),
    event(5, 'a', { type: 'stepped', id: 'one', ok: true }),
    event(6, 'a', { type: 'text', text: 'All is ' }),
    event(9, 'a', { type: 'text', text: 'well.' }),
    event(10, 'a', { type: 'step', id: 'three', tool: 'other' }),
    event(11, 'a', { type: 'text', text: 'Now too.' }),
    event(12, 'a', { type: 'ended', how: 'finished', why: null }),
    event(13, 'b', { type: 'woke', line: 'Vecdo woke this chat: 1 finished' }),
    event(14, 'b', { type: 'text', text: 'Done.' }),
    event(15, 'b', { type: 'note', line: 'The project “shop” is yours again.' }),
  ])
  expect(plain(screen.items)).toEqual([
    { kind: 'said', text: 'How is it going?', files: 0, phone: 'Pixel', state: 'read' },
    {
      kind: 'steps',
      steps: [
        { id: 'one', tool: 'read_task', how: 'well' },
        // It never said how this one ended, but the turn is over and ended well.
        { id: 'two', tool: 'new_task', how: 'well' },
      ],
    },
    { kind: 'answer', text: 'All is well.' },
    { kind: 'steps', steps: [{ id: 'three', tool: 'other', how: 'well' }] },
    { kind: 'answer', text: 'Now too.' },
    { kind: 'woke', line: 'Vecdo woke this chat: 1 finished' },
    { kind: 'answer', text: 'Done.' },
    { kind: 'note', line: 'The project “shop” is yours again.' },
  ])
  expect(screen.seq).toBe(15)
  // Each can be told apart on the screen for good.
  expect(new Set(screen.items.map(({ id }) => id)).size).toBe(screen.items.length)
})

test('what the user writes while the bot works waits until it is taken in, and a turn that broke off says so', () => {
  const working = after([
    begun,
    event(1, 'a', said('a')),
    event(2, 'a', { type: 'step', id: 'one', tool: 'other' }),
    event(3, 'a', said('b', 'And this')),
  ])
  const failed = after([event(4, 'a', { type: 'stepped', id: 'one', ok: false })], working)
  expect(plain(failed.items)[1]).toEqual({ kind: 'steps', steps: [{ id: 'one', tool: 'other', how: 'failed' }] })
  expect(plain(working.items).at(-1)).toMatchObject({ kind: 'said', text: 'And this', state: 'waiting' })
  const over = after(
    [
      event(4, 'a', { type: 'read', id: 'b' }),
      event(5, 'a', { type: 'ended', how: 'failed', why: 'limit' }),
      event(6, 'a', { type: 'elsewhere', what: 'lead' }),
    ],
    working,
  )
  expect(plain(over.items)).toEqual([
    { kind: 'said', text: 'Hi', files: 0, phone: null, state: 'read' },
    { kind: 'steps', steps: [{ id: 'one', tool: 'other', how: 'cut' }] },
    { kind: 'said', text: 'And this', files: 0, phone: null, state: 'read' },
    { kind: 'ended', how: 'failed', why: 'limit' },
    { kind: 'elsewhere', what: 'lead' },
  ])
  // One that ended before says that too, instead of promising a next step that never comes.
  const stopped = after([event(4, 'a', { type: 'ended', how: 'stopped', why: null })], working)
  expect(plain(stopped.items).at(-2)).toMatchObject({ kind: 'said', text: 'And this', state: 'unread' })
})

test('nothing is shown twice, and a chat that begins anew begins with nothing', () => {
  const first = event(1, 'a', said('a'))
  const one = after([begun, first, event(2, 'a', { type: 'text', text: 'Yes.' })])
  expect(after([first, event(2, 'a', { type: 'text', text: 'Yes.' })], one)).toBe(one)
  // It goes on after what is here.
  expect(after([{ type: 'chat', chatId: CHAT, after: 2 }], one)).toBe(one)
  const anew = after([{ type: 'chat', chatId: CHAT, after: 40 }], one)
  expect([anew.items, anew.seq]).toEqual([[], 40])
  expect(after([{ type: 'chat', chatId: null, after: 0 }], one).chatId).toBeNull()
})

test('a view changes only the parts that it has, and a phone that was removed keeps nothing', () => {
  const bot = { on: true, working: false, stopped: null, stuck: false, readSeq: 0 }
  const task = { id: CHAT, name: 'API', project: 'shop', status: 'running', led: true, at: 1 }
  const screen = after([begun, { type: 'view', bot, tasks: [task], more: { cards: 0, tasks: 3 } }])
  expect(screen).toMatchObject({ bot, tasks: [task], cards: [], more: { cards: 0, tasks: 3 }, chatId: CHAT })
  const now = after([{ type: 'view', bot: { ...bot, working: true } }], screen)
  expect(now).toMatchObject({ bot: { working: true }, tasks: [task] })
  expect(after([{ type: 'removed' }], now)).toEqual(EMPTY_SCREEN)
})

const block = (status: object) => `\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``

test('the block at the end of an answer is not shown as it is: its questions become choices', () => {
  const decide = {
    title: 'သင့်ဆုံးဖြတ်ချက်',
    items: [{ text: 'Which first?', options: ['The API', 'The screens'], recommended: 'The API' }, 'Say when.'],
  }
  const { text, asks } = phoneAnswer(`Both are ready.\n\n${block({ decide })}\n`, true)
  expect(text).toBe('Both are ready.')
  expect(asks).toEqual([
    { text: 'Which first?', options: ['The API', 'The screens'], recommended: 'The API' },
    { text: 'Say when.', options: [], recommended: null },
  ])
  expect(phoneChoice(asks[0] as (typeof asks)[0], 'The API')).toBe('Which first? — The API')

  // What else stands in it is not lost.
  const more = phoneAnswer(`Done.\n${block({ done: { title: 'Done', items: ['Tests', 'Docs'] }, decide })}\nBye.`, true)
  expect(more.text).toBe('Done.\n\n**Done**\n- Tests\n- Docs\n\nBye.')
  expect(more.asks).toHaveLength(2)
})

test('while an answer still comes, nothing of the block shows, and an end that is no block is shown', () => {
  const whole = `Ready.\n${block({ decide: { items: ['Go?'] } })}`
  for (let end = 'Ready.\n'.length; end < whole.length; end++) {
    const { text, asks } = phoneAnswer(whole.slice(0, end), false)
    expect([text.trim(), asks]).toEqual(['Ready.', []])
  }
  expect(phoneAnswer(whole, false).asks).toHaveLength(1)
  expect(phoneAnswer('Look at ``', false).text).toBe('Look at ``')
  expect(phoneAnswer('Look:\n``', true).text).toBe('Look:\n``')
  // One that broke off in the middle, and one that cannot be read, say what stands before.
  expect(phoneAnswer('Ready.\n```vecdo-status\n{"decide"', true)).toEqual({ text: 'Ready.', asks: [] })
  expect(phoneAnswer('Ready.\n```vecdo-status\nno json\n```', true)).toEqual({ text: 'Ready.', asks: [] })
})

test('the user chooses only in an answer that is whole, and only until they write something', () => {
  const bot = { on: true, working: true, stopped: null, stuck: false, readSeq: 0 }
  const answering = after([
    begun,
    { type: 'view', bot },
    event(1, 'a', said('a')),
    event(2, 'a', { type: 'text', text: 'Shall I?' }),
  ])
  const id = answering.items.at(-1)?.id ?? ''
  const outbox: PhoneDraft[] = []
  expect([stillComes(answering, id), canChoose({ screen: answering, outbox }, id)]).toEqual([true, false])
  const over = after([{ type: 'view', bot: { ...bot, working: false } }], answering)
  expect([stillComes(over, id), canChoose({ screen: over, outbox }, id)]).toEqual([false, true])
  // What Vecdo woke the bot for later takes the choice away from nobody.
  const later = after(
    [event(3, 'b', { type: 'woke', line: 'Vecdo woke this chat' }), event(4, 'b', { type: 'text', text: 'Done.' })],
    over,
  )
  expect(canChoose({ screen: later, outbox }, id)).toBe(true)
  // What the user wrote does, also before the computer has it.
  const draft: PhoneDraft = { id: CHAT, text: 'Wait', at: 1, problem: null }
  expect(canChoose({ screen: later, outbox: [draft] }, id)).toBe(false)
  expect(canChoose({ screen: after([event(5, 'c', said('c', 'Wait'))], later), outbox }, id)).toBe(false)
  expect(canChoose({ screen: later, outbox }, 'none')).toBe(false)
})
