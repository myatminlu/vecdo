import { expect, test } from 'vitest'
import { BOT, FLOOD, FLOOD_MS, ROUNDS, type Round, ToAndFro } from '../src/to-and-fro.ts'

// What goes round among the tasks that write to each other. How the engine tells it stands in vecdo-bot-brakes.test.ts.

const MINUTE = 60_000
/** Who writes to whom, in turn, a minute or so apart. What was told of it, with the number of the message. */
function told(messages: readonly [from: string, to: string][], { apart = 2 * MINUTE, wrote = {} } = {}) {
  const seen = new ToAndFro()
  const words: Record<string, number> = wrote
  const all: (Round & { at: number })[] = []
  for (const [n, [from, to]] of messages.entries()) {
    const round = seen.wrote(from, to, (n + 1) * apart, (id) => words[id] ?? null)
    if (round) all.push({ ...round, at: n + 1 })
  }
  return all
}
const repeat = <T>(times: number, ...some: T[]): T[] => Array.from({ length: times }, () => some).flat()

test('two that write to each other are told, once, and again only after twice as many rounds', () => {
  const rounds = told(repeat<[string, string]>(30, ['a', 'b'], ['b', 'a']))
  expect(rounds.map(({ is, times }) => [is, times])).toEqual([
    ['round', ROUNDS],
    ['round', 2 * ROUNDS],
    ['round', 4 * ROUNDS],
  ])
  expect(rounds[0]?.chatIds.toSorted()).toEqual(['a', 'b'])
  // The first one comes by for the sixth time with the twelfth message.
  expect(rounds[0]?.at).toBe(2 * ROUNDS)
})

test('a ring of three is found too, and who only began it is not in it', () => {
  const [first] = told([['main', 'a'], ...repeat<[string, string]>(ROUNDS + 1, ['a', 'b'], ['b', 'c'], ['c', 'a'])])
  expect(first).toMatchObject({ is: 'round', times: ROUNDS })
  expect(first?.chatIds.toSorted()).toEqual(['a', 'b', 'c'])
})

test('Vecdo Bot that writes to a task again and again goes round with it', () => {
  const [first, ...more] = told(repeat<[string, string]>(ROUNDS + 1, [BOT, 'a']))
  expect(first).toMatchObject({ is: 'round', times: ROUNDS, chatIds: [BOT, 'a'] })
  expect(more).toEqual([])
})

test('many tasks that each write to one, and one that writes to many, are no round', () => {
  const many = Array.from({ length: 40 }, (_, n) => `task ${n}`)
  expect(told(many.map((task) => [task, 'release']))).toEqual([])
  expect(told(many.map((task) => ['main', task]))).toEqual([])
  // Each result is answered once, which goes round with none of them.
  expect(
    told(
      many.flatMap((task): [string, string][] => [
        [task, 'release'],
        ['release', task],
      ]),
    ),
  ).toEqual([])
})

test('words of the user begin it anew, wherever in it they write', () => {
  const messages = repeat<[string, string]>(ROUNDS, ['a', 'b'], ['b', 'a'])
  expect(told(messages)).toHaveLength(1)
  for (const id of ['a', 'b']) expect(told(messages, { wrote: { [id]: 13 * MINUTE } })).toEqual([])
  // What a day ago led to it counts no more.
  expect(told(messages, { apart: 25 * 60 * MINUTE })).toEqual([])
})

test('one that writes on and on without an answer is told, and seldom', () => {
  const on = repeat<[string, string]>(4 * FLOOD, ['a', 'b'])
  const floods = told(on, { apart: 100 })
  expect(floods.map(({ is, times }) => [is, times])).toEqual([
    ['flood', FLOOD],
    ['flood', 2 * FLOOD],
    ['flood', 4 * FLOOD],
  ])
  expect(floods[0]?.chatIds).toEqual(['a', 'b'])
  // The same many over a day are only work.
  expect(told(on, { apart: FLOOD_MS / 5 })).toEqual([])
})
