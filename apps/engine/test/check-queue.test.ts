import type { ComputerNow } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  besideIn,
  CheckQueue,
  computerIsCrowded,
  type Enters,
  type Eyes,
  placesOn,
  type WaitsFor,
} from '../src/check-queue.ts'
import { GB } from './pretend-computer.ts'

// The checks of tasks and the heavy commands of agents wait for their turn. The computer and the clock are pretended: no
// test makes this one busy.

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
    enter: async (name: string, by?: Enters) => {
      const stop = new AbortController()
      const told: [WaitsFor, number][] = []
      stops[name] = stop
      heard[name] = told
      void queue
        .enter(stop.signal, (waitsFor, running) => told.push([waitsFor, running]), by)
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

const command = (chatId?: string): Enters => ({ isCommand: true, chatId })

test('commands of agents and checks share the places, and never more than two checks run at once', async () => {
  const { enter, leave, running, heard } = tasks(new CheckQueue({ places: 4 }))
  for (const name of ['check 1', 'check 2', 'check 3']) await enter(name)
  for (const name of ['test 1', 'test 2', 'test 3']) await enter(name, command())
  // The third check waits for its own kind, and holds up no command behind it.
  expect(running()).toEqual(['check 1', 'check 2', 'test 1', 'test 2'])
  expect(heard['test 3']).toEqual([['turn', 2]])
  await leave('test 1')
  expect(running()).toEqual(['check 1', 'check 2', 'test 2', 'test 3'])
  await leave('check 1')
  expect(running()).toEqual(['check 2', 'test 2', 'test 3', 'check 3'])
})

test('one agent never has all places while others wait, and each gets its turn', async () => {
  const { enter, leave, running } = tasks(new CheckQueue({ places: 2 }))
  for (const name of ['a1', 'a2', 'a3', 'a4']) await enter(name, command('a'))
  await enter('b1', command('b'))
  await enter('c1', command('c'))
  expect(running()).toEqual(['a1', 'a2'])
  await leave('a1')
  expect(running()).toEqual(['a2', 'b1']) // its others came first, but it has a place already
  await leave('a2')
  expect(running()).toEqual(['b1', 'a3']) // it has none any more, and waited longer than c
  await leave('b1')
  expect(running()).toEqual(['a3', 'c1'])
})

test('who waited longer than all others goes first, so that nobody always comes last', async () => {
  const { enter, leave, running } = tasks(new CheckQueue({ places: 2 }))
  await enter('a1', command('a'))
  await enter('b1', command('b'))
  await enter('a2', command('a'))
  // New ones of other tasks come all the time, each of which has no place yet.
  for (let at = 0; at < 5; at++) {
    await vi.advanceTimersByTimeAsync(50_000)
    await enter(`new ${at}`, command(`new ${at}`))
    await leave(at === 0 ? 'b1' : `new ${at - 1}`)
  }
  expect(running()).toEqual(['a1', 'new 4'])
  await vi.advanceTimersByTimeAsync(50_000)
  await enter('newer', command('newer'))
  await leave('new 4')
  expect(running()).toEqual(['a1', 'a2'])
})

test('a check gets its turn also while commands begin all the time', async () => {
  const { enter, leave, running } = tasks(new CheckQueue({ places: 1 }))
  await enter('test 0', command('a'))
  await enter('check')
  for (let at = 1; at < 4; at++) await enter(`test ${at}`, command(`t${at}`))
  await leave('test 0')
  expect(running()).toEqual(['check'])
  // And where the two places of checks are taken for long, the next one begins after a while whatever else began.
  const { enter: add, running: now } = tasks(new CheckQueue({ places: 3 }))
  for (const name of ['long', 'longer', 'third']) await add(name)
  for (let at = 0; at < 6; at++) {
    await vi.advanceTimersByTimeAsync(MINUTE)
    await add(`test ${at}`, command(`t${at}`))
  }
  expect(now()).toContain('third')
})

test('what somebody allowed runs at once, over the places, and makes nobody else wait longer for their turn', async () => {
  const queue = new CheckQueue({ places: 1 })
  const { enter, leave, running } = tasks(queue)
  await enter('a', command('a'))
  await enter('b', command('b'))
  const give: (() => void)[] = []
  for (let at = 0; at < 4; at++) {
    give.push(queue.take(command('allowed')))
    await vi.advanceTimersByTimeAsync(MINUTE)
  }
  expect(running()).toEqual(['a'])
  await vi.advanceTimersByTimeAsync(MINUTE + 5_000)
  expect(running()).toEqual(['a', 'b']) // after five minutes, as without these
  await leave('a')
  await leave('b')
  await enter('c', command('c'))
  expect(running()).toEqual([]) // they hold their places like any other
  for (const back of give) back()
  await vi.advanceTimersByTimeAsync(0)
  expect(running()).toEqual(['c'])
})

test('on a full computer nothing is added to what runs, and one alone always may', async () => {
  let room: 'free' | 'full' = 'full'
  const begun: number[] = []
  const beside = (count: number) => {
    begun.push(count)
    return room
  }
  const { enter, leave, running, heard } = tasks(new CheckQueue({ places: 4, beside }))
  for (const name of ['a', 'b', 'c']) await enter(name, command(name))
  expect(running()).toEqual(['a'])
  expect(heard.b).toEqual([['computer', 0]])
  expect(begun[0]).toBe(1) // a began just now, and has not taken all that it will take
  await leave('a')
  expect(running()).toEqual(['b'])
  await vi.advanceTimersByTimeAsync(40_000)
  expect(begun.at(-1)).toBe(0)
  room = 'free'
  await vi.advanceTimersByTimeAsync(5_000)
  expect(running()).toEqual(['b', 'c'])
})

test('a computer that stays full, or that cannot be measured, holds nobody for good', async () => {
  const full = tasks(new CheckQueue({ places: 4, beside: () => 'full' }))
  for (const name of ['a', 'b', 'c']) await full.enter(name, command(name))
  await vi.advanceTimersByTimeAsync(5 * MINUTE + 5_000)
  expect(full.running()).toEqual(['a', 'b'])
  await vi.advanceTimersByTimeAsync(5 * MINUTE + 5_000)
  expect(full.running()).toEqual(['a', 'b', 'c'])

  const unknown = tasks(new CheckQueue({ places: 4, beside: () => 'unknown' }))
  for (const name of ['a', 'b']) await unknown.enter(name, command(name))
  expect(unknown.running()).toEqual(['a'])
  await vi.advanceTimersByTimeAsync(9_000)
  expect(unknown.running()).toEqual(['a'])
  await vi.advanceTimersByTimeAsync(1_500)
  expect(unknown.running()).toEqual(['a', 'b'])
  expect(unknown.heard.b).toEqual([]) // so short a wait is not told
})

test('who waited for a place gets none on a computer that was not looked at meanwhile, until it is', async () => {
  let room: 'free' | 'full' | 'unknown' = 'free'
  const { enter, leave, running, heard } = tasks(new CheckQueue({ places: 2, beside: () => room }))
  for (const name of ['a', 'b', 'c']) await enter(name, command(name))
  await enter('check')
  await vi.advanceTimersByTimeAsync(2 * MINUTE)
  room = 'unknown' // nobody asked for as long as both places were taken
  await leave('a')
  expect(running()).toEqual(['b'])
  room = 'full'
  await vi.advanceTimersByTimeAsync(1_000)
  expect(running()).toEqual(['b'])
  expect(heard.c).toEqual([
    ['turn', 0],
    ['computer', 0],
  ])
  room = 'free'
  await vi.advanceTimersByTimeAsync(5_000)
  expect(running()).toEqual(['b', 'c'])
})

test('a check that waits only for commands says that the computer is busy, and never that 0 are being checked', async () => {
  const { enter, leave, heard } = tasks(new CheckQueue({ places: 2 }))
  await enter('test 1', command('a'))
  await enter('test 2', command('b'))
  await enter('check')
  expect(heard.check).toEqual([['computer', 0]])
  await enter('other check')
  await leave('test 1')
  expect(heard['other check']).toEqual([
    ['computer', 0],
    ['turn', 1],
  ])
})

test('an agent that runs two at once waits for its own first one only as long as anybody', async () => {
  // The only place is held by what it left in the background, and it would wait for the second one before it ends that.
  const { enter, running } = tasks(new CheckQueue({ places: 1 }))
  await enter('in the background', command('a'))
  await enter('then', command('a'))
  expect(running()).toEqual(['in the background'])
  await vi.advanceTimersByTimeAsync(5 * MINUTE + 5_000)
  expect(running()).toEqual(['in the background', 'then'])
})

test('there is one place for every four cores and 8 GB, and always one', () => {
  const places = (cores: number, memory: number) => placesOn({ cores, memory: memory * GB })
  expect(places(18, 48)).toBe(4)
  expect(places(8, 8)).toBe(1)
  expect(places(8, 16)).toBe(2)
  expect(places(8, 15.4)).toBe(2) // as Linux and Windows say it of 16 GB
  expect(places(10, 24)).toBe(2)
  expect(places(4, 64)).toBe(1)
  expect(places(2, 4)).toBe(1)
  expect(places(128, 512)).toBe(6)
})

test('beside others one begins only where the processors, the heat and the memory leave room', async () => {
  const calm: ComputerNow = {
    ...{ at: 0, system: 'macos', disk: null, heat: { level: 'normal', celsius: null } },
    cpu: { cores: 8, busy: 60, load: 9 },
    memory: { total: 16 * GB, used: 10 * GB, swapped: 0, short: false },
  }
  const is = { seen: null as ComputerNow | null, looks: true, asked: 0 }
  const computer = {
    get looks() {
      return is.looks
    },
    recent: () => is.seen,
    now: async () => {
      is.asked++
      return calm
    },
  }
  const beside = besideIn(computer)
  expect(beside(0)).toBe('unknown')
  expect(is.asked).toBe(1)
  const on = (now: Partial<ComputerNow>, begun = 0) => {
    is.seen = { ...calm, ...now }
    return beside(begun)
  }
  const memory = (used: number | null, short: boolean | null = false) => ({
    memory: { total: 16 * GB, used: used === null ? null : used * GB, swapped: 0, short },
  })
  expect(on({})).toBe('free')
  expect(on({}, 1)).toBe('free')
  expect(on({}, 2)).toBe('full') // two that have just begun will take what is free
  expect(on(memory(14))).toBe('full')
  expect(on(memory(8, true))).toBe('full')
  expect(on(memory(null, null))).toBe('free') // what the system does not say holds nothing back
  expect(on({ heat: { level: 'high', celsius: null } })).toBe('full')
  expect(on({ cpu: { cores: 8, busy: 99, load: 16 } })).toBe('full')
  expect(on({ cpu: { cores: 8, busy: 99, load: 8 } })).toBe('free') // busy, and nobody waits for a processor
  // Windows does not say how many programs wait for a processor.
  expect(on({ system: 'windows', cpu: { cores: 8, busy: 97, load: null } })).toBe('full')
  Object.assign(is, { seen: null, looks: false })
  expect(beside(3)).toBe('free') // an engine that does not look, like in most tests
})
