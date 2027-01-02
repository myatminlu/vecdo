// @vitest-environment jsdom
import type { ComputerLook, ComputerMoment, ComputerNow } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { ComputerCharts } from '../src/renderer/bot/ComputerCharts.tsx'
import {
  agoText,
  axisOf,
  drawn,
  GRAPHICS,
  MEMORY,
  nearest,
  PROCESSORS,
  processorWords,
  sharesOf,
  spanOf,
  stepBy,
} from '../src/renderer/bot/charts.ts'

// The charts of the tab Computer, as the owner chose on 2027-01-02: what they draw, what their cards say where the user
// looks, and that what nobody measured is never drawn as nothing.

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const GB = 1024 ** 3
const AT = 1_000_000_000
/** A moment so many seconds ago. */
const was = (ago: number, more: Partial<ComputerMoment> = {}): ComputerMoment => ({
  ...{ at: AT - ago * 1000, user: 40, system: 10, memory: 24 * GB, graphics: 30 },
  ...more,
})
const NOW: ComputerNow = {
  ...{ at: AT, system: 'macos', cpu: { cores: 8, busy: 50, user: 40, name: 'Apple M5 Pro', load: 4 } },
  memory: { total: 48 * GB, used: 24 * GB, swapped: 0, short: false },
  ...{ disk: { total: 1000e9, free: 400e9 }, heat: { level: 'warm', celsius: null }, graphics: 30 },
  history: [was(30, { user: 10, system: 5, memory: 12 * GB, graphics: 0 }), was(15, { user: 20 }), was(0)],
}
const LOOK: ComputerLook = {
  ...{ ...NOW, tookMs: 100, upMs: 60_000, battery: { percent: 20, plugged: false }, online: true, graphics: 30 },
  ...{ holds: { tasks: 6 * GB, others: 10 * GB }, tasks: [], apps: [], left: [], simulators: [] },
  docker: { memory: 4 * GB, containers: [] },
}

test('all charts go as far back as something was measured, between half a minute and ten', () => {
  expect(spanOf([])).toBe(30_000)
  expect(spanOf([was(0)])).toBe(30_000)
  expect(spanOf([was(12), was(0)])).toBe(30_000)
  expect(spanOf([was(200), was(0)])).toBe(200_000)
  expect(spanOf([was(5000), was(0)])).toBe(600_000)
})

test('what stands on each other adds up, from the lowest to the highest', () => {
  const chart = drawn([was(30, { user: 10, system: 5 }), was(15, { user: 20, system: 10 }), was(0)], PROCESSORS, 100)
  expect(chart?.marks).toEqual([
    { x: 0, ago: 30_000, values: [5, 10] },
    { x: 0.5, ago: 15_000, values: [10, 20] },
    { x: 1, ago: 0, values: [10, 40] },
  ])
  expect(chart?.shapes).toEqual([
    {
      ...{ line: 'M0.0 95.00L500.0 90.00L1000.0 90.00', end: 90 },
      area: 'M0.0 95.00L500.0 90.00L1000.0 90.00V100H0.0Z',
    },
    {
      ...{ line: 'M0.0 85.00L500.0 70.00L1000.0 50.00', end: 50 },
      area: 'M0.0 85.00L500.0 70.00L1000.0 50.00V100H0.0Z',
    },
  ])
  // More than all of it, which no system should say, does not leave the chart.
  expect(drawn([was(0, { user: 90, system: 30 })], PROCESSORS, 100)?.shapes.map(({ end }) => end)).toEqual([70, 0])
  expect(drawn([was(0, { memory: 12 * GB })], MEMORY, 48 * GB)?.shapes[0]?.end).toBe(75)
})

