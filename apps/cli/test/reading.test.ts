import { afterEach, expect, test, vi } from 'vitest'
import { FOCUS_IN, FOCUS_OUT, focusIn, Reading } from '../src/reading.ts'

afterEach(() => {
  vi.useRealTimers()
})

/** A reading that writes down what the engine would hear. */
function reading() {
  const told: { id: string; seq: number }[] = []
  const client = {
    request: async (_method: string, params: { id: string; seq: number }) => {
      told.push(params)
      return {}
    },
  }
  return { told, reading: new Reading(client as never) }
}

test('what is seen of the open chat is told at most once a second, and at once at the end of a turn', () => {
  vi.useFakeTimers()
  const { told, reading: seen } = reading()
  seen.open('chat-1')
  seen.shown('chat-1', 3)
  seen.shown('chat-1', 4)
  expect(told).toEqual([])
  vi.advanceTimersByTime(1_000)
  expect(told).toEqual([{ id: 'chat-1', seq: 4 }])
  // The end of a turn is told at once, and the same again is not told twice.
  seen.shown('chat-1', 9, true)
  seen.flush()
  expect(told).toEqual([
    { id: 'chat-1', seq: 4 },
    { id: 'chat-1', seq: 9 },
  ])
  // Events of another chat are not this one's.
  seen.shown('chat-2', 20, true)
  expect(told).toHaveLength(2)
  // Another chat shown: what was seen of the first is told first.
  seen.shown('chat-1', 10)
  seen.open('chat-2')
  seen.shown('chat-2', 5, true)
  expect(told.slice(2)).toEqual([
    { id: 'chat-1', seq: 10 },
    { id: 'chat-2', seq: 5 },
  ])
})

test('behind another window nothing is seen, until the terminal is in front again', () => {
  vi.useFakeTimers()
  const { told, reading: seen } = reading()
  seen.open('chat-1')
  seen.front(false)
  seen.shown('chat-1', 7, true)
  vi.advanceTimersByTime(5_000)
  expect(told).toEqual([])
  seen.front(true)
  expect(told).toEqual([{ id: 'chat-1', seq: 7 }])
})

test('the reports of the terminal about being in front are taken out of what was typed', () => {
  expect(focusIn('hello')).toEqual({ front: null, rest: 'hello' })
  expect(focusIn(FOCUS_OUT)).toEqual({ front: false, rest: '' })
  expect(focusIn(`${FOCUS_OUT}a${FOCUS_IN}`)).toEqual({ front: true, rest: 'a' })
  expect(focusIn(`${FOCUS_IN}${FOCUS_OUT}`)).toEqual({ front: false, rest: '' })
  // Keys that start alike are keys: Escape O and arrows.
  expect(focusIn('\x1bOA\x1b[A')).toEqual({ front: null, rest: '\x1bOA\x1b[A' })
})
