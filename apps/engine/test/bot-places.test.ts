import { randomUUID } from 'node:crypto'
import type { Held } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BotPlaces } from '../src/bot-places.ts'
import { TurnEnded } from '../src/decisions.ts'
import type { Store } from '../src/store.ts'

// Of the agents that Vecdo Bot leads only so many work at once as the user allowed, and only those count that really
// work. The clock is pretended, and nothing runs here. What the engine does with it is in heavy-turns.test.ts.

const SECOND = 1_000

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-02T03:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

/** An engine in which so many agents may work at once. Each agent has a turn of its own, by its name. */
function setup(agents: number | null = 2) {
  const is = { agents, led: (_: string) => true }
  const idle = new Set<string>()
  const held = new Map<string, Held>()
  const store = {
    getSettings: () => ({ vecdoBot: { agents: is.agents } }),
    ledByBot: (chatId: string) => is.led(chatId),
    setIdle: (turnId: string, isIdle: boolean) => void (isIdle ? idle.add(turnId) : idle.delete(turnId)),
    setHeld: (chatId: string, what: Held | null) => void (what ? held.set(chatId, what) : held.delete(chatId)),
  }
  const places = new BotPlaces(store as unknown as Store)
  const runs: string[] = []
  const ended: string[] = []
  const overs = new Map<string, AbortController>()
  return {
    ...{ is, places, idle, held, runs, ended },
    begins: (name: string, how: Parameters<BotPlaces['begins']>[1] = {}) =>
      places.begins({ id: name, chatId: `chat-${name}` }, how),
    /** One of its commands wants to run. */
    asks: async (name: string) => {
      const over = overs.get(name) ?? new AbortController()
      overs.set(name, over)
      places
        .comes(name, over.signal)
        .then(() => runs.push(name))
        .catch((error) => ended.push(error instanceof TurnEnded ? name : String(error)))
      await vi.advanceTimersByTimeAsync(0)
    },
    stops: async (name: string) => {
      overs.get(name)?.abort()
      await vi.advanceTimersByTimeAsync(0)
    },
  }
}

test('no more of them run commands at once than the user allowed, and the one that waits the longest is the next', async () => {
  const { begins, asks, places, runs, held } = setup()
  for (const name of ['a', 'b', 'c', 'd']) {
    begins(name)
    await vi.advanceTimersByTimeAsync(SECOND)
  }
  for (const name of ['d', 'c', 'b', 'a']) await asks(name)
  expect(runs).toEqual(['b', 'a'])
  expect([...held.keys()]).toEqual(['chat-d', 'chat-c'])
  expect(held.get('chat-c')).toEqual({ what: null, since: Date.now(), waitsFor: 'agents' })
  expect(['a', 'b', 'c', 'd'].filter((name) => places.lacks(name))).toEqual(['c', 'd'])
  places.ends('a')
  await vi.advanceTimersByTimeAsync(0)
  expect(runs).toEqual(['b', 'a', 'c'])
  places.ends('c')
  await vi.advanceTimersByTimeAsync(0)
  expect(runs).toEqual(['b', 'a', 'c', 'd'])
  expect(held.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0) // it looks at nothing when nobody waits
})

test('one that only waits gives its place to others after a while, and wants one like any other when it goes on', async () => {
  const { begins, asks, places, runs, idle } = setup(1)
  begins('a')
  begins('b')
  await asks('b')
  places.waits('a', true)
  await vi.advanceTimersByTimeAsync(9 * SECOND)
  expect([runs, [...idle]]).toEqual([[], []])
  await vi.advanceTimersByTimeAsync(2 * SECOND)
  expect([runs, [...idle]]).toEqual([['b'], ['a']])
  // It has something to do again, while the other one works.
  places.waits('a', false)
  expect([[...idle], places.lacks('a'), places.lacks('b')]).toEqual([[], true, false])
  await asks('a')
  expect(runs).toEqual(['b'])
  places.waits('b', true)
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  expect(runs).toEqual(['b', 'a'])
})

test('a short wait costs nothing, so that no place goes back and forth', async () => {
  const { begins, asks, places, runs, idle } = setup(1)
  begins('a')
  begins('b')
  await asks('b')
  for (let n = 0; n < 20; n++) {
    places.waits('a', true)
    places.waits('a', true) // told again, which begins nothing anew
    await vi.advanceTimersByTimeAsync(9 * SECOND)
    places.waits('a', false)
    await vi.advanceTimersByTimeAsync(SECOND)
  }
  await asks('a')
  expect([runs, idle.size]).toEqual([['a'], 0])
})

