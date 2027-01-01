import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { firstTaps, place, SOON } from '@/look/meant'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})
const wait = (ms: number) => vi.advanceTimersByTime(ms)

test('the second tap of a double one is no new press, also by a slow finger or on a slow phone', () => {
  const isFirst = firstTaps()
  expect(isFirst()).toBe(true)
  // So long there was between two taps in a row on a slow iPhone.
  wait(530)
  expect(isFirst()).toBe(false)
  // Who goes on tapping means no more by it.
  wait(530)
  expect(isFirst()).toBe(false)
  wait(SOON)
  expect(isFirst()).toBe(true)
})

test.each([150, 300, 450, 530, 700])('who taps "Stop" every %i ms does not let the task go on again', (gap) => {
  const button = place()
  button.came('working')
  wait(5000)
  expect(button.isMeant('working', 'stops')).toBe(true)
  // "Go on" comes there a moment later.
  wait(40)
  button.came('paused')
  wait(gap - 40)
  for (let n = 0; n < 8; n += 1) {
    expect(button.isMeant('paused'), `tap ${n + 2}`).toBe(false)
    wait(gap)
  }
  wait(SOON)
  expect(button.isMeant('paused')).toBe(true)
})

test.each([150, 300, 450, 530, 700])('who let it go on by mistake and taps "Stop" every %i ms is heard', (gap) => {
  const button = place()
  button.came('paused')
  wait(5000)
  expect(button.isMeant('paused')).toBe(true)
  wait(40)
  button.came('working')
  let after = 0
  do {
    wait(gap)
    after += gap
  } while (!button.isMeant('working', 'stops') && after < 10_000)
  expect(after).toBeLessThanOrEqual(2 * SOON + gap)
  // "Go on" comes there again, and who goes on tapping means no more than that it stops.
  button.came('paused')
  for (let n = 0; n < 8; n += 1) {
    wait(gap)
    expect(button.isMeant('paused')).toBe(false)
  }
})

test('a few quick taps on "Go on" do not stop it again', () => {
  const button = place()
  button.came('paused')
  wait(5000)
  expect(button.isMeant('paused')).toBe(true)
  button.came('working')
  for (let n = 0; n < 4; n += 1) {
    wait(300)
    expect(button.isMeant('working', 'stops')).toBe(false)
  }
})

test('who taps it before they can have seen it is heard as soon as they can', () => {
  const button = place()
  button.came('working')
  wait(400)
  expect(button.isMeant('working')).toBe(false)
  wait(300)
  expect(button.isMeant('working')).toBe(false)
  wait(300)
  expect(button.isMeant('working')).toBe(true)
})

test('what came by itself under a finger was not meant, nor is a button that is not there any more', () => {
  const button = place()
  expect(button.isMeant()).toBe(false)
  button.came('working')
  wait(5000)
  // The computer stopped it, and the page does not know yet.
  button.came('paused')
  expect(button.isMeant('working')).toBe(false)
  wait(200)
  expect(button.isMeant('paused')).toBe(false)
  wait(SOON)
  expect(button.isMeant('working')).toBe(false)
  expect(button.isMeant('paused')).toBe(true)
})
