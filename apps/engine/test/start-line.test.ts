import type { ComputerNow, Lined } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type LineTimes, roomIn, StartLine } from '../src/start-line.ts'
import { GB } from './pretend-computer.ts'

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
  let look: 'free' | 'full' = 'full'
  const { line, enter, names, places } = setup()
  const room = { look: () => look, patienceMs: 600 * SECOND }
  const began: string[] = []
  const begins = (name: string) => line.enter(name, { wanted: () => true, start: () => began.push(name) > 0, room })
  begins('new')
  enter('goes on')
  expect(names()).toEqual(['goes on'])
  expect(places.get('new')).toEqual({ before: 0, waitsFor: 'computer' })
  await vi.advanceTimersByTimeAsync(300 * SECOND)
  expect(began).toEqual([])
  look = 'free'
  await vi.advanceTimersByTimeAsync(5 * SECOND)
  expect(began).toEqual(['new'])
  look = 'full'
  // Each of several waits that long after the one before, so that a computer that stays busy never gets them together.
  for (const name of ['second', 'third']) begins(name)
  await vi.advanceTimersByTimeAsync(595 * SECOND)
  expect(began).toEqual(['new'])
  await vi.advanceTimersByTimeAsync(10 * SECOND)
  expect(began).toEqual(['new', 'second'])
  await vi.advanceTimersByTimeAsync(590 * SECOND)
  expect(began).toEqual(['new', 'second'])
  await vi.advanceTimersByTimeAsync(10 * SECOND)
  expect(began).toEqual(['new', 'second', 'third'])
})

/** A computer that is measured only when it is asked, which takes as long as the test says, like a real one. */
function measured({ takesMs = 1 * SECOND, fails = false } = {}) {
  const calm: ComputerNow = {
    ...{ at: 0, system: 'macos', disk: null, heat: { level: 'normal', celsius: null } },
    cpu: { cores: 10, busy: 30, load: 4 },
    memory: { total: 32e9, used: 16e9, swapped: 0, short: false },
  }
  const is = {
    ...{ now: calm, seen: null as (ComputerNow & { until: number }) | null, crowded: false, looks: true },
    agents: { working: 0, begun: 0 },
  }
  const computer = {
    get looks() {
      return is.looks
    },
    recent: (withinMs: number) => (is.seen && performance.now() - is.seen.until < withinMs ? is.seen : null),
    now: async () => {
      await new Promise((resolve) => setTimeout(resolve, takesMs))
      if (fails) throw new Error('It cannot be measured')
      is.seen = { ...is.now, until: performance.now() }
      return is.seen
    },
  }
  return { is, calm, room: roomIn(computer, { crowded: () => is.crowded, agents: () => is.agents }) }
}

test('nothing new begins before the computer was measured, and a hot one holds the first too', async () => {
  const { is, calm, room } = measured()
  const { line, places } = setup()
  const began: [string, number][] = []
  const at = performance.now()
  const begins = (name: string) =>
    line.enter(name, {
      ...{ wanted: () => true, room },
      start: () => began.push([name, Math.round((performance.now() - at) / 100) / 10]) > 0,
    })
  begins('first')
  expect(began).toEqual([])
  expect(places.get('first')).toEqual({ before: 0, waitsFor: 'turn' }) // nobody says that it is busy yet
  await vi.advanceTimersByTimeAsync(2 * SECOND)
  expect(began).toEqual([['first', 1]])
  expect(places.size).toBe(0)

  // Long after that what was seen is too old, and it is hot by now.
  await vi.advanceTimersByTimeAsync(120 * SECOND)
  is.now = { ...calm, heat: { level: 'high', celsius: null } }
  begins('second')
  await vi.advanceTimersByTimeAsync(60 * SECOND)
  expect(began).toHaveLength(1)
  expect(places.get('second')).toEqual({ before: 0, waitsFor: 'computer' })
  // It has to stay so for a while: what is measured is only a second.
  is.now = calm
  await vi.advanceTimersByTimeAsync(20 * SECOND)
  expect(began).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(20 * SECOND)
  expect(began.map(([name]) => name)).toEqual(['first', 'second'])
})

test('a busy computer that rests for a moment now and then starts nothing in these moments', async () => {
  const { is, calm, room } = measured()
  const { line } = setup()
  const busy: ComputerNow = { ...calm, cpu: { cores: 10, busy: 100, load: 22 } }
  let began = 0
  is.now = busy
  line.enter('new', { wanted: () => true, start: () => ++began > 0, room })
  // Of each half a minute it rests ten seconds, like tests between two files.
  for (let n = 0; n < 10; n++) {
    is.now = busy
    await vi.advanceTimersByTimeAsync(20 * SECOND)
    is.now = calm
    await vi.advanceTimersByTimeAsync(10 * SECOND)
  }
  expect(began).toBe(0)
  await vi.advanceTimersByTimeAsync(30 * SECOND)
  expect(began).toBe(1)
})

test('a computer that cannot be measured holds nothing back for long', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { room } = measured({ fails: true })
  const { line } = setup()
  let began = 0
  line.enter('new', { wanted: () => true, start: () => ++began > 0, room })
  await vi.advanceTimersByTimeAsync(9 * SECOND)
  expect(began).toBe(0)
  await vi.advanceTimersByTimeAsync(2 * SECOND)
  expect(began).toBe(1)
  said.mockRestore()
})

