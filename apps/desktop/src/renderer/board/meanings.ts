import { type GoalStands, type StandsIs, standsCounts, stateOf } from '@vecdo/protocol'
import type { MarkIs } from '../parts/task-marks.ts'
import { type BoardCard, type BoardColumn, type ColumnIs, type KINDS, type KindIs, NOTHING_IN } from './plan.ts'

// What "Watching", "Done" and "Goals" mean beside the chat of Vecdo Bot, as the owner asked on 2027-01-01, because their
// names, marks and numbers alone said too little. The list keeps its few words: each says it in a card at its name, and in
// one line above what it has once it is open (Meaning.tsx). All of these words are Vecdo's own, so nothing that a task or
// the bot wrote stands in them, and each has to be true of every task that it counts: who stopped one is not said, because
// Vecdo Bot and other agents stop some too. No React here, so that tests can check it.

/** Those of a part that are alike: with which mark, how many, and what they have in common. */
export interface Alike<Mark> {
  is: string
  mark: Mark
  of: number
  /** In the card, after their number. */
  words: string
  /** In the line of the open part, where what it has says the rest. `null`: they are not in that. */
  short: string | null
}

export interface Meaning<Mark> {
  /** What a task or a goal stands there for, in one sentence. */
  says: string
  alike: Alike<Mark>[]
  /** What the line says of all of them, after their numbers. */
  all: string | null
}

/** The same with other marks, like with what the window draws for them. */
export const withMarks = <From, To>({ alike, ...rest }: Meaning<From>, markOf: (mark: From) => To): Meaning<To> => ({
  ...rest,
  alike: alike.map((one) => ({ ...one, mark: markOf(one.mark) })),
})

/** The same of one and of several. */
type Words = readonly [one: string, many: string]
const wordsFor = (of: number, [one, many]: Words): string => (of === 1 ? one : many)

/**
 * What the tasks of a group do meanwhile. `unmerged`: nothing brings their pull request on by itself. `waits`: they go on
 * once something comes. `rests`: nothing goes on in them until somebody wants it. `ended`: nothing is open in them.
 * `said`: the user said that they are done, whatever was open.
 */
type Does = 'unmerged' | 'waits' | 'rests' | 'ended' | 'said'
type KindIn<C extends ColumnIs> = { [K in KindIs]: (typeof KINDS)[K]['column'] extends C ? K : never }[KindIs]

/** Each group of the two columns has to be here: one that is not would be counted nowhere. */
const DOES: Partial<Record<KindIs, Does>> = {
  ...{ green: 'unmerged', unchecked: 'unmerged', draft: 'unmerged' },
  ...{ checks: 'waits', limit: 'waits', command: 'waits', tasks: 'waits' },
  ...{ first: 'waits', github: 'waits', time: 'waits', other: 'waits' },
  ...{ paused: 'rests', stopped: 'rests', new: 'rests' },
  ...{ merged: 'ended', closed: 'ended', finished: 'ended', marked: 'said' },
} satisfies Record<KindIn<'watches' | 'done'>, Does>

const WATCHES: readonly { is: Does; mark: MarkIs; words: Words; short: Words }[] = [
  {
    ...{ is: 'unmerged', mark: 'watches', short: ['is not merged yet', 'are not merged yet'] },
    words: ['has a pull request that nobody has merged yet', 'have a pull request that nobody has merged yet'],
  },
  {
    ...{ is: 'waits', mark: 'watches', short: ['waits for something', 'wait for something'] },
    words: [
      'waits for something, like checks, a limit or a time',
      'wait for something, like checks, a limit or a time',
    ],
  },
  {
    ...{ is: 'rests', mark: 'paused', short: ['rests', 'rest'] },
    words: ['rests: it is paused or stopped, or has not begun', 'rest: they are paused or stopped, or have not begun'],
  },
]

/**
 * What a column of the Board means, with how many of its tasks are alike. `null`: its name and what stands open in it say
 * that already. The numbers together are always that of the column.
 */
