import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { closesInTime, ENDS_WITHIN_MS } from '../src/closing.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('what never ends is not waited for longer than a minute', async () => {
  let ended: boolean | null = null
  void closesInTime(new Promise(() => {})).then((done) => {
    ended = done
  })
  await vi.advanceTimersByTimeAsync(ENDS_WITHIN_MS - 1)
  expect(ended).toBeNull()
  await vi.advanceTimersByTimeAsync(1)
  expect(ended).toBe(false)
})

test('what ends in time is told at once, and its failure too, with no clock left running', async () => {
  expect(await closesInTime(Promise.resolve())).toBe(true)
  await expect(closesInTime(Promise.reject(new Error('the disk is full')))).rejects.toThrow('the disk is full')
  expect(vi.getTimerCount()).toBe(0)
})