test('there is room by all that Vecdo measures of the computer', async () => {
  const { is, calm, room } = measured({ takesMs: 0 })
  const cpu = (busy: number, load: number): ComputerNow => ({ ...calm, cpu: { cores: 10, busy, load } })
  const look = async (now: ComputerNow) => {
    is.now = now
    await vi.advanceTimersByTimeAsync(31 * SECOND) // long after what was seen before
    room.look() // it is measured for the next time
    await vi.advanceTimersByTimeAsync(1)
    return room.look()
  }
  expect(room.look()).toBe('unknown')
  expect(await look(calm)).toBe('free')
  expect(await look(cpu(97, 40))).toBe('full')
  expect(await look(cpu(97, 13))).toBe('free') // busy, and nobody waits for a processor
  expect(await look({ ...calm, heat: { level: 'high', celsius: null } })).toBe('full')
  // What the apps of the user hold of the memory may stay for hours, so it holds nobody who would work alone.
  const short = { ...calm, memory: { ...calm.memory, short: true } }
  expect(await look(short)).toBe('free')
  is.agents.working = 1
  expect(await look(short)).toBe('full')
  expect(await look(calm)).toBe('free')
  is.crowded = true
  expect(room.look()).toBe('full')
  // Where the system does not say how it is, only how many programs wait counts.
  Object.assign(is, { looks: false, seen: null })
  expect(room.look()).toBe('full')
  is.crowded = false
  expect(room.look()).toBe('free')
})

/** A computer with so much memory, of which so much is used and so much lies on the disk instead, all in GB. */
type Size = [total: number, used: number, swapped: number | null]

test.each<[string, ComputerNow['system'], Size, begun: number, 'free' | 'full']>([
  // 8 GB, as they are with a browser and an editor open: one more at a time, and the next once that one was measured.
  ['8 GB', 'macos', [8, 6.5, 1.5], 0, 'free'],
  ['8 GB, one began just now', 'macos', [8, 6.5, 1.5], 1, 'full'],
  ['8 GB, much on the disk', 'macos', [8, 6.5, 4], 0, 'full'],
  ['8 GB, nearly all in use', 'macos', [8, 7.3, 0], 0, 'full'],
  ['16 GB', 'macos', [16, 11, 2], 3, 'free'],
  ['16 GB, many began just now', 'macos', [16, 11, 2], 5, 'full'],
  ['16 GB with Linux', 'linux', [16, 14.5, 0], 0, 'free'],
  ['16 GB with Linux, full', 'linux', [16, 14.5, 4], 0, 'full'],
  ['16 GB with Windows, which says nothing of the disk', 'windows', [16, 14.5, null], 0, 'free'],
  ['16 GB with Windows, full', 'windows', [16, 15.1, null], 0, 'full'],
  // The computer of the owner, on a usual night and when too much worked there.
  ['48 GB', 'macos', [48, 29.5, 2.2], 8, 'free'],
  ['48 GB, more in use than there is', 'macos', [48, 42, 8.5], 0, 'full'],
])('room for one more beside others: %s', async (_, system, [total, used, swapped], begun, expected) => {
  const memory = { total: total * GB, used: used * GB, swapped: swapped === null ? null : swapped * GB, short: false }
  const seen = async (working: number) => {
    const { is, calm, room } = measured({ takesMs: 0 })
    is.now = { ...calm, system, memory }
    is.agents = { working, begun }
    room.look()
    await vi.advanceTimersByTimeAsync(1)
    return room.look()
  }
  expect(await seen(2)).toBe(expected)
  // Nobody else works, so nothing that Vecdo waits for would free any of it.
  expect(await seen(0)).toBe('free')
})

test('a disk that is nearly full holds back what comes beside others, and what nobody knows holds back nothing', async () => {
  const look = async (now: Partial<ComputerNow>, working = 2) => {
    const { is, calm, room } = measured({ takesMs: 0 })
    is.now = { ...calm, ...now }
    is.agents = { working, begun: 0 }
    room.look()
    await vi.advanceTimersByTimeAsync(1)
    return room.look()
  }
  // By what is free and not by percent: 49 GB of 926 were free where this was measured, which is 95 % full.
  expect(await look({ disk: { total: 926e9, free: 49e9 } })).toBe('free')
  expect(await look({ disk: { total: 256e9, free: 3e9 } })).toBe('full')
  expect(await look({ disk: { total: 256e9, free: 3e9 } }, 0)).toBe('free')
  const unknown = { total: 8 * GB, used: null, swapped: null, short: null }
  expect(await look({ system: 'linux', memory: unknown, disk: null, heat: null })).toBe('free')
  // Windows says neither the heat nor how many programs wait for a processor.
  const windows = { system: 'windows', heat: null } as const
  expect(await look({ ...windows, cpu: { cores: 4, busy: 96, load: null } }, 0)).toBe('full')
  expect(await look({ ...windows, cpu: { cores: 4, busy: 60, load: null } }, 0)).toBe('free')
})