test('no line joins moments between which nobody measured, and one alone is a dot', () => {
  const lineOf = (history: ComputerMoment[]) => drawn(history, MEMORY, 48 * GB)?.shapes[0]
  // 45 s are as far apart as two that belong together.
  const joined = lineOf([was(600), was(555), was(510)])
  expect(joined?.line.match(/M/g)).toHaveLength(1)
  const apart = lineOf([was(600), was(585), was(300), was(15), was(0)])
  expect(apart?.line).toBe('M0.0 50.00L25.0 50.00M500.0 50.00l0 0M975.0 50.00L1000.0 50.00')
  // Below a dot nothing is filled.
  expect(apart?.area).toBe('M0.0 50.00L25.0 50.00V100H0.0ZM975.0 50.00L1000.0 50.00V100H975.0Z')
  expect(lineOf([was(0)])).toEqual({ line: 'M1000.0 50.00l0 0', area: '', end: 50 })
})

test('what the system did not say has no place in a chart, and older moments than ten minutes neither', () => {
  const some = drawn([was(30, { graphics: null }), was(15), was(0, { graphics: null })], GRAPHICS, 100)
  // It stands where it was measured, in the same minutes as all others.
  expect(some?.marks).toEqual([{ x: 0.5, ago: 15_000, values: [30] }])
  expect(drawn([was(15, { graphics: null }), was(0, { graphics: null })], GRAPHICS, 100)).toBeNull()
  expect(drawn([], PROCESSORS, 100)).toBeNull()
  expect(drawn([was(700), was(600), was(0)], MEMORY, 48 * GB)?.marks.map(({ ago }) => ago)).toEqual([600_000, 0])
})

test('where the user looks, by the pointer or with the keys, is a moment that was measured', () => {
  const marks = drawn([was(600), was(300), was(0)], MEMORY, GB)?.marks ?? []
  expect([-1, 0, 0.2, 0.26, 0.74, 0.76, 2].map((x) => nearest(marks, x))).toEqual([0, 0, 0, 1, 1, 2, 2])
  const keys = ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'Home', 'End', 'Tab', 'a']
  expect(keys.map((key) => stepBy(key, 1, 4))).toEqual([0, 0, 2, 2, 0, 3, null, null])
  expect([stepBy('ArrowLeft', 0, 4), stepBy('ArrowRight', 3, 4)]).toEqual([0, 3])
  expect([0, 400, 40_000, 60_000, 130_000].map(agoText)).toEqual([
    ...['Now', 'Now', '40 s ago', '1 min ago', '2 min 10 s ago'],
  ])
  expect([30_000, 75_000, 200_000, 600_000].map(axisOf)).toEqual([
    ['30 s ago', 'now'],
    ['1 min 15 s ago', 'now'],
    ['3 min ago', 'now'],
    ['10 min ago', '5 min', 'now'],
  ])
})

test('the numbers beside the chart of the processors add up to all of them', () => {
  const words = (busy: number, user?: number) =>
    processorWords({ cores: 8, load: null, busy, ...(user === undefined ? {} : { user }) }).map(
      ({ name, value }) => `${name} ${value}`,
    )
  expect(words(46.6, 39.4)).toEqual(['Available 53.4%', 'User 39.4%', 'System 7.2%'])
  // Rounded one by one they would be 99.9.
  expect(words(66.68, 33.34)).toEqual(['Available 33.4%', 'User 33.3%', 'System 33.3%'])
  expect(words(100, 33.35).at(0)).toBe('Available 0.0%')
  expect(words(0, 0)).toEqual(['Available 100.0%', 'User 0.0%', 'System 0.0%'])
  // An older engine does not say who keeps them busy.
  expect(words(12.34)).toEqual(['Available 87.7%', 'Busy 12.3%'])
})

