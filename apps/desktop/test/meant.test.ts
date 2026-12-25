// @vitest-environment jsdom
import type { Aside, BotAside, Decision } from '@vecdo/protocol'
import { PERMISSION } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { AsideList, InsteadLine } from '../src/renderer/bot/AsideList.tsx'
import { SetAside } from '../src/renderer/bot/aside.ts'
import { useMeant } from '../src/renderer/parts/useMeant.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// "Do it" lets a step happen that nobody can take back, and what stands around it moves: an answer is written, a card
// goes, another step comes in. So what the user presses has to have stood there when they made up their mind. These tests
// press places and not buttons, in a window that they lay out themselves, because jsdom draws nothing.

/** The clock of the window. Only the tests move it, so that no slow computer lets the time of the guard pass. */
let clock = 0
/** How far down the list stands, and what lies over the window from one height to another. */
let down = 0
let over: { from: number; to: number } | null = null
const LEFT: Record<string, number> = { Drop: 620, 'Do it': 700 }
const [ROW, LINE] = [100, 40]

/** A row with its command is higher than a line that only says something. */
function standsAt(button: Element): DOMRect {
  let top = down
  for (const part of button.closest('section')?.children ?? []) {
    if (part.contains(button)) break
    top += part.querySelector('pre') ? ROW : LINE
  }
  return new DOMRect(LEFT[button.textContent ?? ''] ?? 10, top + 10, 60, 28)
}
type Point = { x: number; y: number }
function thereIs({ x, y }: Point): Element {
  if (over && y >= over.from && y < over.to) return document.body
  const here = [...document.querySelectorAll('section button')].find((button) => {
    const { left, right, top, bottom } = standsAt(button)
    return x >= left && x < right && y >= top && y < bottom
  })
  return here ?? document.body
}

const itsOwn = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, 'getBoundingClientRect')
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  HTMLButtonElement.prototype.getBoundingClientRect = function () {
    return standsAt(this)
  }
  document.elementFromPoint = (x, y) => thereIs({ x, y })
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterAll(() => {
  if (itsOwn) Object.defineProperty(HTMLButtonElement.prototype, 'getBoundingClientRect', itsOwn)
  else Reflect.deleteProperty(HTMLButtonElement.prototype, 'getBoundingClientRect')
  Reflect.deleteProperty(document, 'elementFromPoint')
  vi.restoreAllMocks()
})

const roots: Root[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  ;[clock, down, over] = [10_000, 200, null]
})
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount())
  document.body.replaceChildren()
  // What is gone does not look any more.
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
})

/** So much time goes by in a window that has nothing else to do. */
function goes(ms: number): void {
  for (let gone = 0; gone < ms; gone += 10) {
    clock += 10
    vi.advanceTimersByTime(10)
  }
}
/** Long enough to see what stands there. */
const seen = () => goes(MEANT_MS + 100)

const tell = (name: string, on: Element, { x, y }: Point, more: object = {}) => {
  const event = new MouseEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y })
  // Chrome counts the time of an event like the clock of the window, which jsdom does not.
  for (const [key, value] of Object.entries({ timeStamp: clock, ...more })) Object.defineProperty(event, key, { value })
  on.dispatchEvent(event)
}
/** `count`: which one of quick presses at one place, as the system counts them. */
async function press(point: Point, { count = 1, at = clock }: { count?: number; at?: number } = {}) {
  const on = thereIs(point)
  tell('pointerdown', on, point, { timeStamp: at })
  await act(async () => tell('click', on, point, { timeStamp: at, detail: count }))
}
const middle = (button: Element): Point => {
  const { x, y, width, height } = standsAt(button)
  return { x: x + width / 2, y: y + height / 2 }
}

const row = (n: number): BotAside => ({
  ...{ decisionId: `d${n}`, workspaceId: `w${n}`, chatId: `c${n}`, name: `Task ${n}`, project: 'Shop' },
  ...{ category: 'deploy', title: `Deploy ${n}?`, detail: `vercel deploy ${n}`, why: 'It goes live.', times: 1 },
  at: 1_000 - n,
})
const decision = ({ decisionId, chatId, category, title, detail }: BotAside, state: Aside['state'] = 'open') =>
  ({
    ...{ id: decisionId, chatId, category, title, detail, about: null, also: [], consequence: null },
    ...{ status: 'answered', answer: PERMISSION.no, byBot: true, bot: { did: 'answered', why: null, left: null } },
    aside: { state, at: 0, times: 1 },
  }) as unknown as Decision

async function draw(what: () => ReactNode) {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  roots.push(root)
  const again = () => act(async () => root.render(what()))
  await again()
  return again
}
function nth(n: number, words = 'Do it'): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].filter(({ textContent }) => textContent === words)[n]
  if (!button) throw new Error(`There is no "${words}" number ${n}`)
  return button
}