test('one that thinks or writes beside its own question works, and only its silence costs it its place', async () => {
  const { begins, asks, places, runs, idle } = setup(1)
  begins('a')
  begins('b')
  await asks('b')
  places.waits('a', true) // by all else it does nothing but wait for the answer
  for (let n = 0; n < 5; n++) {
    await vi.advanceTimersByTimeAsync(6 * SECOND)
    places.says('a')
  }
  expect([runs, [...idle]]).toEqual([[], []])
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  expect([runs, [...idle]]).toEqual([['b'], ['a']])
  // It thinks of something more: it counts again, for as long as it says something, and that place is gone.
  places.says('a')
  expect([[...idle], places.lacks('a'), places.lacks('b')]).toEqual([[], true, false])
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  expect([[...idle], places.lacks('a')]).toEqual([['a'], false])
  // What one says that works already, or that has ended, changes nothing.
  places.says('b')
  places.says('unknown')
  expect([[...idle], places.lacks('b')]).toEqual([['a'], false])
})

test('one for which this computer has no room yet keeps no place from one that works, and gets what is left over', async () => {
  const { begins, asks, places, runs } = setup(2)
  begins('a')
  begins('new', { isLined: true })
  expect(places.lacks('new')).toBe(false) // nobody else wants it
  // One that goes on after a while, although it comes later.
  begins('b')
  await asks('b')
  expect([runs, places.lacks('new')]).toEqual([['b'], true])
  places.waits('a', true)
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  expect(places.lacks('new')).toBe(false)
  places.waits('a', false)
  await asks('a')
  expect([runs, places.lacks('new')]).toEqual([['b', 'a'], true])
  // Now this computer has room for it. It begins, and from now on it is one like any other.
  places.starts('new')
  places.starts('new')
  await asks('new')
  begins('later')
  await asks('later')
  expect(runs).toEqual(['b', 'a'])
  places.ends('b')
  await vi.advanceTimersByTimeAsync(0)
  expect(runs).toEqual(['b', 'a', 'new'])
  // What the user begins has its place, whatever the computer does.
  begins('mine', { isTheirs: true, isLined: true })
  await asks('mine')
  expect(runs).toEqual(['b', 'a', 'new', 'mine'])
  places.starts('unknown')
})

test('of those that want a place one that works comes first, then one that seems only to wait, then one that is new', async () => {
  const { begins, asks, places, runs } = setup(1)
  begins('a')
  begins('new', { isLined: true })
  await vi.advanceTimersByTimeAsync(SECOND)
  begins('waits')
  places.waits('waits', true)
  await vi.advanceTimersByTimeAsync(SECOND)
  begins('works')
  await asks('works')
  places.ends('a')
  await vi.advanceTimersByTimeAsync(0)
  expect([runs, places.lacks('waits'), places.lacks('new')]).toEqual([['works'], true, true])
  places.ends('works')
  expect([places.lacks('waits'), places.lacks('new')]).toEqual([false, true])
  places.ends('waits')
  expect(places.lacks('new')).toBe(false)
})

test('a command waits in line whatever its agent seems to do, and that place ends like any other', async () => {
  const { begins, asks, places, runs, idle } = setup(1)
  begins('a')
  places.waits('a', true)
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  expect([...idle]).toEqual(['a'])
  begins('b')
  // By all that is known of it, it still waits for an answer, and it wants to run something all the same.
  await asks('a')
  expect([runs, places.lacks('a')]).toEqual([[], true])
  begins('c')
  await asks('c')
  places.ends('b')
  await vi.advanceTimersByTimeAsync(0)
  expect([runs, [...idle], places.lacks('a')]).toEqual([['a'], [], false])
  // Nothing more is heard of it, so it makes room like any other that only waits.
  await vi.advanceTimersByTimeAsync(9 * SECOND)
  expect(runs).toEqual(['a'])
  await vi.advanceTimersByTimeAsync(2 * SECOND)
  expect([runs, [...idle]]).toEqual([['a', 'c'], ['a']])
})

