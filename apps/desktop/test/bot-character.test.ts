// @vitest-environment jsdom
import type { Chat, Decision } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import {
  changesAt,
  GLAD_MS,
  justFinished,
  type Moment,
  type Mood,
  moodOf,
  SLEEPS_MS,
} from '../src/renderer/bot/mood.ts'
import type { BotLook } from '../src/renderer/bot/plan.ts'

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

test('the clock alone changes its mood when it was glad long enough and when it falls asleep', () => {
  const at = (finishedAt: number | null, quietSince: number | null) => changesAt({ finishedAt, quietSince, now: NOW })
  expect(at(null, null)).toBeNull()
  expect(at(NOW - 1, NOW - 1)).toBe(NOW - 1 + GLAD_MS)
  expect(at(NOW - GLAD_MS, NOW - 1)).toBe(NOW - 1 + SLEEPS_MS)
  expect(at(NOW - GLAD_MS, NOW - SLEEPS_MS)).toBeNull()
})

let Character: typeof import('../src/renderer/bot/Character.tsx')['Character']
let mood: typeof import('../src/renderer/bot/BotMood.tsx')
let BotIcon: typeof import('../src/renderer/bot/BotIcon.tsx')['BotIcon']
/** The parts that were moved, in order. */
const moved: (string | undefined)[] = []

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.animate = function (this: HTMLElement) {
    moved.push(this.dataset.part)
    return { cancel() {} } as Animation
  }
  ;({ Character } = await import('../src/renderer/bot/Character.tsx'))
  mood = await import('../src/renderer/bot/BotMood.tsx')
  ;({ BotIcon } = await import('../src/renderer/bot/BotIcon.tsx'))
}, 60_000)

beforeEach(() => void vi.useFakeTimers())
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.useRealTimers()
  moved.length = 0
  delete document.documentElement.dataset.motion
  Reflect.deleteProperty(document, 'hidden')
})

function draw(mood: Mood, more: Partial<Parameters<typeof Character>[0]> = {}) {
  const holder = document.createElement('div')
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const show = (next: Mood, also = {}) =>
    act(() => root.render(createElement(Character, { mood: next, size: 112, playful: true, ...more, ...also })))
  show(mood)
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
  // The window is behind another one, or minimised.
  Object.defineProperty(document, 'hidden', { configurable: true, value: true })
  const { light } = svg.dataset
  moved.length = 0
  wait(60_000)
  expect(moved).toEqual([])
  expect(svg.dataset.light).toBe(light)
  show('quiet')
  expect(svg.dataset.light).toBeUndefined()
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

/** What is around its character, and how often that was drawn. */
function Window({ count, children }: { count: { drawn: number }; children?: ReactNode }) {
  count.drawn += 1
  return children
}

/** Its character where the app shows it, for what the engine says. */
function live(place: ReactNode) {
  const holder = document.createElement('div')
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const count = { drawn: 0 }
  const says = (look: BotLook, status: Chat['status'], waiting: Partial<Decision>[] = [], used = 0) => {
    const chats = [{ id: 'chat', workspaceId: 'led', status }] as Chat[]
    const bot = { board: { brakes: { tasks: { used, of: 40 } } } }
    const data = { bot, chats, waiting } as unknown as Parameters<typeof mood.BotMood>[0]['data']
    const props = { look, data, led: new Set(['led']), children: createElement(Window, { count }, place) }
    act(() => root.render(createElement(mood.BotMood, props)))
  }
  return { holder, says, now: () => holder.querySelector('svg')?.dataset.mood, count }
}

test('it is glad when a task of its own finished, calms down by itself and falls asleep, without drawing the window', () => {
  const { says, now, count } = live(createElement(mood.BotCharacter, { size: 112 }))
  says('working', 'running')
  expect(now()).toBe('working')
  says('quiet', 'finished')
  expect(now()).toBe('done')
  wait(GLAD_MS)
  expect(now()).toBe('quiet')
  wait(SLEEPS_MS - GLAD_MS)
  expect(now()).toBe('asleep')
  expect(count.drawn).toBe(2)
  // Something to do wakes it, and from then on it is quiet anew.
  says('working', 'running')
  says('quiet', 'stopped')
  wait(SLEEPS_MS - 1)
  expect(now()).toBe('quiet')
})

test('a permission of a task of its own is serious, and what another task asks is not its own', () => {
  const { says, now } = live(createElement(mood.BotCharacter, { size: 112 }))
  const asked = (category: string, chatId = 'chat') => ({ id: category, chatId, category, createdAt: 1 }) as Decision
  says('asking', 'waiting', [asked('question')])
  expect(now()).toBe('asking')
  says('asking', 'waiting', [asked('question'), asked('data')])
  expect(now()).toBe('serious')
  says('asking', 'waiting', [asked('question'), asked('data', 'of the user')])
  expect(now()).toBe('asking')
})

test('while the user writes to it it is awake, and a task that it starts sends a light off', () => {
  const { says, now } = live(createElement(mood.BotCharacter, { size: 112, awake: true }))
  says('quiet', 'finished', [], 4)
  wait(SLEEPS_MS + 1)
  expect(now()).toBe('quiet')
  moved.length = 0
  says('quiet', 'finished', [], 5)
  wait(1000)
  expect(moved).toContain('spark')
})

test('as an icon it says in words how it is only where nothing beside it does, and there it has its sign', () => {
  const title = live(createElement(BotIcon, { words: 'No Claude login is ticked for it.' }))
  title.says('problem', 'finished')
  const named = title.holder.querySelector('[role="img"]')
  expect(named?.getAttribute('aria-label')).toBe('No Claude login is ticked for it.')
  title.says('working', 'running')
  title.says('quiet', 'finished')
  expect(title.holder.querySelector('[role="img"]')?.getAttribute('title')).toBe('One of its tasks has just finished')
  title.says('problem', 'finished')
  const row = live(createElement(BotIcon))
  row.says('problem', 'finished')
  expect(row.holder.querySelector('[role="img"]')).toBeNull()
  const paths = (of: HTMLElement) => of.querySelectorAll('svg path').length
  expect(paths(title.holder)).toBeGreaterThan(paths(row.holder))
})
