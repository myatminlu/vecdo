// @vitest-environment jsdom
import type { Chat, Decision } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { cursorPoint, gazeTo } from '../src/renderer/bot/gaze.ts'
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
let Perch: typeof import('../src/renderer/bot/Perch.tsx')['Perch']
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
  ;({ Perch } = await import('../src/renderer/bot/Perch.tsx'))
}, 60_000)

beforeEach(() => void vi.useFakeTimers())
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.useRealTimers()
  moved.length = 0
  localStorage.clear()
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
  expect(svg.dataset.play).toBe('laughs')
  expect(moved).toEqual(['rock'])
  // A permission that comes in ends the laugh at once.
  show('serious')
  expect(svg.dataset.play).toBeUndefined()
  moved.length = 0
  wait(60_000)
  expect(moved).toEqual([])
  click()
  expect(svg.dataset.play).toBeUndefined()
  expect(new Set(moved)).toEqual(new Set(['lid']))
})

/** What it does while nobody clicks it, second by second, because each step begins the clock of the next. */
function leftAlone(svg: SVGSVGElement) {
  const does = [svg.dataset.play]
  for (let seconds = 0; seconds < 12; seconds++) {
    wait(1000)
    if (does.at(-1) !== svg.dataset.play) does.push(svg.dataset.play)
  }
  return does
}

test('clicked too often it sulks, then it is angry and in the end it cries, and left alone it calms down', () => {
  const { svg, show, click } = draw('quiet')
  const clicked = (times: number) => {
    for (let at = 0; at < times; at++) click()
    return svg.dataset.play
  }
  expect(clicked(4)).toBe('laughs')
  expect(clicked(1)).toBe('sulks')
  expect(clicked(3)).toBe('sulks')
  expect(clicked(1)).toBe('angry')
  expect(leftAlone(svg)).toEqual(['angry', 'sulks', 'peeks', undefined])
  // Only who goes on while it is angry makes it cry.
  expect(clicked(14)).toBe('angry')
  expect(clicked(1)).toBe('cries')
  expect(clicked(5)).toBe('cries')
  expect(leftAlone(svg)).toEqual(['cries', 'sulks', 'peeks', undefined])
  // It has forgotten all of it, and clicks with a rest between them never are too many.
  for (let at = 0; at < 12; at++) {
    expect(clicked(1)).toBe('laughs')
    wait(1400)
  }
  // Over a permission it is never angry and never cries, so that nobody answers one because of that.
  expect(clicked(15)).toBe('cries')
  show('serious')
  expect(svg.dataset.play).toBeUndefined()
  expect(clicked(20)).toBeUndefined()
  // Asleep it does not laugh.
  show('asleep')
  expect(clicked(1)).toBe('peeks')
})

test('it turns its face away from the pointer, and not to and fro while it sulks', () => {
  const { svg } = draw('quiet')
  // All of it is at 0 here.
  const clickAt = (clientX: number) =>
    act(() => void svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX })))
  for (let at = 0; at < 5; at++) clickAt(-9)
  expect(svg.dataset).toMatchObject({ play: 'sulks', turn: 'right' })
  clickAt(9)
  expect(svg.dataset).toMatchObject({ play: 'sulks', turn: 'right' })
  expect(leftAlone(svg)).toEqual(['sulks', 'peeks', undefined])
  for (let at = 0; at < 5; at++) clickAt(9)
  expect(svg.dataset).toMatchObject({ play: 'sulks', turn: 'left' })
})

const point = (clientX: number) => act(() => void window.dispatchEvent(new MouseEvent('pointermove', { clientX })))

test('it looks at the pointer in the whole window and at the last letter, but not over a permission', () => {
  const { svg, show } = draw('quiet')
  const eyes = () => svg.style.getPropertyValue('--look-x')
  // It stands at 0 here.
  point(60)
  expect(eyes()).toBe('3px')
  show('quiet', { looksAt: { x: -60, y: 0 } })
  expect(eyes()).toBe('-3px')
  expect(svg.dataset.listening).toBeDefined()
  show('quiet')
  expect(eyes()).toBe('')
  expect(svg.dataset.listening).toBeUndefined()
  // The pointer leaves the window.
  point(60)
  act(() => void document.documentElement.dispatchEvent(new MouseEvent('pointerleave')))
  expect(eyes()).toBe('')
  point(60)
  show('serious')
  expect(eyes()).toBe('')
  point(60)
  expect(eyes()).toBe('')
})

test('its eyes go to the side of a point, from afar no further than they can', () => {
  expect(gazeTo(0, 0)).toEqual({ x: 0, y: 0 })
  expect(gazeTo(-60, 0)).toEqual({ x: -3, y: 0 })
  expect(gazeTo(0, 40)).toEqual({ x: 0, y: 2 })
  expect(gazeTo(90_000, 0)).toEqual({ x: 6, y: 0 })
})

