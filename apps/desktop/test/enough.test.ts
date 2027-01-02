// @vitest-environment jsdom
import {
  type Chat,
  type ChatEvent,
  CONTINUE,
  type GoOn,
  MARK_DONE,
  type MarkedDone,
  type TurnEvent,
} from '@vecdo/protocol'
import { act } from 'react'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { canEnd, goesOnHow, inRounds, lastEnough } from '../src/renderer/task/enough.ts'
import { activityLine, checkWords, transcript } from '../src/renderer/task/transcript.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { account, engineOf, fillPage, openWindow, settle, stopsClock, taskOf } from './chat-window.ts'
import { stands, stood } from './states.ts'

// What the app shows of work that the user stopped, as the owner asked on 2026-12-31: a small button that ends it for good,
// one quiet line in the chat with what stays as it is, and the one question whether it goes on, when something happens for
// which it would have to. That nothing goes on without them is the engine's (apps/engine/test/enough.test.ts).

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterEach(() => localStorage.clear())
afterAll(() => void vi.restoreAllMocks())

const eventsOf = (...all: TurnEvent[]): ChatEvent[] =>
  all.map((event, n) => ({ chatId: 'shop', turnId: 't1', seq: n + 1, at: 1_000 * (n + 1), event }))
const started = (text = 'Build the shop'): TurnEvent => ({
  ...{ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text },
})
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
const checks = (ok?: boolean): TurnEvent[] => [
  { type: 'check.started', name: 'test', command: 'pnpm test' },
  ...(ok === undefined ? [] : [{ type: 'check.finished', name: 'test', ok, seconds: 1, output: '' } as const]),
]
const review: TurnEvent = { type: 'review.started', accountId: account.id, model: 'opus' }
const ENDED =
  'You ended the work here. Left as it is: The review was cut off. It goes on only when you write here what you want.'
const RESTS = 'You paused the work here. Nothing goes on by itself until you let it, or write here what you want.'
const note = (text: string, on = true, now = false): TurnEvent => ({
  ...{ type: 'notice', text, enough: { left: [], on, ...(now ? { now } : {}) } },
})

const waits: TurnEvent = {
  ...{ type: 'check.waiting', waitsFor: 'turn', running: 2 },
  checks: [{ name: 'test', command: 'pnpm test' }],
}

test('its work goes round when Vecdo has it checked or reviewed, and not while its agent works', () => {
  const goesRound = (...all: TurnEvent[]) => inRounds(transcript(eventsOf(started(), ...all)))
  expect(goesRound()).toBe(false)
  expect(goesRound(says('I look.'), { type: 'tool.started', id: 'a', kind: 'read', title: 'shop.ts' })).toBe(false)
  expect(goesRound(says('It is built.'), ...checks())).toBe(true)
  expect(goesRound(says('It is built.'), waits)).toBe(true)
  expect(goesRound(says('It is built.'), review)).toBe(true)
  // Also while its agent fixes what they found: none of that was asked for by the user.
  expect(goesRound(says('It is built.'), ...checks(false), says('I fix it.'))).toBe(true)
  // What they wrote meanwhile the agent gets after all of that.
  const wrote: TurnEvent = { type: 'message.added', id: 'm', text: 'Good, stop here' } as TurnEvent
  expect(goesRound(says('It is built.'), review, wrote)).toBe(true)
  // The rounds of an earlier turn are over.
  const next = [...eventsOf(started(), ...checks(true), { type: 'turn.finished' }), ...eventsOf(started('And now?'))]
  expect(inRounds(transcript(next.map((event, n) => ({ ...event, seq: n + 1 }))))).toBe(false)
})

