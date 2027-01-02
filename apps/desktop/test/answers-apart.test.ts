// @vitest-environment jsdom
import { CONTINUE, type Quote, type TurnEvent } from '@vecdo/protocol'
import { act } from 'react'
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { lineOf } from '../src/renderer/task/new-part.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { rangeOf } from '../src/renderer/task/words-in.ts'
import { drawn, isBox, laysOut } from './chat-layout.ts'
import { account, botTask, engineOf, fillPage, openWindow, reads, settle } from './chat-window.ts'

// Vecdo Bot answers each of several messages by itself, as the owner chose on 2027-01-02 from the page "Bot chat": above
// each answer stands the message that it is for, and under it Reply and Copy of that answer alone. What the engine makes of
// what the bot writes is in answers-apart.test.ts of the engine.

laysOut()
beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
beforeEach(() => void vi.spyOn(document, 'hasFocus').mockReturnValue(true))

const BOT = botTask().chat.id
const begins = (text: string): TurnEvent => ({
  type: 'turn.started',
  accountId: account.id,
  model: 'opus',
  effort: null,
  text,
})
const wrote = (id: string, text: string): TurnEvent => ({ type: 'message.added', id, text })
const read = (id: string): TurnEvent => ({ type: 'message.read', id })
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
const quoteOf = (seq: number, text: string, part = false): Quote => ({
  ...{ chatId: BOT, seq, who: 'user', at: Date.now() - 60_000, text },
  ...(part ? { part } : {}),
})
const forThese = (...to: Quote[]): TurnEvent => ({ type: 'answer.begins', to })
const STEP: TurnEvent[] = [
  { type: 'tool.started', id: 'look', kind: 'other', title: 'look_at_computer' },
  { type: 'tool.finished', id: 'look', ok: true },
]
const ASKED = [
  ...[begins('Is #12 green?'), says('I look.'), wrote('m2', 'What does the map cost? And which colours are there?')],
  ...[wrote('m3', 'Stop the old one.'), read('m2'), read('m3'), ...STEP],
]
const COLOURS = 'And which colours are there?'
const ANSWERS = [
  ...[forThese(quoteOf(1, 'Is #12 green?')), says('Yes, since noon.')],
  ...[forThese(quoteOf(3, COLOURS, true)), says('Three of them.')],
  ...[forThese(quoteOf(4, 'Stop the old one.')), says('It is stopped.')],
]

