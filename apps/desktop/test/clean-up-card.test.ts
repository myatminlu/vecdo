// @vitest-environment jsdom
import type { BotCard, CardWords, CleanUpOutcome, CleanUpTask } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { cleanUpButton, firstTicked, freedBy, hintOf, tickedText } from '../src/renderer/bot/clean-up-card.ts'
import { PreparedCard } from '../src/renderer/bot/PreparedCard.tsx'
import { PreparedCards, preparedCards } from '../src/renderer/bot/prepared.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// The card of Vecdo Bot that cleans up finished tasks: what is ticked on it, what the button says for that, and how it
// went. What every card has is in prepared-card.test.ts, and what may go only the engine says (cards-clean-up.test.ts).

/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
beforeAll(() => {
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
})
afterAll(() => void vi.restoreAllMocks())

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const HOUR = 3_600_000
const task = (n: number, more: Partial<CleanUpTask>): CleanUpTask => ({
  ...{ workspaceId: id(n), name: `Task ${n}`, project: 'Shop', because: 'Merged into the main branch' },
  ...{ takes: 172_000_000, frees: 64_000_000, usedAt: Date.now() - 50 * HOUR, unread: false, asks: 0, doubt: null },
  ...more,
})
const LOGIN = task(1, { name: 'Login page' })
const COLOURS = task(2, { name: 'Colours', frees: 12_000_000, unread: true, asks: 2 })
const PRICES = task(3, { name: 'ဈေးနှုန်း', project: 'Web', takes: null, frees: null, unread: true })
const wordsOf = (...tasks: CleanUpTask[]): CardWords => ({
  title: `Clean up ${tasks.length} finished tasks?`,
  rows: tasks.map(({ name }) => ({ label: name, now: 'as the engine says it for a client without a list' })),
  notes: ['All of them together free at least 76 MB.'],
  back: 'Restore brings a task back.',
  button: `Clean up ${tasks.length} tasks`,
  view: { tasks, more: 0 },
})
const WORDS = wordsOf(LOGIN, COLOURS, PRICES)

let made = 0
/** `card`: its id. Each has one of its own, as what is chosen on a card is kept. */
function shown(first: Partial<BotCard> = {}, words = WORDS, card = `card-${made++}`) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const asked: [string, unknown][] = []
  const request = async (method: string, params: unknown) => void asked.push([method, params])
  const draw = (now: Partial<BotCard>) => {
    const stands: BotCard = {
      ...{ id: card, kind: 'clean-up', title: words.title, state: 'open', said: null },
      ...{ at: 1, until: 2, endedAt: null, ...now },
    }
    const props = { id: card, kind: 'clean-up', words, text: 'all of it' }
    const value = preparedCards([stands], { request: request as never })
    act(() => root.render(createElement(PreparedCards, { value }, createElement(PreparedCard, props))))
  }
  draw(first)
  const boxes = () => [...holder.querySelectorAll('input')]
  const tick = (n: number) => act(async () => boxes()[n]?.click())
  const button = () => [...holder.querySelectorAll('button')].at(-1)
  /** Presses the button at once, and after the user had the time to read what it says now. */
  const pressNow = () => act(async () => button()?.click())
  const press = () => {
    later += MEANT_MS + 1
    return pressNow()
  }
  /** Its first line: how many are ticked, and what gets free. */
  const sum = () => boxes()[0]?.closest('div')
  const leave = () => act(() => root.unmount())
  const ticks = () => boxes().map(({ checked }) => checked)
  return { holder, asked, draw, leave, boxes, tick, button, press, pressNow, sum, ticks }
}
const went = (...tasks: CleanUpOutcome[]) => ({ tasks, free: null })
const lines = (holder: HTMLElement) => [...holder.querySelectorAll('li')].map(({ textContent }) => textContent)

test('all are ticked but what left the user something to decide, and the press takes what is ticked', async () => {
  const { holder, asked, boxes, tick, button, press, pressNow, sum, ticks } = shown()
  // The first box is that of all.
  expect(ticks()).toEqual([false, true, false, true])
  expect(boxes()[0]?.indeterminate).toBe(true)
  expect(sum()?.textContent).toBe('2 of 3 tasks ticked' + 'frees at least 64 MB')
  const rows = [...holder.querySelectorAll('label')].map(({ textContent }) => textContent)
  expect(rows).toEqual([
    'Login page' + 'Shop · Merged into the main branch · used 2 days ago' + 'frees 64 MB' + 'takes 172 MB',
    'Colours' +
      'Shop · Merged into the main branch · used 2 days ago' +
      'Not read yet · not ticked by itself: its last answer left you 2 points' +
      'frees 12 MB' +
      'takes 172 MB',
    'ဈေးနှုန်း' + 'Web · Merged into the main branch · used 2 days ago' + 'Not read yet' + 'size not known',
  ])
  // The lines for clients without a list do not stand there once more, and what else the engine says does.
  expect(holder.querySelector('dl')).toBeNull()
  expect(holder.textContent).not.toContain('for a client without a list')
  expect(holder.textContent).toContain('All of them together free at least 76 MB.')
  expect(holder.textContent).toContain('To go back: Restore brings a task back.')
  expect(button()?.textContent).toBe('Clean up 2 tasks · frees at least 64 MB')

  await tick(1)
  await tick(2)
  await tick(1)
  expect(ticks()).toEqual([true, true, true, true])
  expect(button()?.textContent).toBe('Clean up 3 tasks · frees at least 76 MB')
  await tick(3)
  // At once, what they press was meant for what the button said before they took one out.
  await pressNow()
  expect(asked).toEqual([])
  await press()
  // In the order of the card, however they were ticked, and with the very words that stand there.
  const choice = { workspaceIds: [id(1), id(2)] }
  expect(asked).toEqual([['bot.pressCard', { id: expect.any(String), words: WORDS, choice }]])
})

