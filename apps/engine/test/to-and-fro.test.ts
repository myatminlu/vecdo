import { expect, test } from 'vitest'
import { BOT, ONE_WAY, ROUNDS, type Round, ToAndFro } from '../src/to-and-fro.ts'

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

test('one that starts the other again and again, which only finishes, is told, like a main chat that is woken for that', () => {
  const [first, second, ...more] = told(repeat<[string, string]>(2 * ONE_WAY, ['main', 'a']))
  expect(first).toMatchObject({ is: 'oneWay', times: ONE_WAY, chatIds: ['main', 'a'], at: ONE_WAY })
  expect(second).toMatchObject({ is: 'oneWay', times: 2 * ONE_WAY })
  expect(more).toEqual([])
  // Vecdo Bot is woken the same way.
  expect(told(repeat<[string, string]>(ONE_WAY, [BOT, 'a']))).toMatchObject([
    { is: 'oneWay', times: ONE_WAY, chatIds: [BOT, 'a'] },
  ])
})

test('a message of Vecdo Bot neither completes nor ends a round of the tasks that it writes to', () => {
  const both: [string, string][] = [
    ['a', 'b'],
    ['b', 'a'],
  ]
  // Right before the round that is told, and in every one before.
  for (const messages of [
    [...repeat(ROUNDS - 1, ...both), [BOT, 'a'] as [string, string], ...both],
    repeat(ROUNDS, ...both, [BOT, 'a'] as [string, string]),
  ]) {
    const rounds = told(messages)
    expect(rounds).toMatchObject([{ is: 'round', times: ROUNDS }])
    expect(rounds[0]?.chatIds.toSorted()).toEqual(['a', 'b'])
    expect(messages[(rounds[0]?.at ?? 0) - 1]).toEqual(['b', 'a'])
  }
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

test('one that writes on and on without an answer is told, however slowly, and seldom', () => {
  const on = repeat<[string, string]>(4 * ONE_WAY, ['a', 'b'])
  for (const apart of [100, 2 * MINUTE, 60 * MINUTE]) {
    const all = told(on, { apart })
    expect(all.map(({ is, times }) => [is, times])).toEqual([
      ['oneWay', ONE_WAY],
      ['oneWay', 2 * ONE_WAY],
      ['oneWay', 4 * ONE_WAY],
    ])
    expect(all[0]?.chatIds).toEqual(['a', 'b'])
  }
  // Words of the user in between begin it anew, and one answer of the other makes no round of it.
  expect(told(on.slice(0, ONE_WAY + 5), { wrote: { b: 11 * MINUTE } })).toMatchObject([{ at: 5 + ONE_WAY }])
  expect(told([['b', 'a'], ...on.slice(0, ONE_WAY + 1)])).toMatchObject([{ is: 'oneWay', times: ONE_WAY }])
})
