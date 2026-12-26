import type { Lined } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type LineTimes, StartLine } from '../src/start-line.ts'

// Tasks that go on by themselves start one after the other. The computer and the clock are pretended: no test makes this
// one busy. What the engine does with the line is in going-on.test.ts.

const SECOND = 1_000

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** A line, what started in it with the second in which it did, and where each chat is. */
function setup({ crowded = (): boolean => false, ...times }: LineTimes & { crowded?: () => boolean } = {}) {
  const begun = performance.now()
  const started: [string, number][] = []
  const places = new Map<string, Pick<Lined, 'before' | 'waitsFor'>>()
  let told = 0
  const line = new StartLine({
    ...{ crowded, ...times },
    changed: (chatId, lined) => {
      told++
      if (lined) places.set(chatId, { before: lined.before, waitsFor: lined.waitsFor })
      else places.delete(chatId)
    },
  })
  const enter = (chatId: string, { wanted = (): boolean => true, starts = true } = {}) =>
    line.enter(chatId, {
      wanted,
      start: () => {
        started.push([chatId, Math.round((performance.now() - begun) / SECOND)])
        return starts
      },
    })
  return { line, enter, started, places, told: () => told, names: () => started.map(([name]) => name) }
}

test('one starts at once, and each of the others a while after the one before', async () => {
  const { enter, started, places } = setup()
  for (const name of ['a', 'b', 'c']) enter(name)
  expect(started).toEqual([['a', 0]])
  expect(Object.fromEntries(places)).toEqual({
    b: { before: 0, waitsFor: 'turn' },
    c: { before: 1, waitsFor: 'turn' },
  })
  await vi.advanceTimersByTimeAsync(40 * SECOND)
  expect(started).toEqual([
    ['a', 0],
    ['b', 15],
    ['c', 30],
  ])
  expect(places.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0) // it looks at nothing when nothing waits
  // Long after that nothing is in the way of the next one.
  await vi.advanceTimersByTimeAsync(20 * SECOND)
  enter('d')
  expect(started.at(-1)).toEqual(['d', 60])
})

test('on a very busy computer they wait longer, but never for ever, and never start together', async () => {
  const { enter, started, places, told } = setup({ crowded: () => true })
  for (const name of ['a', 'b', 'c']) enter(name)
  expect(started).toEqual([])
  expect(places.get('a')).toEqual({ before: 0, waitsFor: 'computer' })
  const before = told()
  await vi.advanceTimersByTimeAsync(100 * SECOND)
  expect(started).toEqual([])
  expect(told()).toBe(before) // told once, not at every look
  await vi.advanceTimersByTimeAsync(300 * SECOND)
  expect(started).toEqual([
    ['a', 120],
    ['b', 240],
    ['c', 360],
  ])
})

test('they go on as soon as the computer is less busy, and wait again when it is not', async () => {
  let busy = true
  const { enter, names, places } = setup({ crowded: () => busy })
  for (const name of ['a', 'b', 'c']) enter(name)
  await vi.advanceTimersByTimeAsync(20 * SECOND)
  busy = false
  await vi.advanceTimersByTimeAsync(5 * SECOND)
  expect(names()).toEqual(['a'])
  expect(places.get('b')).toEqual({ before: 0, waitsFor: 'turn' })
  busy = true
  await vi.advanceTimersByTimeAsync(60 * SECOND)
  expect(names()).toEqual(['a'])
  expect(places.get('b')).toEqual({ before: 0, waitsFor: 'computer' })
})

test('who no longer is to go on leaves, and who starts nothing holds up nobody', async () => {
  let paused = false
  const { line, enter, names, places } = setup()
  enter('a')
  enter('paused', { wanted: () => !paused })
  enter('cannot', { starts: false })
  enter('b')
  enter('writes')
  enter('writes') // once is enough
  enter('c')
  paused = true
  await vi.advanceTimersByTimeAsync(5 * SECOND)
  expect([...places.keys()]).toEqual(['cannot', 'b', 'writes', 'c'])
  // The user wrote there themselves, which started it.
  line.leave('writes')
  expect(line.has('writes')).toBe(false)
  expect(places.get('c')?.before).toBe(2)
  await vi.advanceTimersByTimeAsync(10 * SECOND)
  expect(names()).toEqual(['a', 'cannot', 'b'])
})

test('one that breaks holds up nobody, and after the end nothing starts any more', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { line, enter, names, places } = setup({ gapMs: 0, crowded: () => names().length > 1 })
  line.enter('breaks', {
    wanted: () => true,
    start: () => {
      throw new Error('No such folder')
    },
  })
  for (const name of ['a', 'b', 'c']) enter(name)
  expect(names()).toEqual(['a', 'b'])
  expect(said).toHaveBeenCalledOnce()
  said.mockRestore()
  line.close()
  expect(places.size).toBe(0)
  enter('d')
  await vi.advanceTimersByTimeAsync(600 * SECOND)
  expect(names()).toEqual(['a', 'b'])
  expect(vi.getTimerCount()).toBe(0)
})