test('what the user took out stays out when they go to look at it and come back, and after a restart', async () => {
  const words = wordsOf(LOGIN, PRICES)
  const first = shown({}, words, 'looked-at')
  await first.tick(1)
  expect(first.ticks()).toEqual([false, false, true])
  first.leave()
  const again = shown({}, words, 'looked-at')
  expect(again.ticks()).toEqual([false, false, true])
  await again.press()
  expect(again.asked).toMatchObject([['bot.pressCard', { choice: { workspaceIds: [id(3)] } }]])
  // Also when the window was made again, which only has what is kept on this computer.
  expect(JSON.parse(localStorage.getItem('vecdo.card-choices') ?? '{}')).toMatchObject({
    'looked-at': { choice: { workspaceIds: [id(3)] } },
  })
  // Another card begins with its own.
  expect(shown({}, words).ticks()).toEqual([true, true, true])
})

test('the box above takes all of them out, and never ticks what the user took out or what speaks against one', async () => {
  const KEPT = task(4, { name: 'Kept', doubt: 'You kept it when you last cleaned up' })
  const { asked, boxes, sum, tick, press, ticks } = shown({}, wordsOf(LOGIN, COLOURS, PRICES, KEPT))
  expect(ticks()).toEqual([false, true, false, true, false])
  // They take one out, and then click the words that say how many are ticked, which are no box.
  await tick(1)
  await act(async () => sum()?.querySelector('span')?.click())
  expect(ticks()).toEqual([false, false, false, true, false])
  const name = () => boxes()[0]?.getAttribute('aria-label')
  expect(name()).toBe('Take out all tasks')
  await tick(0)
  expect(ticks()).toEqual([false, false, false, false, false])
  expect(name()).toBe('Tick all tasks')
  // Back again come those that were ticked at first. The others only one by one.
  await tick(0)
  expect(ticks()).toEqual([false, true, false, true, false])
  await tick(4)
  await tick(2)
  expect(ticks()).toEqual([true, true, true, true, true])
  await press()
  expect(asked).toMatchObject([['bot.pressCard', { choice: { workspaceIds: [id(1), id(2), id(3), id(4)] } }]])

  // Where something speaks against each of them there is nothing to tick at once.
  const doubted = shown({}, wordsOf(COLOURS, KEPT))
  expect(doubted.ticks()).toEqual([false, false, false])
  expect(doubted.boxes()[0]?.disabled).toBe(true)
  await doubted.tick(2)
  expect(doubted.ticks()).toEqual([false, false, true])
  expect(doubted.button()?.textContent).toBe('Clean up 1 task · frees 64 MB')
})

test('Stop is there while it goes, and says once that it stops after what goes now', async () => {
  const { holder, asked, draw, button } = shown()
  const buttons = () => [...holder.querySelectorAll('button')].map(({ textContent }) => textContent)
  expect(buttons()).not.toContain('Stop')
  const waits = { workspaceId: id(3), state: 'waits' as const, why: null }
  draw({ state: 'doing', result: went({ workspaceId: id(1), state: 'goes', why: null }, waits) })
  expect(buttons()).toEqual(['Stop'])
  expect(holder.textContent).toContain('Vecdo looks at it once more and does it now…')
  await act(async () => button()?.click())
  expect(asked).toEqual([['bot.leaveCard', { id: expect.any(String) }]])
  expect(holder.textContent).toContain('It stops after what Vecdo does now…')
  expect(button()?.disabled).toBe(true)
  await act(async () => button()?.click())
  expect(asked).toHaveLength(1)
  const stays = { workspaceId: id(3), state: 'stays' as const, why: 'You stopped it before its turn' }
  draw({
    state: 'done',
    said: 'Cleaned up 1 of 2 tasks.',
    result: went({ ...stays, workspaceId: id(1), state: 'gone', why: null }, stays),
  })
  expect(buttons()).not.toContain('Stop')
  expect(lines(holder)).toContain('ဈေးနှုန်း' + 'Web' + 'You stopped it before its turn' + 'stays')
})