/** The window on the chat of Vecdo Bot, in which this happened. */
async function open(...events: TurnEvent[]) {
  const last = events.at(-1)?.type
  const status = last === 'turn.stopped' ? 'stopped' : last === 'turn.finished' ? 'finished' : 'running'
  const bot = botTask()
  const at = Date.now() - 60_000
  const lastTurn = { ...bot.chat.lastTurn, id: 'turn-1', status, endedAt: status === 'running' ? null : at }
  const engine = engineOf({
    tasks: [{ ...bot, chat: { ...bot.chat, status, lastTurn } as typeof bot.chat }],
    events: { [BOT]: events.map((event, n) => ({ chatId: BOT, turnId: 'turn-1', seq: n + 1, at: at + n, event })) },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('Vecdo Bot')
  await settle()
  for (const one of window.holder.querySelectorAll<HTMLElement>('*')) if (isBox(one)) drawn(one)
  const all = (selector: string, within: ParentNode = window.holder) => [
    ...within.querySelectorAll<HTMLElement>(selector),
  ]
  const message = (key: number) => all(`[data-message="${key}"]`)[0] as HTMLElement
  const named = (name: string, within: ParentNode = window.holder) =>
    all('button', within).filter((one) => (one.ariaLabel ?? one.textContent ?? '').trim() === name)
  return {
    ...{ ...window, engine, all, message, named },
    /** What stands above the words of each message: whom it quotes. */
    quotes: (key: number) =>
      all('button[title="Show where it was said"]', message(key)).map(({ textContent }) => textContent),
    presses: async (button: HTMLElement | undefined) => {
      if (!button) throw new Error('There is nothing to press')
      reads()
      await act(async () => button.click())
      await settle()
    },
  }
}
/** Where each answer stands in ASKED and ANSWERS. */
const [FIRST, SECOND, THIRD] = [2, 4, 6].map((n) => ASKED.length + n) as [number, number, number]

test('each answer stands under the message that it is for, and a press on that shows it', async () => {
  const { quotes, message, all, presses } = await open(...ASKED, ...ANSWERS, { type: 'turn.finished' })
  expect([quotes(FIRST), quotes(SECOND), quotes(THIRD)]).toEqual([
    [expect.stringMatching(/^You · .+Is #12 green\?$/)],
    [expect.stringMatching(/^You · .+And which colours are there\?$/)],
    [expect.stringMatching(/^You · .+Stop the old one\.$/)],
  ])
  // What it said before it looked is no answer, and no message of the user stands twice.
  expect(quotes(2)).toEqual([])
  expect(all('[data-message] [data-message]')).toEqual([])
  const shown = vi.spyOn(message(4), 'scrollIntoView')
  await presses(all('button[title="Show where it was said"]', message(THIRD))[0])
  expect(shown).toHaveBeenCalled()
  expect(message(4).className).toContain('flash')
})

test('one answer to all that was written has nothing above it, and looks as before', async () => {
  const to = [quoteOf(1, 'Is #12 green?'), quoteOf(3, 'x'), quoteOf(4, 'Stop the old one.')]
  const { quotes, message, named } = await open(
    ...[...ASKED, { type: 'answer.begins', to, alone: true } as const, says('Yes, and it is stopped.')],
    { type: 'turn.finished' },
  )
  expect([quotes(FIRST), named('Reply', message(FIRST))]).toEqual([[], []])
})

test('where a turn was stopped, the messages that it has not answered say so, and Continue goes on with them', async () => {
  const { all, message, holder, presses, named, engine } = await open(...ASKED, ...ANSWERS.slice(0, 2), ...STEP, {
    type: 'turn.stopped',
    by: 'user',
  })
  const waits = (key: number) => all('[aria-label="Not answered yet"]', message(key)).length
  expect([waits(1), waits(3), waits(4)]).toEqual([0, 1, 1])
  expect(holder.textContent).toContain('2 messages not answered yet')
  await presses(named('Continue')[0])
  expect(engine.turns().at(-1)).toMatchObject({ chatId: BOT, text: CONTINUE })
  // While it works on them again nothing says that they wait.
  act(() => {
    const { lastTurn } = botTask().chat
    engine.chat(BOT, {
      status: 'running',
      lastTurn: { ...lastTurn, id: 'turn-2', status: 'running' } as typeof lastTurn,
    })
  })
  await settle()
  expect(all('[aria-label="Not answered yet"]')).toEqual([])
})

test('a turn that the user stopped in the middle of its only answer looks as before', async () => {
  const { all, holder, named } = await open(begins('Is it green?'), says('I lo'), { type: 'turn.stopped', by: 'user' })
  expect([all('[aria-label="Not answered yet"]'), named('Continue')]).toEqual([[], []])
  expect(holder.textContent).not.toContain('not answered yet')
})

// What is on its way in a chat is kept while the app runs, so this is the last one with a window.
test('Reply and Copy under an answer are of that answer alone, and the turn ends once', async () => {
  const written: string[] = []
  const clipboard = { writeText: async (text: string) => void written.push(text) }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
  const { message, named, presses, types, press, engine, holder } = await open(...ASKED, ...ANSWERS, {
    type: 'turn.finished',
  })
  expect([2, FIRST, SECOND, THIRD].map((key) => named('Reply', message(key)).length)).toEqual([0, 1, 1, 0])
  expect(holder.textContent?.match(/Done · /g)).toHaveLength(1)
  await presses(named('Reply', message(FIRST))[0])
  types('Since when exactly?')
  await press('Send')
  await settle()
  expect(engine.turns().at(-1)).toMatchObject({ text: 'Since when exactly?', replyTo: { seq: FIRST } })
  // On the line that ends the turn it is the last one.
  await presses(named('Reply').at(-1))
  types('Thanks')
  await press('Send')
  await settle()
  expect(engine.turns().at(-1)).toMatchObject({ text: 'Thanks', replyTo: { seq: THIRD } })
  const copy = named('Copy', message(SECOND))[0] as HTMLElement
  act(() => void copy.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })))
  await settle()
  expect(written).toEqual(['Three of them.'])
})

test('each of several answers counts as one for what is new', () => {
  const events = [...ASKED, ...ANSWERS, { type: 'turn.finished' } as const].map((event, n) => {
    return { chatId: BOT, turnId: 'turn-1', seq: n + 1, at: n, event }
  })
  const shown = { blocks: transcript(events), events, start: 0, running: false }
  const part = { from: { seq: ASKED.length, at: 0 }, to: null, whole: true }
  expect(lineOf(shown, { part, unread: false })).toEqual({ key: String(FIRST), count: 3 })
})

test('words of a message are found also where a line or a link is between them', () => {
  const holder = document.createElement('div')
  holder.innerHTML = 'What does <a href="#">the map</a>\ncost? <b>And which</b> colours?'
  expect(rangeOf(holder, 'the map cost?')?.toString()).toBe('the map\ncost?')
  expect(rangeOf(holder, 'And  which\ncolours')?.toString()).toBe('And which colours')
  expect([rangeOf(holder, 'the price'), rangeOf(holder, ' ')]).toEqual([null, null])
})