test('the button is there only where the work would go on without the user, and goes once they ended it', () => {
  const turn = { id: 't', status: 'finished' } as unknown as Chat['lastTurn']
  const has = (chat: Parameters<typeof canEnd>[0], how: Partial<Parameters<typeof canEnd>[1]> = {}) =>
    canEnd(chat, { rounds: false, led: false, ...how })
  const done = stood('finished', { lastTurn: turn, state: stands('done') })
  // One that is done goes on only where Vecdo Bot leads it.
  expect([has(done), has(done, { led: true })]).toEqual([false, true])
  for (const is of ['watches', 'needs', 'problem', 'paused', 'stopped'] as const)
    expect(has(stood('finished', { lastTurn: turn, state: stands(is) })), is).toBe(true)
  // While its agent works, Stop is there. It is while Vecdo checks its work, and while only a command of it still runs.
  const works = stood('running', { lastTurn: turn, state: stands('works') })
  expect([has(works), has(works, { led: true }), has(works, { rounds: true })]).toEqual([false, false, true])
  expect(has({ ...works, rests: null })).toBe(false)
  expect(has({ ...works, rests: { since: 1, seq: 2 } } as Parameters<typeof canEnd>[0])).toBe(true)
  // A chat in which nothing was asked for yet has nothing to end.
  expect(canEnd({ ...stood('new'), lastTurn: null }, { rounds: false, led: true })).toBe(false)
  // What only rests can still be ended for good.
  const enough = { at: 1, left: [] }
  expect(has({ ...done, enough }, { led: true })).toBe(false)
  expect(has({ ...done, enough: { ...enough, now: true } }, { led: true })).toBe(true)
  // While they are asked whether it goes on, "Leave it as it is" is what ends it.
  const stopped = stood('stopped', { lastTurn: turn, state: stands('needs', { waitsFor: 'answer' }) })
  expect([has(stopped), has({ ...stopped, goOn: { why: 'Red', at: 1 } })]).toEqual([true, false])
})

test('what "Go on" does says the button itself, for each way to go on', () => {
  const how = (goOn: Partial<GoOn>, status: Chat['status']) => goesOnHow({ why: '', at: 1, ...goOn }, { status })
  expect(how({ followUp: 'f' }, 'paused').by).toBe('followUp')
  expect(how({}, 'paused').by).toBe('resume')
  expect(how({ opens: true }, 'finished').by).toBe('opens')
  expect(how({}, 'stopped').by).toBe('continue')
  const means = (['paused', 'stopped'] as const).map((status) => how({}, status).means)
  expect(new Set([...means, how({ followUp: 'f' }, 'paused').means, how({ opens: true }, 'finished').means]).size).toBe(
    4,
  )
})

test('a check that was cut off with the turn neither runs nor fails: it did not finish', () => {
  const lineOf = (...all: TurnEvent[]) => {
    const block = transcript(eventsOf(started(), says('It is built.'), ...all)).find(({ type }) => type === 'activity')
    if (block?.type !== 'activity') throw new Error('No activity')
    return { line: activityLine(block, () => 'Work'), words: block.checks.map(checkWords) }
  }
  expect(lineOf(...checks()).words).toEqual(['Runs now'])
  const cut = lineOf(...checks(), note(ENDED), { type: 'turn.finished' })
  expect(cut.words).toEqual(['Did not finish'])
  expect(cut.line).toMatch(/^test did not finish/i)
  expect(cut.line).not.toMatch(/passes|fails|checking/i)
  expect(lineOf(...checks(true), note(ENDED), { type: 'turn.finished' }).words).toEqual(['Passes'])
})

test('what the last answer asked waits for nobody once they ended the work, and does again when they take that back', () => {
  const asks: TurnEvent = {
    ...{ type: 'notice', text: 'Which green?', needsYou: true },
    left: {
      items: [{ what: 'Which green?', why: '', options: [], point: 'Which green?' }],
      next: '',
      decisionId: null,
    },
  } as unknown as TurnEvent
  const cardOf = (...all: TurnEvent[]) => {
    const block = transcript(eventsOf(started(), asks, { type: 'turn.finished' }, ...all)).find(
      ({ type }) => type === 'left',
    )
    return block?.type === 'left' ? { open: block.open, ended: block.ended } : null
  }
  expect(cardOf()).toEqual({ open: true, ended: undefined })
  expect(cardOf(note(ENDED))).toEqual({ open: false, ended: true })
  expect(cardOf(note(ENDED), note('You opened the work here again.', false))).toEqual({ open: true, ended: undefined })
  // What only rests still waits for an answer, which is what lets it go on.
  expect(cardOf(note(RESTS, true, true))).toEqual({ open: true, ended: undefined })
})