/** The list with these in it, and what the user let happen or opened. */
async function list(...rows: BotAside[]) {
  const all = new Map(rows.map((each) => [each.decisionId, decision(each)]))
  const engine = { rows }
  const asked: string[] = []
  const does = (did: string, state: Aside['state']) => async (id: string) => {
    asked.push(`${did} ${id}`)
    const one = all.get(id)
    if (one) all.set(id, { ...one, aside: { state, at: 0, times: 1 } })
    engine.rows = engine.rows.filter(({ decisionId }) => decisionId !== id)
    await again()
  }
  const value = () => ({
    ...{ list: engine.rows, decisionOf: (id: string) => all.get(id) ?? null, folderOf: () => null },
    ...{ letDo: does('let', 'allowed'), drop: does('drop', 'dropped') },
    openTask: (id: string) => void asked.push(`opens ${id}`),
  })
  const again = await draw(() => createElement(SetAside, { value: value() }, createElement(AsideList)))
  return {
    asked,
    comesIn: async (one: BotAside) => {
      all.set(one.decisionId, decision(one))
      engine.rows = [one, ...engine.rows]
      await again()
    },
  }
}

/** The list moves until this button stands there, by so much under its upper edge. */
function comesTo(button: Element, { y }: Point, under = 14): void {
  down += y - under - standsAt(button).top
}

test('what comes to the place that the user presses is not pressed before they could see it', async () => {
  const { asked } = await list(row(1), row(2), row(3))
  // In the first moment nobody has read any of it.
  await press(middle(nth(0)))
  expect(asked).toEqual([])
  clock += MEANT_MS
  const place = middle(nth(0))
  await press(place)
  expect(asked).toEqual(['let d1'])

  // The next one comes there, under the second half of a double click.
  comesTo(nth(0), place)
  await press(place, { count: 2 })
  // It is the same after a moment, wherever the pointer was meanwhile.
  goes(MEANT_MS - 50)
  await press(place)
  expect(asked).toEqual(['let d1'])
  seen()
  await press(place)
  expect(asked).toEqual(['let d1', 'let d2'])

  // Only its edge comes there, just under the hand that shakes a little.
  comesTo(nth(0), place, -2)
  await press({ ...place, y: place.y + 3 })
  expect(asked).toHaveLength(2)
  seen()
  await press({ ...place, y: place.y + 3 })
  expect(asked.slice(2)).toEqual(['let d3'])
})

test('one that comes in over the others moves them, and the one that was there before waits too', async () => {
  const { asked, comesIn } = await list(row(2), row(3))
  seen()
  const [first, second] = [middle(nth(0)), middle(nth(1))]
  await comesIn(row(1))
  // At the first place stands another one now, and at the second place the one that stood at the first.
  await press(first)
  await press(second)
  expect(asked).toEqual([])
  seen()
  await press(second)
  expect(asked).toEqual(['let d2'])
})

test('what lay over a button and goes gives it back only after a moment, also where it covered a part', async () => {
  const { asked } = await list(row(1))
  seen()
  const place = middle(nth(0))
  const { top, bottom } = standsAt(nth(0))
  for (const covered of [
    { from: 0, to: 800 },
    { from: top + 16, to: bottom },
  ]) {
    over = covered
    seen()
    over = null
    await press(place)
    goes(MEANT_MS - 150)
    await press(place)
    expect(asked).toEqual([])
    seen()
  }
  await press(place)
  expect(asked).toEqual(['let d1'])
})

test('the card in the chat of a task, which moves with every line of its agent, is no different', async () => {
  const one = row(1)
  const asked: string[] = []
  const letDo = async (id: string) => void asked.push(id)
  const value = {
    list: [one],
    decisionOf: () => decision(one),
    folderOf: () => null,
    letDo,
    drop: letDo,
    openTask() {},
  }
  const answered = { instead: 'aside', answer: PERMISSION.no }
  const card = { question: 'Deploy 1?', answered, at: 0, decision: decision(one), folder: null }
  await draw(() => createElement(SetAside, { value }, createElement(InsteadLine, card)))
  seen()
  // The pointer rests on words over the card, and the card comes there.
  const place = { ...middle(nth(0)), y: 60 }
  comesTo(nth(0), place)
  await press(place)
  // Line by line it goes on, by little each time.
  for (let line = 0; line < 8; line++) {
    down -= 1
    goes(100)
  }
  await press(place)
  expect(asked).toEqual([])
  seen()
  await press(place)
  expect(asked).toEqual(['d1'])
})

test('a press from before the change can come late, when the window was busy, and reaches nothing', async () => {
  const { asked } = await list(row(1), row(2))
  seen()
  const place = middle(nth(0))
  // The window hears of the press only after it moved the list, and looked nowhere until then.
  const pressed = clock + 5
  comesTo(nth(1), place)
  clock += MEANT_MS + 300
  await press(place, { at: pressed })
  expect(asked).toEqual([])
  // It looked, and was busy again.
  goes(100)
  clock += MEANT_MS + 300
  await press(place, { at: pressed + 300 })
  expect(asked).toEqual([])
  await press(place)
  expect(asked).toEqual(['let d2'])
})