test('who holds the memory adds up to what is used, and what nobody holds is of the system', () => {
  const of = (more: Partial<ComputerLook>) =>
    sharesOf({ ...LOOK, ...more })?.map(({ name, bytes }) => [name, Math.round((bytes / GB) * 10) / 10])
  expect(of({})).toEqual([
    ['Tasks', 6],
    ['Other apps', 6],
    ['Docker', 4],
    ['System', 8],
  ])
  // Programs share some of it, so together they may hold more than what is used: then these are their shares of that.
  expect(of({ holds: { tasks: 20 * GB, others: 28 * GB } })).toEqual([
    ['Tasks', 10],
    ['Other apps', 12],
    ['Docker', 2],
  ])
  // Windows says no folder of a program, so nobody knows which are of tasks.
  expect(of({ holds: { tasks: null, others: 10 * GB }, docker: { memory: null, containers: null } })).toEqual([
    ['Programs', 10],
    ['System', 14],
  ])
  // What Docker takes is never more than what there is beside the tasks, and next to nothing has no place.
  expect(of({ holds: { tasks: 0.1 * GB, others: 3 * GB } })).toEqual([
    ['Docker', 3],
    ['System', 20.9],
  ])
  expect([of({ holds: null }), of({ memory: { ...LOOK.memory, used: null } })]).toEqual([undefined, undefined])
  const { holds: _, ...older } = LOOK
  expect(sharesOf(older)).toBeNull()
})

/** The cards on a page. */
function shown(now: ComputerNow, look: ComputerLook | null = null) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const draw = (now: ComputerNow, look: ComputerLook | null) =>
    act(() => root.render(createElement(ComputerCharts, { now, look })))
  draw(now, look)
  const card = (name: string) => holder.querySelector<HTMLElement>(`section[aria-label="${name}"]`)
  const chartOf = (name: string) => {
    const found = card(name)?.querySelector<HTMLElement>('[role="slider"]')
    if (!found) throw new Error(`There is no chart of "${name}"`)
    found.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect
    return found
  }
  const send = (to: HTMLElement, event: Event) => {
    act(() => void to.dispatchEvent(event))
    return event
  }
  return {
    ...{ holder, draw, card, chartOf },
    words: () => [...holder.querySelectorAll('section')].map(({ textContent }) => textContent),
    /** What a card says, and how far from the left its line is where the user looks. */
    says: (name: string) => {
      const line = card(name)?.querySelector<HTMLElement>('[class*="_cross_"]')
      return [card(name)?.textContent, line?.style.left ?? null]
    },
    point: (to: HTMLElement, clientX: number) =>
      send(to, new MouseEvent('pointermove', { clientX, bubbles: true }) as PointerEvent),
    leave: (from: HTMLElement) =>
      send(from, new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })),
    press: (to: HTMLElement, key: string) =>
      send(to, new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })),
  }
}

test('a card says how much it was where the pointer is, and how long ago, instead of what is now', () => {
  const swapped = { memory: { ...NOW.memory, swapped: 2 * GB } }
  const { chartOf, says, point, leave, draw } = shown({ ...NOW, ...swapped }, { ...LOOK, ...swapped })
  const plot = chartOf('Processors')
  const now = ['Apple M5 Pro8 cores · load 430 s agonowAvailable50.0%User40.0%System10.0%', null]
  expect(says('Processors')).toEqual(now)
  point(plot, 205)
  expect(says('Processors')).toEqual(['Apple M5 Pro15 s ago30 s agonowAvailable70.0%User20.0%System10.0%', '50%'])
  expect(plot.getAttribute('aria-valuetext')).toBe('15 s ago: User 20.0%, System 10.0%')
  // What goes on meanwhile is another moment, so it says anew how long ago the one is at which they look.
  const later = { ...NOW, at: AT + 15_000, history: [...(NOW.history ?? []), was(-15, { user: 1, system: 2 })] }
  draw(later, null)
  expect(says('Processors')[0]).toBe('Apple M5 Pro15 s ago45 s agonowAvailable50.0%User40.0%System10.0%')
  draw({ ...NOW, ...swapped }, { ...LOOK, ...swapped })
  point(plot, 299)
  expect(says('Processors')).toEqual(['Apple M5 ProNow30 s agonowAvailable50.0%User40.0%System10.0%', '100%'])
  leave(plot)
  expect(says('Processors')).toEqual(now)

  // What had to go to the disk is known only of now. Who holds the memory is too, but stands beside the chart.
  const held = 'Tasks 6 GBOther apps 6 GBDocker 4 GBSystem 8 GB'
  expect(says('Memory')).toEqual([`Memoryswap 2 GB24 GB of 48 GB${held}`, null])
  point(chartOf('Memory'), 100)
  expect(says('Memory')).toEqual([`Memory12 GB 30 s ago${held}`, '0%'])
  // The others say what is now meanwhile.
  expect([says('Processors'), says('Graphics')]).toEqual([now, ['Graphics30%', null]])
  leave(chartOf('Memory'))
  point(chartOf('Graphics'), 100)
  expect(says('Graphics')).toEqual(['Graphics0% 30 s ago', '0%'])
})