test('the last letter is where the cursor is, and an empty line has a place too', () => {
  const box = document.createElement('div')
  box.tabIndex = 0
  box.textContent = 'ဆိုင်'
  document.body.append(box)
  unmounts.push(() => box.remove())
  expect(cursorPoint()).toBeNull()
  box.focus()
  document.getSelection()?.collapse(box.firstChild, 5)
  const letters = (...rects: Partial<DOMRect>[]) => {
    Range.prototype.getClientRects = () => rects as unknown as DOMRectList
  }
  unmounts.push(() => Reflect.deleteProperty(Range.prototype, 'getClientRects'))
  letters({ right: 9, top: 0, bottom: 10 }, { right: 40, top: 10, bottom: 30 })
  expect(cursorPoint()).toEqual({ x: 40, y: 20 })
  letters()
  box.getBoundingClientRect = () => ({ left: 5, bottom: 50 }) as DOMRect
  expect(cursorPoint()).toEqual({ x: 5, y: 50 })
})

test('a click on it leaves the keys in the message that the user writes', () => {
  const { svg } = draw('quiet')
  // Else the button takes them, and a space or Enter makes it laugh again.
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  act(() => void svg.dispatchEvent(press))
  expect(press.defaultPrevented).toBe(true)
})

/** Its character on a box that leaves it 200 pixels to be dragged along. */
function sitting() {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const unmount = () => act(() => root.unmount())
  unmounts.push(unmount, () => holder.remove())
  const show = (hides: boolean, middle = false) => {
    const children = createElement(Character, { mood: 'quiet', size: 52, playful: true })
    act(() => root.render(createElement(Perch, { hides, middle, children })))
  }
  show(false)
  const button = holder.querySelector('button') as HTMLButtonElement
  const seat = button.parentElement as HTMLElement
  Object.defineProperty(seat, 'offsetWidth', { value: 52 })
  Object.defineProperty(seat.parentElement, 'clientWidth', { value: 252 })
  const send = (to: EventTarget, type: string, clientX: number) =>
    act(() => void to.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX })))
  return {
    ...{ seat, show, unmount },
    place: () => seat.style.getPropertyValue('--place'),
    plays: () => holder.querySelector('svg')?.dataset.play,
    /** Presses it, moves the pointer from one place to the next and lets it go, which the browser takes for a click. */
    drag: (...along: number[]) => {
      send(button, 'pointerdown', 0)
      for (const x of along) send(window, 'pointermove', x)
      const { held } = seat.dataset
      send(window, 'pointerup', along.at(-1) ?? 0)
      send(button, 'click', along.at(-1) ?? 0)
      wait(1)
      return held
    },
  }
}

test('on the message box it is dragged to either side and stays there, and a drag is no click on it', () => {
  const first = sitting()
  expect(first.place()).toBe('1')
  expect(first.drag(-20, -50)).toBe('true')
  expect(first.place()).toBe('0.75')
  expect(first.plays()).toBeUndefined()
  expect(first.seat.dataset.held).toBeUndefined()
  expect(document.body.dataset.dragging).toBeUndefined()
  // Not over the ends of the box.
  first.drag(-900)
  expect(first.place()).toBe('0')
  first.drag(900)
  expect(first.place()).toBe('1')
  first.drag(-60)
  first.unmount()
  const again = sitting()
  expect(again.place()).toBe('0.7')
  // A hand that shakes a little still clicks it.
  expect(again.drag(2, -3)).toBeUndefined()
  expect(again.place()).toBe('0.7')
  expect(again.plays()).toBe('laughs')
  again.show(true)
  expect(again.seat.dataset.hides).toBe('true')
  localStorage.setItem('vecdo.botPlace', 'x')
  again.unmount()
  expect(sitting().place()).toBe('1')
})

test('on the message box it gives way to a button in the middle, and only where it would sit under that', () => {
  const { seat, show, drag, place } = sitting()
  show(false, true)
  expect([place(), seat.dataset.hides]).toEqual(['1', undefined])
  // While the user drags it they see it all the same.
  expect(drag(-100)).toBe('true')
  expect([place(), seat.dataset.hides]).toEqual(['0.5', 'true'])
  show(false)
  expect(seat.dataset.hides).toBeUndefined()
  show(false, true)
  drag(-60)
  expect([place(), seat.dataset.hides]).toEqual(['0.2', undefined])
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
  point(60)
  wait(20_000)
  expect(moved).toEqual([])
  expect(svg.dataset.light).toBeUndefined()
  expect(svg.style.getPropertyValue('--look-x')).toBe('')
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

test('the pointer wakes it, and when it does not move any more it falls asleep again', () => {
  const { says, now } = live(createElement(mood.BotCharacter, { size: 112, wakes: true }))
  says('quiet', 'finished')
  wait(SLEEPS_MS)
  expect(now()).toBe('asleep')
  point(60)
  expect(now()).toBe('quiet')
  wait(mood.HERE_MS - 1)
  point(70)
  wait(mood.HERE_MS - 1)
  expect(now()).toBe('quiet')
  wait(1)
  expect(now()).toBe('asleep')
})

test('as an icon it says in words how it is only where nothing beside it does, and there it has its sign', () => {
  const title = live(createElement(BotIcon, { words: 'No Claude account is ticked for it.' }))
  title.says('problem', 'finished')
  const named = title.holder.querySelector('[role="img"]')
  expect(named?.getAttribute('aria-label')).toBe('No Claude account is ticked for it.')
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