/** The window with one task of these events, in which something of what the user stopped shows. */
async function shown(
  chat: Partial<Chat>,
  events: ChatEvent[],
  answers: Parameters<typeof engineOf>[0]['answers'] = {},
) {
  const engine = engineOf({ tasks: [taskOf('shop', 'Shop', chat)], events: { shop: events }, answers })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('Shop')
  const sent = (method: string) => engine.asked.filter((one) => one.method === method).map(({ params }) => params)
  return {
    ...{ engine, sent, ...window },
    text: () => window.holder.textContent ?? '',
    has: (words: string) => {
      try {
        return window.button(words) !== undefined
      } catch {
        return false
      }
    },
  }
}

test('one press ends the work here, once, and the line in the chat has Undo', async () => {
  const over = eventsOf(started(), says('It is built.'), { type: 'turn.finished' })
  let ends = () => {}
  const waits = new Promise<MarkedDone>((resolve) => {
    ends = () => resolve({ done: [{ id: 'shop', at: 9 }], left: [], asks: [] })
  })
  const watches = stands('watches', { waitsFor: 'pull', what: '#12 is not merged yet' })
  const { engine, sent, press, button, has, text, holder, editor } = await shown({ state: watches }, over, {
    'chat.done': async () => waits,
  })
  // Without words: what it does the pointer and a screen reader are told.
  expect(button(MARK_DONE).textContent).toBe('')
  expect(button(MARK_DONE).title).toContain('nothing goes on in it any more, until you write there again')
  await press(MARK_DONE)
  // Never off, which would take the keys from it, and a second press asks for nothing.
  expect([button(MARK_DONE).getAttribute('aria-busy'), button(MARK_DONE).disabled]).toEqual(['true', false])
  await press(MARK_DONE)
  expect(sent('chat.done')).toEqual([{ chatIds: ['shop'] }])

  // The engine says so before it answers.
  act(() => {
    engine.comes('shop', 't1', note(ENDED))
    engine.chat('shop', { enough: { at: 9, left: ['The review was cut off'] }, state: stands('done') })
  })
  await act(async () => ends())
  await settle()
  expect(has(MARK_DONE)).toBe(false)
  expect(text()).toContain(ENDED)
  // That line says it, so the window does not say it once more, and the keys are where the user writes.
  expect([holder.querySelector('[role="alert"]'), text().includes('is marked as done')]).toEqual([null, false])
  expect(document.activeElement).toBe(editor())

  await press('Undo')
  expect(sent('chat.enough').at(-1)).toEqual({ id: 'shop', on: false })
  act(() => {
    engine.comes('shop', 't1', note('You opened the work here again.', false))
    engine.chat('shop', { enough: undefined, state: watches })
  })
  await settle()
  // What was taken back stays in the chat, and nothing is left to take back.
  expect([has('Undo'), has(MARK_DONE)]).toEqual([false, true])
  expect(text()).toContain('You opened the work here again.')
})

test('while its work is reviewed the button gives way to Send as soon as the user writes what they want', async () => {
  const reviewed = eventsOf(started(), says('It is built.'), ...checks(true), review)
  const lastTurn = { ...taskOf('shop', 'Shop').chat.lastTurn, status: 'running' } as Chat['lastTurn']
  const works = { status: 'running', state: stands('works'), lastTurn } as const
  const { has, types } = await shown(works, reviewed)
  expect([has(MARK_DONE), has('Stop'), has('Send')]).toEqual([true, true, false])
  types('Now also by price')
  await settle()
  expect([has(MARK_DONE), has('Stop'), has('Send')]).toEqual([false, true, true])
  types('')
  await settle()
  expect([has(MARK_DONE), has('Stop'), has('Send')]).toEqual([true, true, false])
})