test('what the user starts, writes or answers never waits, and counts all the same', async () => {
  const { begins, asks, places, runs } = setup(1)
  begins('a')
  begins('mine', { isTheirs: true })
  await asks('mine')
  expect(runs).toEqual(['mine'])
  begins('b')
  await asks('b')
  places.ends('a')
  await vi.advanceTimersByTimeAsync(0)
  expect(runs).toEqual(['mine']) // that one works still
  // They write to it, or answer what it asked: it goes on at once.
  places.theirs('b')
  await vi.advanceTimersByTimeAsync(0)
  expect(runs).toEqual(['mine', 'b'])
  // Also while it only waits, and its place is not gone before it has read that.
  places.waits('b', true)
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  expect(places.lacks('b')).toBe(false)
  places.theirs('b')
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  places.waits('b', false)
  await asks('b')
  expect(runs).toEqual(['mine', 'b', 'b'])
  places.theirs('unknown')
})

test('a place that is kept for an agent that begins is no place of others, until it is given back', async () => {
  const { begins, asks, places, runs } = setup(2)
  begins('a')
  const leave = places.reserve(1)
  expect(places.reserved).toBe(1)
  begins('b')
  await asks('b')
  expect(runs).toEqual([])
  leave()
  leave()
  await vi.advanceTimersByTimeAsync(0)
  expect([runs, places.reserved]).toEqual([['b'], 0])
})

test('the number counts as the user changes it, and nobody who works loses a place', async () => {
  const { is, begins, asks, runs, places } = setup(3)
  for (const name of ['a', 'b', 'c']) begins(name)
  is.agents = 1
  for (const name of ['a', 'b', 'c']) await asks(name)
  expect(runs).toEqual(['a', 'b', 'c'])
  begins('d')
  await asks('d')
  places.ends('a')
  places.ends('b')
  await vi.advanceTimersByTimeAsync(60 * SECOND)
  expect(runs).toEqual(['a', 'b', 'c'])
  is.agents = 2 // heard of at the next look
  await vi.advanceTimersByTimeAsync(5 * SECOND)
  expect(runs).toEqual(['a', 'b', 'c', 'd'])
  begins('e')
  await asks('e')
  is.agents = null // no number at all
  await vi.advanceTimersByTimeAsync(5 * SECOND)
  expect(runs).toEqual(['a', 'b', 'c', 'd', 'e'])
})

test('a task of the user neither waits nor counts, until they hand it over', async () => {
  const { is, begins, asks, runs } = setup(1)
  is.led = (chatId) => !chatId.startsWith('chat-mine')
  for (const name of ['mine-1', 'mine-2', 'a']) {
    begins(name)
    await asks(name)
  }
  expect(runs).toEqual(['mine-1', 'mine-2', 'a'])
  // Now the bot leads all of them: none of these loses its place, and the next one waits for all three.
  is.led = () => true
  begins('b')
  await asks('b')
  await vi.advanceTimersByTimeAsync(60 * SECOND)
  expect(runs).toEqual(['mine-1', 'mine-2', 'a'])
  // They take everything back.
  is.led = () => false
  await vi.advanceTimersByTimeAsync(5 * SECOND)
  expect(runs).toEqual(['mine-1', 'mine-2', 'a', 'b'])
})

test('without a number, as Vecdo begins, nobody waits', async () => {
  const { begins, asks, runs, held } = setup(null)
  const names = Array.from({ length: 30 }, () => randomUUID())
  for (const name of names) {
    begins(name)
    await asks(name)
  }
  expect(runs).toEqual(names)
  expect(held.size).toBe(0)
})

test('several commands of one agent wait together, and the end of its run ends the wait without a place', async () => {
  const { begins, asks, stops, places, runs, ended, held } = setup(1)
  begins('a')
  begins('b')
  await asks('b')
  await asks('b')
  expect(held.size).toBe(1)
  await stops('b')
  expect([runs, ended, held.size]).toEqual([[], ['b', 'b'], 0])
  // What asks after that does not wait either.
  await asks('b')
  expect(ended).toHaveLength(3)
  places.ends('b')
  places.ends('b')
  // The next run of a turn wants its place again, with a run of its own.
  begins('c')
  await asks('c')
  places.ends('a')
  await vi.advanceTimersByTimeAsync(0)
  expect(runs).toEqual(['c'])
  expect(vi.getTimerCount()).toBe(0)
})

test('of all that go on after a restart no more work at once than the user allowed', async () => {
  const { begins, asks, runs, places } = setup(8)
  const names = Array.from({ length: 15 }, (_, n) => `task-${n}`)
  for (const name of names) {
    begins(name)
    await asks(name)
  }
  expect(runs).toEqual(names.slice(0, 8))
  // Those of them that have nothing to do but wait make room for the others.
  for (const name of names.slice(0, 7)) places.waits(name, true)
  await vi.advanceTimersByTimeAsync(11 * SECOND)
  expect(runs).toEqual(names)
})
