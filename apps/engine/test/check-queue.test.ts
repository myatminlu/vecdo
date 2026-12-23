import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CheckQueue, computerIsCrowded, type Eyes, type WaitsFor } from '../src/check-queue.ts'

// The checks of tasks wait for their turn. The computer and the clock are pretended: no test makes this one busy.

const MINUTE = 60_000

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Tasks that ask for a place, what each heard while it waited, and which hold one now, in the order they got it. */
function tasks(queue: CheckQueue) {
  const inside = new Map<string, () => void>()
  const heard: Record<string, [WaitsFor, number][]> = {}
  const stops: Record<string, AbortController> = {}
  const gone: string[] = []
  return {
    ...{ heard, gone },
    enter: async (name: string) => {
      const stop = new AbortController()
      const told: [WaitsFor, number][] = []
      stops[name] = stop
      heard[name] = told
      void queue
        .enter(stop.signal, (waitsFor, running) => told.push([waitsFor, running]))
        .then((leave) => (leave ? inside.set(name, leave) : gone.push(name)))
      await vi.advanceTimersByTimeAsync(0)
    },
    leave: async (name: string) => {
      inside.get(name)?.()
      inside.delete(name)
      await vi.advanceTimersByTimeAsync(0)
    },
    stop: async (name: string) => {
      stops[name]?.abort()
      await vi.advanceTimersByTimeAsync(0)
    },
    running: () => [...inside.keys()],
  }
}

test('two run at once, and the others follow in the order they came', async () => {
  const { enter, leave, running, heard } = tasks(new CheckQueue())
  for (const name of ['a', 'b', 'c', 'd']) await enter(name)
  expect(running()).toEqual(['a', 'b'])
  expect(heard).toEqual({ a: [], b: [], c: [['turn', 2]], d: [['turn', 2]] }) // who need not wait hears nothing
  await leave('b')
  expect(running()).toEqual(['a', 'c'])
  // Its next round, like after a fix, goes behind those that wait: no task keeps the queue for itself.
  await enter('b')
  await leave('a')
  await leave('c')
  expect(running()).toEqual(['d', 'b'])
  expect(vi.getTimerCount()).toBe(0) // it looks at nothing when nothing waits
})

test('a place that is given back twice is given back once', async () => {
  const queue = new CheckQueue()
  const never = new AbortController().signal
  const first = await queue.enter(never, () => {})
  first?.()
  first?.()
  const { enter, running } = tasks(queue)
  for (const name of ['a', 'b', 'c']) await enter(name)
  expect(running()).toEqual(['a', 'b'])
})

test('on a very busy computer nothing starts until it is less busy', async () => {
  let busy = true
  const { enter, running, heard } = tasks(new CheckQueue({ crowded: () => busy }))
  await enter('a')
  await enter('b')
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(running()).toEqual([])
  expect(heard).toEqual({ a: [['computer', 0]], b: [['computer', 0]] }) // told once, not at every look
  busy = false
  await vi.advanceTimersByTimeAsync(5_000)
  expect(running()).toEqual(['a', 'b'])
})

test('it never stands still: one starts every five minutes, however busy the computer is and however long others take', async () => {
  const busy = tasks(new CheckQueue({ crowded: () => true }))
  for (const name of ['a', 'b', 'c']) await busy.enter(name)
  await vi.advanceTimersByTimeAsync(4 * MINUTE)
  expect(busy.running()).toEqual([])
  await vi.advanceTimersByTimeAsync(MINUTE + 5_000)
  expect(busy.running()).toEqual(['a']) // one, never all that wait at once
  await vi.advanceTimersByTimeAsync(5 * MINUTE + 5_000)
  expect(busy.running()).toEqual(['a', 'b'])
  await vi.advanceTimersByTimeAsync(5 * MINUTE + 5_000)
  expect(busy.running()).toEqual(['a', 'b', 'c'])

  // Two checks that take an hour do not hold up the short one of another project for longer.
  const long = tasks(new CheckQueue())
  for (const name of ['hour', 'other hour', 'lint']) await long.enter(name)
  await vi.advanceTimersByTimeAsync(5 * MINUTE + 5_000)
  expect(long.running()).toEqual(['hour', 'other hour', 'lint'])
  // Nor does the place that it took beyond the two let another one in with it.
  await long.enter('next')
  await long.leave('hour')
  expect(long.running()).toEqual(['other hour', 'lint'])
  await long.leave('other hour')
  expect(long.running()).toEqual(['lint', 'next'])
})

test('who is stopped while it waits is gone at once, and holds up nobody', async () => {
  const { enter, leave, stop, running, gone } = tasks(new CheckQueue())
  for (const name of ['a', 'b', 'c', 'd']) await enter(name)
  await stop('c')
  expect(gone).toEqual(['c'])
  await leave('a')
  expect(running()).toEqual(['b', 'd'])
  // A stop after its turn has come takes nothing away here: whoever holds the place gives it back.
  await stop('d')
  expect(running()).toEqual(['b', 'd'])
  const stopped = new AbortController()
  stopped.abort()
  const told = vi.fn()
  expect(await new CheckQueue().enter(stopped.signal, told)).toBeNull()
  expect(told).not.toHaveBeenCalled()
})

test('those that wait hear when they wait for something else', async () => {
  let busy = false
  const { enter, leave, heard, running } = tasks(new CheckQueue({ crowded: () => busy }))
  for (const name of ['a', 'b', 'c']) await enter(name)
  busy = true
  await leave('a')
  expect(running()).toEqual(['b'])
  expect(heard.c).toEqual([
    ['turn', 2],
    ['computer', 1],
  ])
})

test('a chat that cannot hear what it waits for holds up nobody', async () => {
  const queue = new CheckQueue()
  const { enter, leave, running } = tasks(queue)
  await enter('a')
  await enter('b')
  const failing = queue.enter(new AbortController().signal, () => {
    throw new Error('The database is closed')
  })
  await expect(failing).rejects.toThrow('The database is closed')
  await enter('c')
  await leave('a')
  expect(running()).toEqual(['b', 'c'])
})

test('a computer is very busy at a load of more than four for each core', () => {
  let load = 60
  const eyes: Eyes = { windows: false, load: () => load, cores: () => ({ count: 18, all: 1, idle: 0 }) }
  const crowded = computerIsCrowded(eyes)
  expect(crowded(0)).toBe(false) // the agents of an ordinary day, with all cores busy
  load = 72
  expect(crowded(0)).toBe(false)
  load = 73
  expect([crowded(0), crowded(1)]).toEqual([true, true])
})

test('Windows, which has no load, counts as very busy when something else than checks uses all cores for a while', async () => {
  const time = { count: 8, all: 0, idle: 0 }
  const crowded = computerIsCrowded({ windows: true, load: () => 0, cores: () => ({ ...time }) }, 1_000)
  expect(crowded(0)).toBe(false) // nothing is known yet
  const pass = async (seconds: number, busy: number) => {
    for (let second = 0; second < seconds; second++) {
      time.all += 8_000
      time.idle += 8_000 * (1 - busy)
      await vi.advanceTimersByTimeAsync(1_000)
    }
  }
  await pass(5, 0.8)
  expect(crowded(0)).toBe(false)
  await pass(5, 1)
  expect(crowded(0)).toBe(true)
  expect(crowded(1)).toBe(false) // one check of Vecdo alone fills them: the places count then
  await pass(5, 0.3)
  expect(crowded(0)).toBe(false)
})