test('why the button did not end it is said, and it can be pressed again', async () => {
  const over = eventsOf(started(), says('It is built.'), { type: 'turn.finished' })
  const { press, button, sent, text } = await shown({ state: stands('needs', { waitsFor: 'answer' }) }, over, {
    'chat.done': () => Promise.reject(new Error('The engine does not know this chat.')),
  })
  await press(MARK_DONE)
  await settle()
  expect(text()).toContain('The engine does not know this chat.')
  expect(button(MARK_DONE).getAttribute('aria-busy')).toBeNull()
  await press(MARK_DONE)
  expect(sent('chat.done')).toHaveLength(2)
})

test('Undo stands only beside the newest line, and only while the engine says that it holds', async () => {
  const twice = eventsOf(started(), { type: 'turn.finished' }, note(ENDED), note('You opened it.', false), note(ENDED))
  const undos = (holder: HTMLElement) =>
    [...holder.querySelectorAll('button')].filter(({ textContent }) => textContent === 'Undo').length
  const holds = await shown({ enough: { at: 5, left: [] }, state: stands('done') }, twice)
  expect(undos(holds.holder)).toBe(1)
  const newest = (count: number) => lastEnough(transcript(twice.slice(0, count)))
  expect([newest(5)?.key, newest(5)?.on, newest(4)?.on, newest(2)]).toEqual(['5', true, false, null])
  // Work of theirs came after it, and the line only tells what was.
  const over = await shown({ state: stands('done') }, twice)
  expect(undos(over.holder)).toBe(0)
  expect(over.text()).toContain(ENDED)
})

const WHY = 'The checks of #12 failed after you stopped it.'
const stopped = eventsOf(started(), says('I begin.'), { type: 'turn.stopped', by: 'user' })
const asksOn = (goOn: Partial<GoOn> = {}, more: Partial<Chat> = {}): Partial<Chat> => ({
  ...{ status: 'stopped', goOn: { why: WHY, at: 77, ...goOn } },
  state: stands('needs', { waitsFor: 'answer', what: 'You stopped it. Does it go on?', detail: WHY }),
  ...more,
})

test('the question says why in one line, and "Leave it as it is" answers exactly this one', async () => {
  const later = stopsClock()
  const { sent, press, text, has, engine, button } = await shown(asksOn(), stopped)
  expect(text()).toContain(WHY)
  // A press that was meant for what stood there before reaches nothing.
  await press('Leave it as it is')
  expect(sent('chat.enough')).toEqual([])
  later(MEANT_MS + 1)
  expect(button('Leave it as it is').title).toBe('Nobody asks this again')
  await press('Leave it as it is')
  expect(sent('chat.enough')).toEqual([{ id: 'shop', on: true, asked: 77 }])
  expect(engine.turns()).toEqual([])
  act(() => engine.chat('shop', { goOn: undefined, state: stands('stopped') }))
  await settle()
  expect([has('Leave it as it is'), text().includes(WHY)]).toEqual([false, false])
})

test('"Go on" lets the stopped work go on as with Continue, resumes a paused one by its name, or starts what was planned', async () => {
  const goesOn = async (chat: Partial<Chat>, events = stopped) => {
    const { press, engine, sent } = await shown(chat, events)
    await press('Go on')
    await settle()
    return { turns: engine.turns().map(({ text }) => text), sent }
  }
  const plain = await goesOn(asksOn())
  expect(plain.turns).toEqual([CONTINUE])

  const paused = eventsOf(started(), { type: 'turn.paused', by: 'user', kept: 0 })
  const resumed = await goesOn(asksOn({}, { status: 'paused' }), paused)
  expect([resumed.turns, resumed.sent('pause.resume')]).toEqual([
    [],
    [{ id: expect.any(String), chatIds: ['shop'], keys: true }],
  ])

  const planned = await goesOn(asksOn({ followUp: 'later' }))
  expect([planned.turns, planned.sent('followup.start')]).toEqual([[], [{ id: 'later' }]])

  // Its work had ended, and it was only not clear what they meant: nothing starts by it.
  const over = eventsOf(started(), { type: 'turn.finished' })
  const opens = await goesOn(asksOn({ opens: true }, { status: 'finished' }), over)
  expect([opens.turns, opens.sent('chat.enough')]).toEqual([[], [{ id: 'shop', on: false }]])
})
