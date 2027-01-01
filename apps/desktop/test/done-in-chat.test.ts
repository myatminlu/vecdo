// @vitest-environment jsdom
import { type Chat, type ChatEvent, MARK_DONE, type MarkedDone, type TurnEvent } from '@vecdo/protocol'
import { act } from 'react'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { whatIsLeft } from '../src/renderer/task/enough.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { account, engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'
import { asking, stands } from './states.ts'

// "Mark as done" in the chat of a task, as the owner asked on 2027-01-01: it stands at the end of the card that says what is
// left, because whatever they pressed there to be rid of it woke the agent. Afterwards what was left is there to read, in
// grey, and nothing of it asks. How a press goes is in done.test.ts, and the small button of the composer in enough.test.ts.

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterEach(() => localStorage.clear())
afterAll(() => void vi.restoreAllMocks())

const eventsOf = (...all: TurnEvent[]): ChatEvent[] =>
  all.map((event, n) => ({ chatId: 'shop', turnId: 't1', seq: n + 1, at: 1_000 * (n + 1), event }))
const started = (text = 'Build the filter'): TurnEvent => ({
  ...{ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text },
})
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
const FINISHED: TurnEvent = { type: 'turn.finished' }
const MARKED = 'You marked this as done. Left as it is: It asked you something. It goes on only when you write here.'
const marked = (on = true, now = false): TurnEvent => ({
  ...{ type: 'notice', text: on ? MARKED : 'You took back that this is done.' },
  enough: { left: [], on, pressed: true, ...(now ? { now } : {}) },
})

/** How the task stands at the end of an answer, by its kinds, each with its points. */
const status = (points: Record<string, unknown[]>, words = 'The filter is built.'): TurnEvent => {
  const sections = Object.fromEntries(Object.entries(points).map(([kind, items]) => [kind, { title: kind, items }]))
  return says(`${words}\n\n\`\`\`vecdo-status\n${JSON.stringify(sections)}\n\`\`\`\n`)
}
const ASKS = { text: 'Which green?', options: ['The dark one', 'The light one'], recommended: 'The dark one' }
const LEFT = { done: ['The filter works'], left: ['The sort by price'], know: ['It needs the new index'] }

/** Where the button stands and what is only there to read: the card by its kind, or what its answer says. */
const where = (...all: TurnEvent[]) => {
  const blocks = transcript(eventsOf(...all))
  const { card, ended } = whatIsLeft(blocks, ({ superseded }) => !superseded)
  const block = blocks.find((one) => (one.type === 'left' ? one.id === card : one.key === (card ?? ended)))
  const name = block?.type === 'text' ? block.text.split('\n')[0] : (block?.type ?? null)
  return ended ? { ended: name } : name
}

test('the button ends the card that says what is left: with the questions in it, or that of the status', () => {
  expect(where(started(), status(LEFT), FINISHED)).toBe('The filter is built.')
  expect(where(started(), status({ ...LEFT, decide: [ASKS] }), FINISHED)).toBe('left')
  // While only something runs in the background, the answer is there and the turn goes on.
  expect(where(started(), status({ decide: [ASKS], running: ['The render'] }))).toBe('The filter is built.')
  // Nothing is left, or the agent said nothing of it.
  expect(where(started(), status({ done: ['All of it'], know: ['It is fast'] }), FINISHED)).toBeNull()
  expect(where(started(), says('It is built.'), FINISHED)).toBeNull()
})

test('only the last answer has it, and none once somebody wrote after it', () => {
  const first = [started(), status(LEFT), FINISHED]
  const next = { ...started('And now by price') }
  expect(where(...first, next)).toBeNull()
  expect(where(...first, next, status(LEFT, 'By price too.'), FINISHED)).toBe('By price too.')
  expect(where(...first, next, status({ done: ['All of it'] }, 'By price too.'), FINISHED)).toBeNull()
  // In one turn its agent answers again after the checks: what it said before that is over.
  expect(where(started(), status(LEFT), status({ done: ['All of it'] }, 'Now they pass.'), FINISHED)).toBeNull()
  // While it only tells what it does, its last answer is still the one that says what is left.
  expect(where(started(), status(LEFT), says('I look at the checks.'))).toBe('The filter is built.')
})

test('once the user ended the work, what was left is only there to read, until they take that back or write again', () => {
  const asked = [started(), status({ ...LEFT, decide: [ASKS] }), FINISHED]
  expect(where(...asked, marked())).toEqual({ ended: 'The filter is built.' })
  expect(where(...asked, marked(), marked(false))).toBe('left')
  expect(where(...asked, marked(), marked(false), marked())).toEqual({ ended: 'The filter is built.' })
  expect(where(...asked, marked(), started('And by price?'))).toBeNull()
  // What only rests goes on with an answer, so it still asks.
  expect(where(...asked, marked(true, true))).toBe('left')
  // Nothing was left there, so nothing of it is over.
  expect(where(started(), status({ done: ['All of it'] }), FINISHED, marked())).toBeNull()
})

