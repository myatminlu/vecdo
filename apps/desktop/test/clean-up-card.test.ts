// @vitest-environment jsdom
import type { BotCard, CardWords, CleanUpOutcome, CleanUpTask } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { cleanUpButton, firstTicked, freedBy, hintOf, tickedText } from '../src/renderer/bot/clean-up-card.ts'
import { PreparedCard } from '../src/renderer/bot/PreparedCard.tsx'
import { PreparedCards, preparedCards } from '../src/renderer/bot/prepared.ts'

// The card of Vecdo Bot that cleans up finished tasks: what is ticked on it, what the button says for that, and how it
// went. What every card has is in prepared-card.test.ts, and what may go only the engine says (cards-clean-up.test.ts).

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const HOUR = 3_600_000
const task = (n: number, more: Partial<CleanUpTask>): CleanUpTask => ({
  ...{ workspaceId: id(n), name: `Task ${n}`, project: 'Shop', because: 'All in the main branch' },
  ...{ takes: 172_000_000, frees: 64_000_000, usedAt: Date.now() - 50 * HOUR, unread: false, asks: 0 },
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

function shown(first: Partial<BotCard> = {}, words = WORDS) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const asked: [string, unknown][] = []
  const request = async (method: string, params: unknown) => void asked.push([method, params])
  const draw = (now: Partial<BotCard>) => {
    const card: BotCard = {
      ...{ id: 'c', kind: 'clean-up', title: words.title, state: 'open', said: null },
      ...{ at: 1, until: 2, endedAt: null, ...now },
    }
    const props = { id: 'c', kind: 'clean-up', words, text: 'all of it' }
    const value = preparedCards([card], { request: request as never })
    act(() => root.render(createElement(PreparedCards, { value }, createElement(PreparedCard, props))))
  }
  draw(first)
  const boxes = () => [...holder.querySelectorAll('input')]
  const tick = (n: number) => act(async () => boxes()[n]?.click())
  const button = () => [...holder.querySelectorAll('button')].at(-1)
  return { holder, asked, draw, boxes, tick, button, ticks: () => boxes().map(({ checked }) => checked) }
}
const went = (...tasks: CleanUpOutcome[]) => ({ tasks, free: null })
const lines = (holder: HTMLElement) => [...holder.querySelectorAll('li')].map(({ textContent }) => textContent)

test('all are ticked but what left the user something to decide, and the press takes what is ticked', async () => {
  const { holder, asked, boxes, tick, button, ticks } = shown()
  // The first box is that of all.
  expect(ticks()).toEqual([false, true, false, true])
  expect(boxes()[0]?.indeterminate).toBe(true)
  const rows = [...holder.querySelectorAll('label')].map(({ textContent }) => textContent)
  expect(rows).toEqual([
    '2 of 3 tasks ticked' + 'frees at least 64 MB',
    'Login page' + 'Shop · All in the main branch · used 2 days ago' + 'frees 64 MB' + 'takes 172 MB',
    'Colours' +
      'Shop · All in the main branch · used 2 days ago' +
      'Not read yet · not ticked by itself: its last answer left you 2 points' +
      'frees 12 MB' +
      'takes 172 MB',
    'ဈေးနှုန်း' + 'Web · All in the main branch · used 2 days ago' + 'Not read yet' + 'size not known',
  ])
  // The lines for clients without a list do not stand there once more, and what else the engine says does.
  expect(holder.querySelector('dl')).toBeNull()
  expect(holder.textContent).not.toContain('for a client without a list')
  expect(holder.textContent).toContain('All of them together free at least 76 MB.')
  expect(holder.textContent).toContain('To go back: Restore brings a task back.')
  expect(button()?.textContent).toBe('Clean up 2 tasks · frees 64 MB')

  await tick(1)
  await tick(2)
  await tick(1)
  expect(ticks()).toEqual([true, true, true, true])
  expect(button()?.textContent).toBe('Clean up 3 tasks · frees 76 MB')
  await tick(3)
  await act(async () => button()?.click())
  // In the order of the card, however they were ticked, and with the very words that stand there.
  expect(asked).toEqual([['bot.pressCard', { id: 'c', words: WORDS, choice: { workspaceIds: [id(1), id(2)] } }]])
})

test('with none ticked there is nothing to press', async () => {
  const { asked, tick, button, ticks } = shown({}, wordsOf(LOGIN, PRICES))
  expect(ticks()).toEqual([true, true, true])
  await tick(0)
  expect(ticks()).toEqual([false, false, false])
  expect(button()?.disabled).toBe(true)
  expect(button()?.textContent).toBe('Clean up')
  expect(button()?.title).toBe('Tick a task first')
  await act(async () => button()?.click())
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
    'Login page' + 'Shop · All in the main branch' + 'cleaned up',
    'ဈေးနှုန်း' + 'Web · All in the main branch' + 'cleaning up…',
  ])
  expect(boxes()).toEqual([])
  const stays = { workspaceId: id(3), state: 'stays' as const, why: 'Node uses its folder' }
  draw({ state: 'done', said: 'Cleaned up 1 of 2 tasks.', result: went(gone, stays) })
  expect(holder.textContent).toContain('done' + 'Clean up 3 finished tasks? Cleaned up 1 of 2 tasks.')
  expect(lines(holder)).toEqual([
    'Login page' + 'Shop · All in the main branch' + 'cleaned up',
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
  // One that is not on the card counts for nothing.
  expect(cleanUpButton(wordsOf(PRICES), { workspaceIds: [id(1)] }).blocked).toBe('Tick a task first')
  expect(firstTicked(wordsOf(COLOURS))).toEqual({ workspaceIds: [] })
  expect(hintOf(LOGIN)).toBe('')
  expect(hintOf({ unread: false, asks: 1 })).toBe('Not ticked by itself: its last answer left you 1 point')
})
