import type { Held } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type Beside, CheckQueue } from '../src/check-queue.ts'
import { CommandPlaces } from '../src/command-places.ts'
import { TurnEnded } from '../src/decisions.ts'

// The heavy commands of the agents wait for their turn in the queue of the checks. The clock is pretended, and nothing
// runs here. What the engine does with it is in heavy-turns.test.ts.

const MINUTE = 60_000
const where = { folders: '/work', folder: '/work' }

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-02T03:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

/** The run of an agent, with what its commands are and what the chat hears. */
function run(queue: CheckQueue, chatId: string) {
  const told: (Held | null)[] = []
  const changed = vi.fn()
  const places = new CommandPlaces({ queue, chatId, told: (held) => told.push(held), changed })
  const began: string[] = []
  const ended: string[] = []
  return {
    ...{ places, told, changed, began, ended },
    /** As the engine does it: the command wants to run, waits where it has to, and runs. */
    asks: async (tool: string, line: string) => {
      const place = places.of(tool, line, where)
      void (async () => {
        await place?.comes()
        places.begins(tool)
        began.push(tool)
      })().catch((error) => ended.push(error instanceof TurnEnded ? tool : String(error)))
      await vi.advanceTimersByTimeAsync(0)
      return place
    },
    told1: () => told.at(-1),
  }
}

test('a heavy command waits for its turn and says so, and every other one begins at once', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'pnpm exec vitest run')
  expect(a.began).toEqual(['1'])
  expect(a.told).toEqual([]) // who need not wait says nothing
  await b.asks('2', 'npx tsc --noEmit')
  expect(await b.asks('3', 'git status')).toBeUndefined()
  expect(b.began).toEqual(['3'])
  expect(b.told).toEqual([{ what: 'tsc', since: Date.now(), waitsFor: 'turn' }])
  expect(b.places.isWaiting).toBe(true)
  a.places.ended('1')
  await vi.advanceTimersByTimeAsync(0)
  expect(b.began).toEqual(['3', '2'])
  expect(b.told1()).toBeNull()
  expect([a.places.isBusy, b.places.isBusy, b.places.isWaiting]).toEqual([false, true, false])
  b.places.ended('2')
  expect(b.places.isBusy).toBe(false)
})

test('of several that wait the chat names the one that waits the longest, until none does', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'cargo build')
  const since = Date.now()
  await b.asks('2', 'pytest')
  await vi.advanceTimersByTimeAsync(MINUTE)
  await b.asks('3', 'cargo test')
  expect(b.told1()).toEqual({ what: 'pytest', since, waitsFor: 'turn' })
  a.places.ended('1')
  await vi.advanceTimersByTimeAsync(0)
  expect(b.began).toEqual(['2'])
  expect(b.told1()).toEqual({ what: 'cargo', since: since + MINUTE, waitsFor: 'turn' })
  b.places.ended('2')
  await vi.advanceTimersByTimeAsync(0)
  expect(b.told1()).toBeNull()
})

test('what goes on in the background keeps its place until that job ends, and not only until its step does', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'pnpm exec vitest run')
  a.places.goesOn('1', 'job-1')
  a.places.ended('1') // the CLI says the end of the step, and not of the command
  a.places.jobs(['job-1', 'other'])
  await b.asks('2', 'pytest')
  expect(b.began).toEqual([])
  expect(a.places.isBusy).toBe(true)
  a.places.jobs(['other'])
  await vi.advanceTimersByTimeAsync(0)
  expect(b.began).toEqual(['2'])
  expect(a.places.isBusy).toBe(false)
})

test('one that somebody is asked about gives its place to others, and has one at once when they allow it', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  const place = a.places.of('1', 'pnpm exec vitest run', where)
  expect(await place?.comes()).toBe(false) // it did not wait
  expect(await place?.comes()).toBe(false) // nor is it a second one
  place?.goes()
  await b.asks('2', 'pytest')
  expect(b.began).toEqual(['2'])
  // Whatever runs: what they allowed may be another thing later.
  a.places.begins('1')
  expect([a.places.isBusy, b.places.isBusy]).toEqual([true, true])
  const c = run(queue, 'c')
  await c.asks('3', 'jest')
  b.places.ended('2')
  await vi.advanceTimersByTimeAsync(0)
  expect(c.began).toEqual([]) // both of them count
  a.places.ended('1')
  await vi.advanceTimersByTimeAsync(0)
  expect(c.began).toEqual(['3'])
})

test('says whether the wait took a while, after which what was found of the command may be otherwise', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'pnpm exec vitest run')
  const waited = b.places.of('2', 'pytest', where)?.comes()
  await vi.advanceTimersByTimeAsync(2_000)
  a.places.ended('1')
  expect(await waited).toBe(true)
})

test('no place is kept for good: after twenty minutes others begin, and the agent still works by what it runs', async () => {
  const queue = new CheckQueue({ places: 1, patienceMs: 1_000 * MINUTE })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'pnpm exec vitest run')
  a.places.goesOn('1', 'job-1')
  await b.asks('2', 'pytest')
  await vi.advanceTimersByTimeAsync(19 * MINUTE)
  expect(b.began).toEqual([])
  expect(a.changed).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(MINUTE + 1)
  expect(b.began).toEqual(['2'])
  expect(a.changed).toHaveBeenCalledOnce()
  expect(a.places.isBusy).toBe(true)
  a.places.jobs([])
  expect(a.places.isBusy).toBe(false)
})

