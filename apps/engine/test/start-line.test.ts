import type { ComputerNow, Lined } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type LineTimes, roomIn, StartLine } from '../src/start-line.ts'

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

test('something new waits for room and longer, and holds up nobody who goes on', async () => {
  let full = true
  const { line, enter, names, places } = setup()
  const room = { isFull: () => full, patienceMs: 600 * SECOND }
  const began: string[] = []
  const begins = (name: string) => line.enter(name, { wanted: () => true, start: () => began.push(name) > 0, room })
  begins('new')
  enter('goes on')
  expect(names()).toEqual(['goes on'])
  expect(places.get('new')).toEqual({ before: 0, waitsFor: 'computer' })
  await vi.advanceTimersByTimeAsync(300 * SECOND)
  expect(began).toEqual([])
  full = false
  await vi.advanceTimersByTimeAsync(5 * SECOND)
  expect(began).toEqual(['new'])
  full = true
  begins('last')
  await vi.advanceTimersByTimeAsync(595 * SECOND)
  expect(began).toEqual(['new'])
  await vi.advanceTimersByTimeAsync(10 * SECOND)
  expect(began).toEqual(['new', 'last'])
})

test('there is room by all that Vecdo measures of the computer, and what it cannot see holds nothing back', () => {
  const calm: ComputerNow = {
    ...{ at: 0, system: 'macos', disk: null, heat: { level: 'normal', celsius: null } },
    cpu: { cores: 10, busy: 30, load: 4 },
    memory: { total: 32e9, used: 16e9, swapped: 0, short: false },
  }
  const cpu = (busy: number, load: number): ComputerNow => ({ ...calm, cpu: { cores: 10, busy, load } })
  let now: ComputerNow | null = null
  let looked = 0
  const computer = {
    looks: true,
    recent: () => now,
    now: async () => {
      looked++
      return now as ComputerNow
    },
  }
  let crowded = false
  const room = roomIn(computer, () => crowded)
  expect(room.isFull()).toBe(false) // nothing is known yet
  expect(looked).toBe(1) // but it looks, for the next time
  now = calm
  expect(room.isFull()).toBe(false)
  now = cpu(97, 40)
  expect(room.isFull()).toBe(true)
  now = cpu(97, 13)
  expect(room.isFull()).toBe(false) // busy, and nobody waits for a processor
  now = { ...calm, heat: { level: 'high', celsius: null } }
  expect(room.isFull()).toBe(true)
  now = { ...calm, memory: { ...calm.memory, short: true } }
  expect(room.isFull()).toBe(true)
  now = calm
  crowded = true
  expect(room.isFull()).toBe(true)
  // Where the system does not say how it is, only how many programs wait counts.
  crowded = false
  expect(roomIn({ ...computer, looks: false, recent: () => null }, () => crowded).isFull()).toBe(false)
})
