// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { drawSeldom } from '../src/renderer/draws.ts'

// Animations that never end are drawn only as often as they change (draws.ts). jsdom has no animations, so these are
// made up; what the window takes with them was measured in the app itself.

/** An animation of CSS that plays, until something stops it, and the times that it was given since. */
class Animation {
  playState = 'running'
  given: number[] = []
  iterations = Number.POSITIVE_INFINITY
  readonly #from = performance.now()
  #stands = 0
  readonly animationName: string
  readonly passed: number
  constructor(animationName: string, passed = 0) {
    this.animationName = animationName
    this.passed = passed
  }
  readonly effect = { getTiming: () => ({ iterations: this.iterations }) }
  get currentTime() {
    return this.playState === 'running' ? this.passed + performance.now() - this.#from : this.#stands
  }
  set currentTime(time: number) {
    this.#stands = time
    this.given.push(time)
  }
  pause() {
    this.#stands = this.currentTime
    this.playState = 'paused'
  }
  play() {
    this.playState = 'running'
  }
}

let stop: () => void
let hidden: boolean
beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  stop = drawSeldom()
})
afterEach(() => {
  stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

/** An element on which `animation` has just begun, with what its CSS says of how often it is drawn. */
function begins(animation: Animation, draws: string, event: Partial<AnimationEvent> = {}) {
  const element = document.body.appendChild(document.createElement('i'))
  element.style.setProperty('--draws', draws)
  Object.assign(element, { getAnimations: () => [animation] })
  const told = new Event('animationstart', { bubbles: true })
  element.dispatchEvent(Object.assign(told, { animationName: animation.animationName, pseudoElement: '', ...event }))
  return animation
}
/** The steps of 120 ms at which an animation was drawn. */
const steps = ({ given }: Animation) => given.map((time) => Math.floor(time / 120))

test('an animation stands still, and is drawn once at each of its steps, at the time that it would have', () => {
  const mark = begins(new Animation('v0'), '0.12s')
  expect(mark.playState).toBe('paused')
  vi.advanceTimersByTime(960)
  expect(steps(mark)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  // In the middle of each step, so that no rounding shows the one before.
  expect(mark.given.every((time) => time % 120 === 60)).toBe(true)
})

test('those that began at different moments step together, and each keeps its own beat', () => {
  const first = begins(new Animation('v0'), '0.12s')
  vi.advanceTimersByTime(290)
  // It has played for a while already, like one that somebody stopped and let go on.
  const second = begins(new Animation('v0', 600), '0.12s')
  const before = vi.getTimerCount()
  const given = first.given.length
  vi.advanceTimersByTime(240)
  expect(steps(first).slice(given)).toEqual([3, 4])
  expect(steps(second)).toEqual([5, 6, 7])
  expect(before).toBe(1)
})

test('a slow one and one in steps share the clock', () => {
  const mark = begins(new Animation('v0'), '0.12s')
  const light = begins(new Animation('shine'), '0.03s')
  vi.advanceTimersByTime(480)
  expect(mark.given).toHaveLength(5)
  expect(light.given).toHaveLength(17)
  expect(vi.getTimerCount()).toBe(1)
})

test('what says nothing of how often, ends by itself, or is no animation of the element stays as it is', () => {
  const plain = begins(new Animation('spin'), '')
  const none = begins(new Animation('spin'), '0s')
  const ends = new Animation('drop')
  ends.iterations = 1
  begins(ends, '0.12s')
  const edge = begins(new Animation('edge'), '0.12s', { pseudoElement: '::after' })
  const other = begins(new Animation('other'), '0.12s', { animationName: 'v0' })
  for (const one of [plain, none, ends, edge, other]) expect(one).toMatchObject({ playState: 'running', given: [] })
  expect(vi.getTimerCount()).toBe(0)
})

test('one that is over is let go, and with the last one the clock stops', () => {
  const mark = begins(new Animation('v0'), '0.12s')
  const light = begins(new Animation('shine'), '0.03s')
  light.playState = 'idle'
  vi.advanceTimersByTime(240)
  expect(light.given).toHaveLength(1)
  expect(vi.getTimerCount()).toBe(1)
  mark.playState = 'idle'
  vi.advanceTimersByTime(240)
  expect(vi.getTimerCount()).toBe(0)
})

test('while nobody sees the window nothing is drawn, and after that each is where it would be', () => {
  const mark = begins(new Animation('v0'), '0.12s')
  hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(12_000)
  expect(mark.given).toHaveLength(1)
  hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  expect(steps(mark)).toEqual([0, 100])
  vi.advanceTimersByTime(120)
  expect(steps(mark).at(-1)).toBe(101)
})

test('stopped, the clock lets them play by themselves again', () => {
  const mark = begins(new Animation('v0'), '0.12s')
  stop()
  expect(mark.playState).toBe('running')
  expect(vi.getTimerCount()).toBe(0)
  const later = begins(new Animation('v1'), '0.12s')
  expect(later.playState).toBe('running')
})

/** Those that are there only for a moment, like while a page loads, or that stop by themselves after one. */
const MOMENTS = [
  'App.module.css: vecdo-pulse',
  'accounts/AccountsPage.module.css: accounts-turn',
  'bot/Character.module.css: puff',
  'bot/Character.module.css: rock',
  'bot/Character.module.css: run',
  'bot/Character.module.css: sob',
  'bot/SetUp.module.css: turn',
  'decider/Decider.module.css: turning',
  'panel/BrowserTool.module.css: loading',
  'shell/BranchMenu.module.css: sync-turn',
]

test('each animation that never ends says how often it is drawn, or is there only for a moment', () => {
  const renderer = join(import.meta.dirname, '../src/renderer')
  const files = readdirSync(renderer, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.css'))
  const silent: string[] = []
  const told: number[] = []
  for (const name of files) {
    const css = readFileSync(join(renderer, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, inside = ''] of css.matchAll(/\{([^{}]*)\}/g)) {
      const animation = /animation:\s*([^;]*\binfinite\b[^;]*)/.exec(inside)?.[1]
      if (!animation) continue
      const draws = /--draws:\s*(\d+)ms\s*;/.exec(inside)?.[1]
      if (draws) told.push(Number(draws))
      else silent.push(`${name.replaceAll('\\', '/')}: ${animation.split(/\s/)[0]}`)
    }
  }
  expect(silent.toSorted()).toEqual(MOMENTS.toSorted())
  expect(told.length).toBeGreaterThan(5)
  // They are drawn together only where each step falls on one of the shorter ones.
  for (const one of told) for (const other of told) expect(Math.max(one, other) % Math.min(one, other)).toBe(0)
})