test('with the keys alone each moment can be read, and Escape is for the chart only while it shows one', () => {
  const { chartOf, says: saysOf, press } = shown(NOW, LOOK)
  const of = (ago: string, left: string, user: string, system: string) =>
    `Apple M5 Pro${ago}30 s agonowAvailable${left}User${user}System${system}`
  const heard = vi.fn()
  const hear = ({ key }: KeyboardEvent) => heard(key)
  document.body.addEventListener('keydown', hear)
  unmounts.push(() => document.body.removeEventListener('keydown', hear))
  const plot = chartOf('Processors')
  const says = () => plot.getAttribute('aria-valuetext')
  expect([plot.tabIndex, plot.getAttribute('aria-label')]).toEqual([0, 'How busy the processors were'])
  expect(['min', 'max', 'now'].map((of) => plot.getAttribute(`aria-value${of}`))).toEqual(['0', '2', '2'])
  // It shows one as soon as it has the keys.
  act(() => plot.focus())
  expect(saysOf('Processors')).toEqual([of('Now', '50.0%', '40.0%', '10.0%'), '100%'])
  expect(press(plot, 'ArrowLeft').defaultPrevented).toBe(true)
  expect([says(), plot.getAttribute('aria-valuenow')]).toEqual(['15 s ago: User 20.0%, System 10.0%', '1'])
  expect(saysOf('Processors')).toEqual([of('15 s ago', '70.0%', '20.0%', '10.0%'), '50%'])
  press(plot, 'Home')
  press(plot, 'ArrowLeft')
  expect(says()).toBe('30 s ago: User 10.0%, System 5.0%')
  press(plot, 'End')
  expect(says()).toBe('Now: User 40.0%, System 10.0%')
  // All other keys stay what they are in the window.
  expect(press(plot, 'Tab').defaultPrevented).toBe(false)
  // The window hears the second one, which there leads back to the chat.
  heard.mockClear()
  press(plot, 'Escape')
  expect([saysOf('Processors')[1], heard.mock.calls]).toEqual([null, []])
  press(plot, 'Escape')
  expect(heard.mock.calls).toEqual([['Escape']])
  press(plot, 'ArrowRight')
  expect(saysOf('Processors')[1]).toBe('100%')
  act(() => plot.blur())
  expect(saysOf('Processors')).toEqual([of('8 cores · load 4', '50.0%', '40.0%', '10.0%'), null])
})