test('where its agent has only a moment left, what waits does not run any more, and what it still runs waits for nobody', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b, c] = [run(queue, 'a'), run(queue, 'b'), run(queue, 'c')]
  await a.asks('1', 'pnpm exec vitest run')
  await b.asks('2', 'pytest')
  await c.asks('3', 'jest')
  b.places.hurries()
  await vi.advanceTimersByTimeAsync(0)
  expect([b.ended, b.told1(), b.places.isWaiting]).toEqual([['2'], null, false])
  // What is half done may need one more of them to be taken back.
  await b.asks('4', 'pnpm build')
  expect(b.began).toEqual(['4'])
  a.places.ended('1')
  await vi.advanceTimersByTimeAsync(0)
  expect(c.began).toEqual([]) // it has a place like any other
  b.places.close()
  await vi.advanceTimersByTimeAsync(0)
  expect(c.began).toEqual(['3'])
})

test('the same while the computer is only being measured, in which nobody is told yet that something waits', async () => {
  const computer: { is: ReturnType<Beside> } = { is: 'free' }
  const queue = new CheckQueue({ places: 2, beside: () => computer.is })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'pnpm exec vitest run')
  computer.is = 'unknown'
  await b.asks('2', 'pytest')
  await b.asks('3', 'cargo test')
  expect([b.began, b.told]).toEqual([[], []])
  b.places.hurries()
  await vi.advanceTimersByTimeAsync(0)
  expect(b.ended.toSorted()).toEqual(['2', '3'])
  computer.is = 'free'
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(b.began).toEqual([])
  expect(b.places.isBusy).toBe(false)
})

test('a command that cannot be looked at runs at once, as one of which nothing is known', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'pnpm exec vitest run')
  // Every object has something of this name, over which the words of a line stumbled.
  await b.asks('2', 'constructor && npx jest')
  expect(b.began).toEqual(['2'])
  expect(log).toHaveBeenCalledOnce()
  log.mockRestore()
})

test('what builds first and then stays, like a server, has its place for as long as most builds take', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'next build && next start')
  a.places.goesOn('1', 'job-1')
  await b.asks('2', 'pytest')
  expect(a.places.isBusy).toBe(true)
  await vi.advanceTimersByTimeAsync(3 * MINUTE + 1)
  expect(b.began).toEqual(['2'])
  // Nobody says when it only stays, so from then on its agent counts as one that only waits for it.
  expect(a.places.isBusy).toBe(false)
  expect(a.changed).toHaveBeenCalledOnce()
})

test('the end of a run ends all that waits and frees every place, and what comes after that has none', async () => {
  const queue = new CheckQueue({ places: 2 })
  const [a, b, c] = [run(queue, 'a'), run(queue, 'b'), run(queue, 'c')]
  await a.asks('1', 'pnpm exec vitest run')
  await a.asks('2', 'cargo build')
  await a.asks('3', 'pytest')
  await b.asks('4', 'jest')
  a.places.stops()
  await vi.advanceTimersByTimeAsync(0)
  expect(a.ended).toEqual(['3'])
  expect(a.told1()).toBeNull()
  expect(b.began).toEqual([]) // what it ran is still there
  expect(a.places.over.aborted).toBe(true)
  a.places.close()
  await vi.advanceTimersByTimeAsync(0)
  expect(b.began).toEqual(['4'])
  expect(a.places.isBusy).toBe(false)
  expect(a.places.of('5', 'jest', where)).toBeUndefined()
  await c.asks('6', 'pytest')
  expect(c.began).toEqual(['6'])
  b.places.close()
  c.places.close()
  expect(vi.getTimerCount()).toBe(0)
})

test('one that its CLI takes back while it waits waits no more, and no place is left behind for it', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b, c] = [run(queue, 'a'), run(queue, 'b'), run(queue, 'c')]
  await a.asks('1', 'pnpm exec vitest run')
  await b.asks('2', 'pytest')
  await c.asks('3', 'jest')
  b.places.ended('2') // it never ran, like where the agent that wanted it was stopped
  await vi.advanceTimersByTimeAsync(0)
  expect(b.ended).toEqual(['2'])
  expect(b.told1()).toBeNull()
  expect(b.places.isBusy).toBe(false)
  a.places.ended('1')
  await vi.advanceTimersByTimeAsync(0)
  expect([b.began, c.began]).toEqual([[], ['3']])
  // Also in the very moment in which its turn comes.
  await b.asks('4', 'pytest')
  c.places.ended('3')
  b.places.ended('4')
  await vi.advanceTimersByTimeAsync(0)
  expect(b.ended).toEqual(['2', '4'])
  await a.asks('5', 'pytest')
  expect(a.began).toEqual(['1', '5'])
})

test('a step about which its CLI asks once more has one place, and not two', async () => {
  const queue = new CheckQueue({ places: 1 })
  const [a, b] = [run(queue, 'a'), run(queue, 'b')]
  await a.asks('1', 'pnpm exec vitest run')
  await a.asks('1', 'pnpm exec vitest run')
  expect(a.began).toEqual(['1', '1'])
  // It waits with the second one, and the chat says so also once the first one is gone.
  await b.asks('2', 'pytest')
  await b.asks('2', 'jest')
  expect(b.ended).toEqual(['2'])
  expect(b.told1()).toMatchObject({ what: 'jest' })
  a.places.ended('1')
  await vi.advanceTimersByTimeAsync(0)
  expect(b.began).toEqual(['2'])
})

test('a step that did not run, or that nobody knows, changes nothing of the others', async () => {
  const queue = new CheckQueue({ places: 1 })
  const a = run(queue, 'a')
  a.places.begins('unknown')
  a.places.ended('unknown')
  a.places.goesOn('unknown', 'job')
  a.places.jobs([])
  expect(a.places.isBusy).toBe(false)
  // It was refused before it had a place.
  a.places.of('1', 'pnpm exec vitest run', where)
  a.places.ended('1')
  a.places.begins('1')
  expect(a.places.isBusy).toBe(false)
})