/** The window with this task, and what its chat shows. */
async function shown(chat: Partial<Chat>, events: ChatEvent[], answer: () => Promise<MarkedDone> | MarkedDone = DONE) {
  const engine = engineOf({
    ...{ tasks: [taskOf('shop', 'Shop', chat)], events: { shop: events } },
    answers: { 'chat.done': answer },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('Shop')
  const card = (label: string) => window.holder.querySelector<HTMLElement>(`section[aria-label="${label}"]`)
  const names = (within: ParentNode | null) =>
    [...(within?.querySelectorAll('button') ?? [])].map((one) => one.textContent || one.getAttribute('aria-label'))
  return {
    ...{ engine, card, names, ...window },
    stands: () => card('Where the task stands'),
    stood: () => card('Where the task stood when you ended it'),
    asks: () => card('Left to you'),
    sent: (method: string) => engine.asked.filter((one) => one.method === method).map(({ params }) => params),
  }
}
const DONE = (): MarkedDone => ({ done: [{ id: 'shop', at: 9 }], left: [], asks: [] })
const over = { enough: { at: 9, left: ['It asked you something'] }, state: stands('done', { byUser: true }) }

test('a press on it ends what was asked there, no agent starts, and Undo asks it again', async () => {
  const asked = eventsOf(started(), status({ ...LEFT, decide: [ASKS] }), FINISHED)
  const window = await shown({ state: asking('Which green?') }, asked)
  const { engine, asks, names, press } = window
  expect(names(asks()).at(-1)).toBe(MARK_DONE)
  // One card has it, and the composer has the small one.
  expect(names(window.holder).filter((name) => name === MARK_DONE).length).toBe(2)
  expect(window.stands()?.textContent).not.toContain('Which green?')
  await press(MARK_DONE, asks() ?? undefined)
  expect(window.sent('chat.done')).toEqual([{ chatIds: ['shop'] }])
  act(() => {
    engine.comes('shop', 't1', marked())
    engine.chat('shop', over)
  })
  await settle()

  // The question is in the answer again, to read, and nothing of it can be pressed.
  expect([asks(), window.stands()]).toEqual([null, null])
  const report = window.stood()
  expect(report?.textContent).toContain('Which green?')
  expect(names(report)).toEqual([])
  const grey = [...(report?.querySelectorAll('[data-over]') ?? [])].map((one) => one.getAttribute('data-kind'))
  expect(grey).toEqual(['left', 'decide'])
  expect(names(window.holder)).not.toContain(MARK_DONE)
  expect(engine.turns()).toEqual([])

  await press('Undo')
  act(() => {
    engine.comes('shop', 't1', marked(false))
    engine.chat('shop', { enough: undefined, state: asking('Which green?') })
  })
  await settle()
  expect(names(asks()).at(-1)).toBe(MARK_DONE)
  expect(window.stands()).not.toBeNull()
  expect(engine.turns()).toEqual([])
})

test('who has answered all of it finds Send there, and nothing under it', async () => {
  const asked = eventsOf(started(), status({ decide: [ASKS] }), FINISHED)
  const window = await shown({ state: asking('Which green?') }, asked)
  const { asks, names, press } = window
  await press('The light one', asks() ?? undefined)
  expect(names(asks()).at(-1)).toBe('Send the answer')
  expect(names(asks())).not.toContain(MARK_DONE)
})

test('while a job of it still runs the answer has the button, and says what ends before anything does', async () => {
  const events = eventsOf(started(), status({ decide: [ASKS], running: ['The render'] }))
  const lastTurn = { ...taskOf('shop', 'Shop').chat.lastTurn, id: 't1', status: 'running' } as Chat['lastTurn']
  const rests = { since: 1, seq: 2 } as Chat['rests']
  const asks = { id: 'shop', ends: ['“Render the slides”, for which its agent waits'], turnId: 't1' }
  let told = false
  const window = await shown({ status: 'running', lastTurn, rests, state: asking('Which green?') }, events, () => {
    if (told) return DONE()
    told = true
    return { done: [], left: [], asks: [asks] }
  })
  const { stands: card, names, press } = window
  expect(names(card())).toEqual(['Reply', MARK_DONE])
  await press(MARK_DONE, card() ?? undefined)
  const dialog = window.holder.ownerDocument.querySelector<HTMLElement>('[role="alertdialog"]')
  expect(dialog?.textContent).toContain('“Render the slides”, for which its agent waits')
  await press(MARK_DONE, dialog ?? undefined)
  expect(window.sent('chat.done')).toEqual([{ chatIds: ['shop'] }, { chatIds: ['shop'], ends: ['t1'] }])
})

test('while its agent works there is Stop and no such button', async () => {
  const lastTurn = { ...taskOf('shop', 'Shop').chat.lastTurn, status: 'running' } as Chat['lastTurn']
  const events = eventsOf(started(), status(LEFT), says('I look at the checks.'))
  const works = await shown({ status: 'running', lastTurn, state: stands('works') }, events)
  expect(works.names(works.holder)).not.toContain(MARK_DONE)
  expect(works.stands()?.textContent).toContain('The sort by price')
})
