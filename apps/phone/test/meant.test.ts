import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AGAIN, firstTaps, NEW } from '@/look/meant'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

test('the second tap of a double one is no new press, also by a slow finger or on a slow phone', () => {
  const isFirst = firstTaps()
  expect(isFirst()).toBe(true)
  // So long there was between two taps in a row on a slow iPhone, and the second let go on what the first had stopped.
  vi.advanceTimersByTime(530)
  expect(isFirst()).toBe(false)
  // Who goes on tapping means no more by it.
  vi.advanceTimersByTime(530)
  expect(isFirst()).toBe(false)
  vi.advanceTimersByTime(AGAIN)
  expect(isFirst()).toBe(true)
})

test('who takes back what they just picked is heard, as soon as they can have seen it', () => {
  expect(AGAIN).toBeGreaterThan(NEW)
  expect(AGAIN).toBeLessThanOrEqual(900)
})