export function meaningOf(
  { is, groups, older }: Pick<BoardColumn, 'is' | 'groups' | 'older'>,
  now = Date.now(),
): Meaning<MarkIs> | null {
  if (is !== 'watches' && is !== 'done') return null
  /** What is older than a week is only ever of what rests or is over. */
  const ofOlder = ({ task }: BoardCard): Does =>
    is === 'watches' ? 'rests' : stateOf(task.chat).byUser ? 'said' : 'ended'
  const those = (does: Does): readonly BoardCard[] => [
    ...groups.filter((group) => DOES[group.is] === does).flatMap(({ cards }) => cards),
    ...older.filter((card) => ofOlder(card) === does),
  ]
  if (groups.length + older.length === 0) return { says: NOTHING_IN[is], alike: [], all: null }
  if (is === 'done') return ofDone(those('ended'), those('said'), now)
  const alike = WATCHES.flatMap(({ is, mark, words, short }) => {
    const of = those(is).length
    return of > 0 ? [{ is, mark, of, words: wordsFor(of, words), short: wordsFor(of, short) }] : []
  })
  const unmerged = alike.some((one) => one.is === 'unmerged')
  const says = `Nobody has to do anything here${unmerged ? ', but for the open pull requests' : ''}.`
  return { says, alike, all: null }
}

const SAID: Words = ['is done because you said so', 'are done because you said so']

function ofDone(ended: readonly BoardCard[], said: readonly BoardCard[], now: number): Meaning<MarkIs> {
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  const today = ended.filter(({ at }) => at >= midnight).length
  const before = ended.length - today
  const all: readonly Alike<MarkIs>[] = [
    { is: 'today', mark: 'done', of: today, words: 'finished today', short: 'finished today' },
    { is: 'before', mark: 'done', of: before, words: 'finished before, newest first', short: null },
    {
      ...{ is: 'said', mark: 'marked', of: said.length },
      ...{ words: wordsFor(said.length, SAID), short: wordsFor(said.length, SAID) },
    },
  ]
  const open = 'Nothing is open in these tasks'
  return {
    // What was open in one of which they said so stands in its chat, and may be open still, like its pull request.
    says:
      said.length === 0
        ? `${open}.`
        : ended.length === 0
          ? 'You said that these are done.'
          : `${open}, or you said that they are done.`,
    alike: all.filter(({ of }) => of > 0),
    all: said.length > 0 ? null : `nothing is open in ${ended.length === 1 ? 'it' : 'them'}`,
  }
}

const GOALS: Record<StandsIs, { words: Words; short: Words }> = {
  needs: { words: ['needs you', 'need you'], short: ['needs you', 'need you'] },
  look: {
    words: ['needs a look: something failed or stands still', 'need a look: something failed or stands still'],
    short: ['needs a look', 'need a look'],
  },
  works: { words: ['an agent works on it now', 'an agent works on them now'], short: ['works', 'work'] },
  next: {
    words: ['comes next: the bot goes on with it by itself', 'come next: the bot goes on with them by itself'],
    short: ['comes next', 'come next'],
  },
  later: {
    words: ['goes on by itself when its time comes', 'go on by themselves when their time comes'],
    short: ['goes on later', 'go on later'],
  },
  waits: {
    words: ['waits for something, like checks or a pull request', 'wait for something, like checks or a pull request'],
    short: ['waits for something', 'wait for something'],
  },
  paused: { words: ['rests: it is paused or stopped', 'rest: they are paused or stopped'], short: ['rests', 'rest'] },
  off: { words: ['is put off, as Vecdo Bot wrote', 'are put off, as Vecdo Bot wrote'], short: ['put off', 'put off'] },
}

/** The same of the goals of Vecdo Bot, by how those stand that are not over, as their marks at the name say it. */
export const meaningOfGoals = (goals: readonly Pick<GoalStands, 'is'>[]): Meaning<StandsIs> => ({
  says: 'What you asked Vecdo Bot to carry to its end.',
  alike: standsCounts(goals).map(({ is, of }) => {
    const { words, short } = GOALS[is]
    return { is, mark: is, of, words: wordsFor(of, words), short: wordsFor(of, short) }
  }),
  all: null,
})
