import { type LimitWindow, percentLeft } from '@vecdo/protocol'
import { expect, test } from 'vitest'

const now = 1_000
const limit = (usedPercent: number, more: Partial<LimitWindow> = {}): LimitWindow => ({
  ...{ period: 'week', model: null, usedPercent, resetsAt: 2_000 },
  ...more,
})

test('the fullest period decides what is left', () => {
  expect(percentLeft([limit(20, { period: 'session' }), limit(70)], 'opus', now)).toBe(30)
  expect(percentLeft([], 'opus', now)).toBe(100)
  expect(percentLeft([limit(130)], 'opus', now)).toBe(0)
})

test('a limit for one model only counts for that model', () => {
  const limits = [limit(10), limit(90, { model: 'Fable' })]
  expect(percentLeft(limits, 'opus', now)).toBe(90)
  expect(percentLeft(limits, 'fable', now)).toBe(10)
  expect(percentLeft(limits, 'claude-fable-5-2', now)).toBe(10)
  expect(percentLeft(limits, null, now)).toBe(90)
})

test('a limit that was reset does not count any more', () => {
  expect(percentLeft([limit(100, { resetsAt: 999 })], 'opus', now)).toBe(100)
  expect(percentLeft([limit(100, { resetsAt: null })], 'opus', now)).toBe(0)
})
