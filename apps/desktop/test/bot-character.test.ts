// @vitest-environment jsdom
import type { Decision } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { GLAD_MS, justFinished, type Moment, type Mood, moodOf, SLEEPS_MS } from '../src/renderer/bot/mood.ts'

// The character of Vecdo Bot: which mood it shows for what the engine says, and when it moves.

const NOW = 1_000_000_000
const moment = (more: Partial<Moment>): Moment => ({
  ...{ look: 'quiet', asks: [], finishedAt: null, quietSince: null, now: NOW },
  ...more,
})
const asks = (...categories: string[]) => categories.map((category) => ({ category }) as Pick<Decision, 'category'>)

test('its mood is what the engine says', () => {
  expect(moodOf(moment({ look: 'off' }))).toBe('asleep')
  expect(moodOf(moment({ look: 'stopped' }))).toBe('down')
  expect(moodOf(moment({ look: 'problem' }))).toBe('down')
  expect(moodOf(moment({ look: 'working' }))).toBe('working')
  expect(moodOf(moment({ look: 'quiet' }))).toBe('quiet')
  expect(moodOf(moment({ quietSince: NOW - SLEEPS_MS + 1 }))).toBe('quiet')
  expect(moodOf(moment({ quietSince: NOW - SLEEPS_MS }))).toBe('asleep')
})

test('a permission is serious, also beside a question and of a kind that the app does not know', () => {
  expect(moodOf(moment({ look: 'asking', asks: asks('question', 'signIn') }))).toBe('asking')
  for (const category of ['push', 'publish', 'deploy', 'data', 'history', 'secret', 'tool', 'spend', 'guard', 'new'])
    expect(moodOf(moment({ look: 'asking', asks: asks('question', category) })), category).toBe('serious')
})

test('it is glad for a moment, and never over a question or a stop', () => {
  const finishedAt = NOW - 1
  expect(moodOf(moment({ finishedAt }))).toBe('done')
  // The bot wakes at once when a task finishes.
  expect(moodOf(moment({ look: 'working', finishedAt }))).toBe('done')
  expect(moodOf(moment({ finishedAt: NOW - GLAD_MS }))).toBe('quiet')
  expect(moodOf(moment({ look: 'asking', asks: asks('data'), finishedAt }))).toBe('serious')
  expect(moodOf(moment({ look: 'stopped', finishedAt }))).toBe('down')
})

test('only a task of its own that ran and finished is something to be glad of', () => {
  const chat = (status: 'running' | 'finished' | 'failed' | 'stopped', workspaceId = 'led') => [
    { id: 'chat', workspaceId, status },
  ]
  const led = new Set(['led'])
  expect(justFinished(chat('running'), chat('finished'), led)).toBe(true)
  expect(justFinished(chat('running'), chat('failed'), led)).toBe(false)
  expect(justFinished(chat('running'), chat('stopped'), led)).toBe(false)
  expect(justFinished(chat('finished'), chat('finished'), led)).toBe(false)
  expect(justFinished([], chat('finished'), led)).toBe(false)
  expect(justFinished(chat('running', 'mine'), chat('finished', 'mine'), led)).toBe(false)
})

let Character: typeof import('../src/renderer/bot/Character.tsx')['Character']
let shows: (seen: boolean) => void = () => {}
/** The parts that were moved, in order. */
const moved: (string | undefined)[] = []

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  globalThis.IntersectionObserver = class {
    constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
      shows = (seen) => act(() => tell([{ isIntersecting: seen }]))
    }
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver
  Element.prototype.animate = function (this: HTMLElement) {
    moved.push(this.dataset.part)
    return { cancel() {} } as Animation
  }
  ;({ Character } = await import('../src/renderer/bot/Character.tsx'))
}, 60_000)

beforeEach(() => void vi.useFakeTimers())
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.useRealTimers()
  moved.length = 0
  delete document.documentElement.dataset.motion
})

function draw(mood: Mood, more: Partial<Parameters<typeof Character>[0]> = {}) {
  const holder = document.createElement('div')
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const show = (next: Mood, also = {}) =>
    act(() => root.render(createElement(Character, { mood: next, size: 112, playful: true, ...more, ...also })))
  show(mood)
  shows(true)
  const svg = holder.querySelector('svg') as SVGSVGElement
  return { svg, show, click: () => act(() => holder.querySelector('button')?.click()) }
}
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

test('while it works a light runs over the mark, it calms down, and all of it rests where nobody sees it', () => {
  const { svg, show } = draw('working')
  wait(300)
  expect(svg.dataset.light).toBeDefined()
  expect(svg.dataset.calm).toBeUndefined()
  wait(12_000)
  expect(svg.dataset.calm).toBeDefined()
  shows(false)
  expect(svg.dataset.away).toBeDefined()
  expect(svg.dataset.light).toBeUndefined()
  moved.length = 0
  wait(60_000)
  expect(moved).toEqual([])
  show('quiet')
  expect(svg.dataset.calm).toBeUndefined()
})

test('it hops when a task finishes and stands up again after a stop, but not when it is drawn that way', () => {
  const { show } = draw('done')
  expect(moved).toEqual([])
  show('down')
  wait(1000)
  expect(moved).toEqual([])
  show('working')
  wait(1000)
  expect(moved).toEqual(['rock'])
  moved.length = 0
  show('done')
  wait(1000)
  expect(moved).toEqual(['squash', 'rock'])
})

test('it laughs when it is clicked, and keeps a straight face at a permission', () => {
  const { svg, show, click } = draw('quiet')
  click()
  expect(svg.dataset.laughs).toBeDefined()
  expect(moved).toEqual(['rock'])
  // A permission that comes in ends the laugh at once.
  show('serious')
  expect(svg.dataset.laughs).toBeUndefined()
  moved.length = 0
  wait(60_000)
  expect(moved).toEqual([])
  click()
  expect(svg.dataset.laughs).toBeUndefined()
  expect(new Set(moved)).toEqual(new Set(['lid']))
})

test('a task that starts sends a light off, once', () => {
  const { show } = draw('quiet', { starts: 2 })
  wait(1000)
  expect(moved).toEqual([])
  show('quiet', { starts: 3 })
  wait(1000)
  expect(moved).toEqual(['squash', 'spark'])
  show('working', { starts: 3 })
  wait(1000)
  expect(moved).toEqual(['squash', 'spark'])
})

test('nothing moves for those who asked for less motion', () => {
  document.documentElement.dataset.motion = 'less'
  const { svg, show, click } = draw('working')
  wait(20_000)
  show('done')
  click()
  wait(20_000)
  expect(moved).toEqual([])
  expect(svg.dataset.light).toBeUndefined()
})