test('whoever goes to a button that stands still need not wait, however they come and whatever else changes', async () => {
  const { asked } = await list(row(1), row(2), row(3))
  clock += MEANT_MS
  await press(middle(nth(1)))
  expect(asked).toEqual(['let d2'])
  // The one over it stays where it is.
  await press(middle(nth(0)))
  expect(asked.slice(1)).toEqual(['let d1'])
  seen()
  // Less than a line, which nobody sees.
  down += 2
  goes(100)
  await press(middle(nth(0)))
  expect(asked.slice(2)).toEqual(['let d3'])
})

test('a press is one from where it began', async () => {
  const { asked } = await list(row(1), row(2))
  seen()
  const place = middle(nth(0))
  comesTo(nth(1), place)
  tell('pointerdown', nth(1), place)
  seen()
  await act(async () => tell('click', nth(1), place, { detail: 1 }))
  expect(asked).toEqual([])
  // Of one that the window did not see begin it does not know what it was meant for.
  tell('pointerdown', document.body, { x: 0, y: 0 })
  await act(async () => tell('click', nth(1), place, { detail: 1 }))
  expect(asked).toEqual([])
  await press(place)
  expect(asked).toEqual(['let d2'])
})

test('a window that was hidden comes back all at once, and what is in it is seen only then', async () => {
  const { asked } = await list(row(1))
  seen()
  document.dispatchEvent(new Event('visibilitychange'))
  await press(middle(nth(0)))
  await act(async () => nth(0).click())
  expect(asked).toEqual([])
  seen()
  await press(middle(nth(0)))
  expect(asked).toEqual(['let d1'])
})

test('the second half of a double click that began somewhere else lets nothing happen', async () => {
  const { asked } = await list(row(1), row(2))
  seen()
  // The first half closed a menu of the system, of which the window heard nothing.
  await press(middle(nth(0)), { count: 2 })
  expect(asked).toEqual([])
  // Or it was for something else in the window.
  const other = document.body.appendChild(document.createElement('button'))
  tell('pointerdown', other, { x: 0, y: 0 })
  await press(middle(nth(0)), { count: 2 })
  expect(asked).toEqual([])
  // Or it was for this one, but came too early. Whoever presses once more after that means it.
  comesTo(nth(1), middle(nth(0)))
  const place = middle(nth(1))
  for (const count of [1, 2, 3]) {
    await press(place, { count })
    seen()
  }
  expect(asked).toEqual([])
  await press(place)
  expect(asked).toEqual(['let d2'])
})

test('a double click on a button that stands there presses it once, and what takes its place not at all', async () => {
  const { asked } = await list(row(1), row(2))
  seen()
  const place = middle(nth(0))
  await press(place)
  comesTo(nth(0), place)
  await press(place, { count: 2 })
  await press(middle(nth(0, 'Drop')))
  expect(asked).toEqual(['let d1'])
})

test('what only shows something need not stand still, and half a double click for something else opens nothing', async () => {
  const { asked } = await list(row(1), row(2))
  const task = [...document.querySelectorAll('button')].find(({ title }) => title === 'Open this task') as Element
  await press(middle(task))
  // The user scrolls, and presses it at once.
  down -= 60
  await press(middle(task))
  expect(asked).toEqual(['opens w1', 'opens w1'])
  tell('pointerdown', document.body, { x: 0, y: 0 })
  await press(middle(task), { count: 2 })
  // Nor does it let what stands beside it happen.
  await press(middle(nth(0)))
  expect(asked).toHaveLength(2)
})

test('with the keys nothing has to stand still, because they press what has the focus', async () => {
  const { asked, comesIn } = await list()
  // But what comes in this moment nobody has read.
  goes(1_000)
  await comesIn(row(1))
  await act(async () => nth(0).click())
  expect(asked).toEqual([])
  seen()
  down += 300
  goes(100)
  // A press of the pointer that came too early says nothing of them.
  tell('pointerdown', nth(0), middle(nth(0)))
  await act(async () => nth(0).click())
  expect(asked).toEqual(['let d1'])
})

const Says = ({ what, onPress }: { what: string; onPress: () => void }) =>
  createElement(
    'section',
    { ref: useMeant(what) },
    createElement('button', { type: 'button', onClick: onPress }, 'Do it'),
  )

test('a button that stays in its place and is about something else now is another one', async () => {
  const pressed: string[] = []
  let what = 'one task'
  const again = await draw(() => createElement(Says, { what, onPress: () => pressed.push(what) }))
  seen()
  await press(middle(nth(0)))
  expect(pressed).toEqual(['one task'])
  what = 'everything'
  await again()
  await press(middle(nth(0)))
  await act(async () => nth(0).click())
  expect(pressed).toHaveLength(1)
  seen()
  await press(middle(nth(0)))
  expect(pressed).toEqual(['one task', 'everything'])
  // It changes while the user holds the button down.
  tell('pointerdown', nth(0), middle(nth(0)))
  what = 'another task'
  await again()
  seen()
  await act(async () => tell('click', nth(0), middle(nth(0)), { detail: 1 }))
  expect(pressed).toHaveLength(2)
})
