// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { dataOf, HOUR, NOW, task } from './board-tasks.ts'
import { asking } from './states.ts'

// The cross of a card takes what its task asks out of "Needs you", and that does not come back by itself. A new question
// comes in over the others and moves them, so the one that the user presses has to have stood there when they made up their
// mind. As in meant.test.ts these tests press places and not buttons, in a window that they lay out themselves.

/** The clock of the window. Only the tests move it, so that no slow computer lets the time of the guard pass. */
let clock = 0
/** What waits until the window draws. */
const frames = new Map<number, () => void>()
/** Where the pointer is. The cross of a card shows only while it is on that card, in the place of the time. */
let pointer = { x: -1, y: -1 }
type Point = typeof pointer

/** Each card is as high as this, one below the other, and its cross stands at the end of it. */
const [WIDE, HIGH, CROSS] = [300, 60, 20]
const rows = () => [...document.querySelectorAll('li')]
function standsAt(element: Element): DOMRect {
  const row = element.closest('li')
  const top = row ? rows().indexOf(row) * HIGH : 0
  return element.matches('[aria-label^="Take "]')
    ? new DOMRect(WIDE - CROSS, top, CROSS, CROSS)
    : new DOMRect(0, top, WIDE, HIGH)
}
function thereIs({ x, y }: Point): Element {
  const at = (point: Point) => rows()[Math.floor(point.y / HIGH)]
  const row = at({ x, y })
  const cross = row === at(pointer) ? row?.querySelector('[aria-label^="Take "]') : null
  if (cross && x >= WIDE - CROSS && y < standsAt(cross).bottom) return cross
  return row?.querySelector('[data-card]') ?? document.body
}

const load = async () => ({
  ...(await import('../src/renderer/board/BoardPage.tsx')),
  ...(await import('../src/renderer/board/SideList.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

const itsOwn = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect') as PropertyDescriptor
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  app = await load()
  Element.prototype.getBoundingClientRect = function () {
    return standsAt(this)
  }
  document.elementFromPoint = (x, y) => thereIs({ x, y })
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  let asked = 0
  vi.stubGlobal('requestAnimationFrame', (then: () => void) => {
    frames.set(++asked, then)
    return asked
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id))
}, 60_000)
afterAll(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', itsOwn)
  Reflect.deleteProperty(document, 'elementFromPoint')
  vi.restoreAllMocks()
})

const unmounts: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  ;[clock, pointer] = [10_000, { x: -1, y: -1 }]
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  frames.clear()
  vi.useRealTimers()
})

/** So much time goes by in a window that has nothing else to do. */
function goes(ms: number): void {
  for (let gone = 0; gone < ms; gone += 10) {
    clock += 10
    vi.advanceTimersByTime(10)
    const now = [...frames.values()]
    frames.clear()
    for (const then of now) then()
  }
}
/** Long enough to see what stands there. */
const seen = () => goes(MEANT_MS + 100)

const tell = (name: string, on: Element, detail: number) => {
  const event = new MouseEvent(name, { bubbles: true, cancelable: true, detail })
  // Chrome counts the time of an event like the clock of the window, which jsdom does not.
  Object.defineProperty(event, 'timeStamp', { value: clock })
  on.dispatchEvent(event)
}
/** The pointer goes to a place, or stays there, and presses what is there then. */
async function press(point: Point) {
  pointer = point
  const on = thereIs(point)
  tell('pointerdown', on, 1)
  await act(async () => tell('click', on, 1))
}
const crossOf = (title: string) => {
  const cross = document.querySelector(`[aria-label="Take ${title} out of “Needs you”"]`)
  if (!cross) throw new Error(`"${title}" cannot be taken out`)
  return cross
}
/** Where the cross of a card stands now. */
const placeOf = (title: string): Point => {
  const { x, y } = standsAt(crossOf(title))
  return { x: x + CROSS / 2, y: y + CROSS / 2 }
}

const ends = (title: string, hours: number, asks = 'Which one?') => task(title, asking(asks, NOW - hours * HOUR))
const [first, second, third] = [ends('First', 1), ends('Second', 2), ends('Third', 3)] as [Task, Task, Task]

const PLACES = {
  'on the Board': () => app.BoardPage,
  'in the list beside the chat of Vecdo Bot': () => app.SideList,
}

describe.each(Object.keys(PLACES) as (keyof typeof PLACES)[])('%s', (where) => {
  /** These tasks there, and which of them the user took out. */
  async function open(...tasks: Task[]) {
    const out: string[] = []
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    unmounts.push(() => act(() => root.unmount()))
    const shows = (...now: Task[]) => {
      const props = {
        ...{ data: dataOf(now), tasks: now, goals: [], aside: [], left: [], taskActions: () => [] },
        ...{ onOpen: () => {}, onOpenStep: () => {}, onNew: () => {} },
        onPutAway: (chatId: string, at: number) => void out.push(`${chatId} ${(NOW - at) / HOUR}`),
      }
      return act(async () => root.render(createElement(PLACES[where](), props)))
    }
    await shows(...tasks)
    return { out, shows }
  }

  test('a question that comes in over the others is not taken out by a press that was meant for the one before', async () => {
    const { out, shows } = await open(first, second)
    seen()
    const [upper, lower] = [placeOf('First'), placeOf('Second')]
    pointer = upper
    await shows(ends('New', 0), first, second)
    expect(placeOf('New')).toEqual(upper)
    await press(upper)
    // Nor is the one that stands a place lower now for a press on what stood there.
    await press(lower)
    expect(out).toEqual([])
    goes(MEANT_MS - 150)
    await press(upper)
    expect(out).toEqual([])
    seen()
    await press(upper)
    expect(out).toEqual(['c-New 0'])
  })

  test('the next one comes to the place of the one that was taken out, and is one to look at first', async () => {
    const { out, shows } = await open(first, second, third)
    seen()
    const place = placeOf('First')
    await press(place)
    await shows(second, third)
    goes(100)
    await press(place)
    expect(out).toEqual(['c-First 1'])
    seen()
    await press(place)
    expect(out).toEqual(['c-First 1', 'c-Second 2'])
  })

  test('the cross shows only when the pointer comes, and whoever goes to a card that stands still need not wait', async () => {
    const { out } = await open(first, second)
    seen()
    expect(thereIs(placeOf('Second'))).not.toBe(crossOf('Second'))
    await press(placeOf('Second'))
    // From there at once to the one above, whose cross shows only now.
    await press(placeOf('First'))
    expect(out).toEqual(['c-Second 2', 'c-First 1'])
  })

  test('a task that asks something else now, in the same place, is one to read again, also for the keys', async () => {
    const { out, shows } = await open(first, second)
    seen()
    const place = placeOf('First')
    await shows(ends('First', 0.5, 'And which colour?'), second)
    expect(placeOf('First')).toEqual(place)
    await press(place)
    // A press of the keys has no place: it is for what has the focus.
    await act(async () => tell('click', crossOf('First'), 0))
    expect(out).toEqual([])
    // The one below it says what it said.
    await act(async () => tell('click', crossOf('Second'), 0))
    expect(out).toEqual(['c-Second 2'])
    seen()
    await press(place)
    expect(out).toEqual(['c-Second 2', 'c-First 0.5'])
  })
})
