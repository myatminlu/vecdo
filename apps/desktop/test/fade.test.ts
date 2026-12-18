// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'
import { fadeAgain, keepFadesRight } from '../src/renderer/fade.ts'

// The fades of a list that scrolls (fade.module.css) follow its scroll position in the browser itself, which jsdom does
// not do: these tests give a list the animations and the sizes that Chromium gives it, as they were read there while
// the tasks of the sidebar were scrolled and then only few unread ones were shown. So they check which animations are
// played again and when, not what the browser then draws: that no edge fades after it, also not the end, was tried in
// Chromium itself (fade.ts).

type Played = { timeline: unknown; plays: number; play: () => void }

/** An animation as the browser gives it, which counts how often it is played again. */
const animationOn = (timeline: unknown): Played => {
  const animation: Played = { timeline, plays: 0, play: () => animation.plays++ }
  return animation
}

/** A list of the page that is so high, has so much in it, and has these animations. */
function listOf(
  size: { shows: number; has: number; wide?: [number, number] },
  animations: (list: Element) => Played[],
) {
  const list = document.createElement('div')
  document.body.append(list)
  const sizes = {
    clientHeight: size.shows,
    scrollHeight: size.has,
    clientWidth: size.wide?.[0] ?? 200,
    scrollWidth: size.wide?.[1] ?? 200,
  }
  for (const [name, value] of Object.entries(sizes)) Object.defineProperty(list, name, { value })
  const its = animations(list)
  Object.defineProperty(list, 'getAnimations', { value: () => its })
  return { list, its }
}

/** The scroll that the browser tells a list when what is in it got less and it went back to its start. */
const scrolled = (list: Element) => list.dispatchEvent(new Event('scroll'))

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  document.body.replaceChildren()
})

test('a list that fits again after it was scrolled plays the fades of its scroll position again, so that its first row is not faded', () => {
  stops.push(keepFadesRight())
  const { list, its } = listOf({ shows: 174, has: 174 }, (list) => [
    animationOn({ source: list, axis: 'block', currentTime: null }),
    animationOn({ source: list, axis: 'block', currentTime: null }),
  ])
  scrolled(list)
  expect(its.map(({ plays }) => plays)).toEqual([1, 1])
})

test('a list that still has more than it shows keeps following its scroll position', () => {
  stops.push(keepFadesRight())
  const { list, its } = listOf({ shows: 174, has: 979 }, (list) => [animationOn({ source: list, axis: 'block' })])
  scrolled(list)
  expect(its[0]?.plays).toBe(0)
})

test('only the animations of its own scroll position are played again, not one of its own, like the one it comes in with', () => {
  stops.push(keepFadesRight())
  const other = document.createElement('div')
  const { list, its } = listOf({ shows: 174, has: 174 }, (list) => [
    animationOn({ currentTime: 120 }),
    animationOn(null),
    animationOn({ source: other, axis: 'block' }),
    animationOn({ source: list, axis: 'block' }),
  ])
  scrolled(list)
  expect(its.map(({ plays }) => plays)).toEqual([0, 0, 0, 1])
})

test('tabs that fit again sideways are played again, and not while they only fit in their height', () => {
  const fits = listOf({ shows: 30, has: 30, wide: [300, 300] }, (list) => [
    animationOn({ source: list, axis: 'inline' }),
  ])
  expect(fadeAgain(fits.list)).toBe(true)
  expect(fits.its[0]?.plays).toBe(1)
  const wider = listOf({ shows: 30, has: 30, wide: [300, 520] }, (list) => [animationOn({ source: list, axis: 'x' })])
  expect(fadeAgain(wider.list)).toBe(false)
  expect(wider.its[0]?.plays).toBe(0)
})

test('nothing is played any more once it was stopped, and a scroll of the page itself is no list', () => {
  const stop = keepFadesRight()
  const { list, its } = listOf({ shows: 174, has: 174 }, (list) => [animationOn({ source: list, axis: 'block' })])
  document.dispatchEvent(new Event('scroll'))
  expect(its[0]?.plays).toBe(0)
  stop()
  scrolled(list)
  expect(its[0]?.plays).toBe(0)
})