test('only what the system says has a card, and what takes a look has its place before that came', () => {
  const { draw, words, card } = shown(NOW)
  const processors = 'Apple M5 Pro8 cores · load 430 s agonowAvailable50.0%User40.0%System10.0%'
  expect(words()).toEqual([
    ...[processors, 'Memory24 GB of 48 GB', 'Graphics30%', '400 GB freeDisk · 60% full'],
    ...['WarmHeat · full speed', '…Battery'],
  ])
  // Who holds the memory comes with the look, and the chart has its size before that.
  expect(card('Memory')?.querySelector('[class*="_holders_"]')?.childElementCount).toBe(0)
  draw(NOW, LOOK)
  expect(words().slice(1)).toEqual([
    ...['Memory24 GB of 48 GBTasks 6 GBOther apps 6 GBDocker 4 GBSystem 8 GB', 'Graphics30%'],
    ...['400 GB freeDisk · 60% full', 'WarmHeat · full speed', '20%Battery · unplugged'],
  ])
  // One bar as high as the chart: what is free at the top, then who holds the rest, as they stand beside it.
  const bar = [...(card('Memory')?.querySelectorAll<HTMLElement>('[class*="_bar_"] span') ?? [])]
  expect(bar.map(({ title, style }) => `${title} ${Math.round(Number(style.flexGrow) * 48)}`)).toEqual([
    ...['Free 24', 'Tasks 6', 'Other apps 6', 'Docker 4', 'System 8'],
  ])
  // What needs a look has the colour of that, and how warm it is stands there in four steps.
  const tones = () => ['Disk', 'Heat', 'Battery'].map((of) => card(of)?.dataset.tone)
  expect([tones(), card('Heat')?.querySelectorAll('[data-on]').length]).toEqual([[undefined, undefined, 'warn'], 2])
  const hot: ComputerNow = { ...NOW, disk: { total: 1000e9, free: 1e9 }, heat: { level: 'critical', celsius: null } }
  draw(hot, { ...LOOK, battery: { percent: 20, plugged: true } })
  expect([tones(), card('Heat')?.querySelectorAll('[data-on]').length]).toEqual([['bad', 'bad', undefined], 4])
  expect(card('Battery')?.textContent).toBe('20%Battery · plugged in')

  const nothing = { ...NOW, disk: null, heat: null, graphics: null }
  draw(nothing, { ...LOOK, ...nothing, battery: null, holds: null })
  expect(words()).toEqual([processors, 'Memory24 GB of 48 GB'])
  // Where nobody knows who holds the memory, the chart has all of the card.
  expect(card('Memory')?.querySelector('[class*="_holders_"]')).toBeNull()
  draw({ ...nothing, memory: { ...NOW.memory, used: null } }, null)
  expect([words()[1], card('Memory')?.querySelector('svg')]).toEqual(['Memory– not known, of 48 GB', null])
})

test('of an older engine there are the numbers of now, and no chart that would say that nothing was', () => {
  const { history: _, graphics: __, ...older } = NOW
  const cpu = { cores: 8, busy: 50, load: null }
  const { draw, words, holder } = shown({ ...older, cpu })
  expect(words().slice(0, 3)).toEqual([
    ...['Processors8 coresAvailable50.0%Busy50.0%', 'Memory24 GB of 48 GB', 'Graphics…'],
  ])
  // It says how busy the graphics processor is only with the look.
  const { history: ___, holds: ____, ...look } = LOOK
  draw({ ...older, cpu }, { ...look, graphics: 7 })
  expect(words()[2]).toBe('Graphics7%')
  draw({ ...older, cpu }, { ...look, graphics: null })
  expect(words().some((one) => one?.startsWith('Graphics'))).toBe(false)
  expect(holder.querySelectorAll('[role="slider"], svg path')).toHaveLength(0)
})

test('a chart of which nothing was measured lately is empty, and one moment alone can be read', () => {
  const unsaid = [was(15, { graphics: null }), was(0, { graphics: null })]
  const { card, chartOf, draw } = shown({ ...NOW, history: unsaid })
  expect(card('Graphics')?.querySelectorAll('[role="slider"], path')).toHaveLength(0)
  expect(chartOf('Processors').getAttribute('aria-valuemax')).toBe('1')
  draw({ ...NOW, history: [was(0)] }, null)
  expect(chartOf('Graphics').getAttribute('aria-valuetext')).toBe('Now: Graphics 30%')
  expect(chartOf('Graphics').querySelector('path:last-child')?.getAttribute('d')).toBe('M1000.0 70.00l0 0')
})