test('with none ticked there is nothing to press', async () => {
  const { asked, tick, button, press, ticks } = shown({}, wordsOf(LOGIN, PRICES))
  expect(ticks()).toEqual([true, true, true])
  await tick(0)
  expect(ticks()).toEqual([false, false, false])
  expect(button()?.disabled).toBe(true)
  expect(button()?.textContent).toBe('Clean up')
  expect(button()?.title).toBe('Tick a task first')
  await press()
  expect(asked).toEqual([])
  await tick(0)
  expect(ticks()).toEqual([true, true, true])
})

test('once pressed it says of each task whether it is gone, or why it stays, also when it is over', async () => {
  const { holder, draw, boxes, button } = shown()
  draw({ state: 'doing' })
  // Nothing can be taken out any more.
  expect(boxes().every(({ disabled }) => disabled)).toBe(true)
  const gone = { workspaceId: id(1), state: 'gone' as const, why: null }
  const goes = { workspaceId: id(3), state: 'goes' as const, why: null }
  draw({ state: 'doing', result: went(gone, goes) })
  expect(lines(holder)).toEqual([
    'Login page' + 'Shop · Merged into the main branch' + 'cleaned up',
    'ဈေးနှုန်း' + 'Web · Merged into the main branch' + 'cleaning up…',
  ])
  expect(boxes()).toEqual([])
  const stays = { workspaceId: id(3), state: 'stays' as const, why: 'Node uses its folder' }
  draw({ state: 'done', said: 'Cleaned up 1 of 2 tasks.', result: went(gone, stays) })
  expect(holder.textContent).toContain('done' + 'Clean up 3 finished tasks? Cleaned up 1 of 2 tasks.')
  expect(lines(holder)).toEqual([
    'Login page' + 'Shop · Merged into the main branch' + 'cleaned up',
    'ဈေးနှုန်း' + 'Web' + 'Node uses its folder' + 'stays',
  ])
  await act(async () => button()?.click())
  expect(lines(holder)).toHaveLength(2)
  expect(holder.textContent).toContain('To go back: Restore brings a task back.')
})

test('a card that was not pressed keeps its list to read, with nothing to tick', async () => {
  const { holder, boxes, button } = shown({ state: 'left', said: 'You left it as it is.' })
  expect(holder.textContent).not.toContain('Login page')
  await act(async () => button()?.click())
  expect(holder.textContent).toContain('Login page')
  expect(boxes()).toEqual([])
})

test('what this app cannot read it does not let anybody press', () => {
  for (const view of [undefined, { tasks: [] }, { tasks: [{ name: 'Login page' }] }]) {
    const { holder, boxes, button } = shown({}, { ...WORDS, view })
    expect(holder.textContent).toContain('This Vecdo cannot show which tasks these are.')
    expect(boxes()).toEqual([])
    expect(button()?.disabled).toBe(true)
  }
})

test('sizes and hints say no more than what is known', () => {
  expect(freedBy([PRICES])).toBeNull()
  expect(freedBy([LOGIN, PRICES])).toEqual({ bytes: 64_000_000, all: false })
  expect(freedBy([LOGIN, COLOURS])).toEqual({ bytes: 76_000_000, all: true })
  expect(tickedText([PRICES], [id(3)])).toEqual({ many: '1 of 1 task ticked', frees: '' })
  expect(tickedText([LOGIN], [])).toEqual({ many: '0 of 1 task ticked', frees: '' })
  expect(cleanUpButton(wordsOf(PRICES), { workspaceIds: [id(3)] })).toEqual({ label: 'Clean up 1 task' })
  expect(cleanUpButton(wordsOf(LOGIN, PRICES), { workspaceIds: [id(1), id(3)] })).toEqual({
    label: 'Clean up 2 tasks · frees at least 64 MB',
  })
  expect(cleanUpButton(wordsOf(LOGIN), { workspaceIds: [id(1)] })).toEqual({ label: 'Clean up 1 task · frees 64 MB' })
  // One that is not on the card counts for nothing.
  expect(cleanUpButton(wordsOf(PRICES), { workspaceIds: [id(1)] }).blocked).toBe('Tick a task first')
  expect(firstTicked(wordsOf(COLOURS))).toEqual({ workspaceIds: [] })
  expect(hintOf(LOGIN)).toBe('')
  expect(hintOf({ unread: false, asks: 1, doubt: null })).toBe('Not ticked by itself: its last answer left you 1 point')
  expect(hintOf({ unread: true, asks: 2, doubt: 'Its main chat works' })).toBe(
    'Not read yet · not ticked by itself: its last answer left you 2 points, and its main chat works',
  )
})
