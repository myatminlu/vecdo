import { z } from 'zod'
import { GoesOn, WaitsYours } from './goes-on.ts'
import type { BotPull } from './index.ts'

// How a task stands, worked out in one place, the engine (apps/engine/src/task-states.ts), as the owner asked on
// 2026-12-30: "Done" only said that the turn of an agent had ended, so a task that still asked them something, or whose
// pull request was still open, stood under "Done" with a check while the Decision Box said 0. Whatever shows how a task
// stands reads this one, so that no two places disagree.
//
// - `works`: an agent works on it, or it goes on in a moment at its turn.
// - `needs`: it cannot go on without the user. This is what the Decision Box counts, also while they handed over
//   everything: it is quiet then, and only shows.
// - `watches`: nobody has to do anything. It waits for something that Vecdo can name, like its checks on GitHub, its pull
//   request, a time or its own tasks.
// - `problem`: it ended without what it was to do, or nothing goes on in it: never shown as done, nor as something that
//   only takes a while.
// - `done`: nothing is open.
//
// It is only for showing: nothing that decides a permission reads it, and no word of an agent, a page or a file makes it
// say that something is settled.

export const TaskIs = z.enum(['new', 'works', 'needs', 'watches', 'problem', 'paused', 'stopped', 'done'])
export type TaskIs = z.infer<typeof TaskIs>

/** What a task waits for, for who sorts by it. */
export const WaitsFor = z.enum([
  // The user: their answer, a yes to a step on their list, or something else that only they do, like a sign-in.
  'answer',
  'step',
  'you',
  // Who looks at a question before the user does: Vecdo Bot, the Decider, or its main chat.
  'bot',
  'decider',
  'main',
  // What goes on without anybody: a limit that resets, a command in the background, the checks of its pull request, the
  // pull request itself, what GitHub says of it, the tasks that it split off, and the time at which it looks again.
  'limit',
  'command',
  'checks',
  'pull',
  'github',
  'tasks',
  'time',
])
export type WaitsFor = z.infer<typeof WaitsFor>

export const TaskState = z.object({
  is: TaskIs,
  /** What it waits for. Missing where it waits for nothing, and for what a client does not know. */
  waitsFor: WaitsFor.optional().catch(undefined),
  /** Why, in a few words of Vecdo, like "Checks run on #12". `null`: the name of the state says all. */
  what: z.string().nullable(),
  /** What others say of it, in one line: the first question of its agent, or an error. Content, and never more than text. */
  detail: z.string().nullable(),
  /** Since when. */
  at: z.int(),
  /** When it goes on by itself, where that is known. */
  until: z.int().optional(),
  /** When GitHub said so last, where that was a while ago, like without the internet. */
  asOf: z.int().optional(),
  /**
   * What the last answer asks the user and nobody has answered: how many things, and since when, by which they put it away
   * (`bot.dropLeft`). Missing for what its agent waits for in the middle of its work.
   */
  asks: z.object({ count: z.int().positive(), at: z.int() }).optional(),
  /**
   * Of one that needs the user: it does not stand still until they answer, because it goes on with what its agent
   * recommends then, all of what it asks or a part of it. Where nothing waits for them (`goesOnWithAll`), `until` is the
   * same time. Missing where all of it waits.
   */
  goesOn: GoesOn.optional().catch(undefined),
  /**
   * The other way round: what waits for them of what it asks, with why, also beside others that go on. Only in a task that
   * goes on without them at all: missing where agents ask first, and in an answer from before that was so.
   */
  stays: WaitsYours.optional().catch(undefined),
  /** How many things its answer only mentions, which nobody has to do. */
  notes: z.int().positive().optional(),
  /**
   * Of one that `watches`: what it waits for does not come by itself either, like a task of it that needs the user. So
   * nothing goes on in it until somebody does something there, and it stands with what rests, not with what is watched.
   */
  rests: z.literal(true).optional().catch(undefined),
  /**
   * Of one that is done: the user ended it themselves (`Chat.enough`), as it was, so that it never looks like one whose
   * agent has finished everything.
   */
  byUser: z.literal(true).optional().catch(undefined),
})
export type TaskState = z.infer<typeof TaskState>

/** Whether a task goes on without the user with all that it asks, so that nothing in it stands still until they answer. */
export const goesOnWithAll = ({ goesOn, asks }: Pick<TaskState, 'goesOn' | 'asks'>): boolean =>
  goesOn !== undefined && goesOn.asks.length >= (asks?.count ?? 0)

/** What each state is called, the same everywhere. */
export const STATE_NAMES: Record<TaskIs, string> = {
  new: 'Not started',
  works: 'Working',
  needs: 'Needs you',
  watches: 'Watching',
  problem: 'Stopped by a problem',
  paused: 'Paused',
  stopped: 'Stopped',
  done: 'Done',
}

/** What a task is called in which nothing goes on and which asks for nothing either, whatever the reason of that is. */
export const ON_HOLD = 'On hold'

/**
 * Whether a task is on hold: paused, stopped, not started, or waiting for something that does not come by itself. Nobody
 * watches it, so it never stands among those that wait for something, as the owner saw on 2027-01-01, when 13 of the 19
 * tasks under "Watching" were these.
 */
export const isOnHold = ({ is, rests }: Pick<TaskState, 'is' | 'rests'>): boolean =>
  is === 'paused' || is === 'stopped' || is === 'new' || (is === 'watches' && rests === true)

/** What the state of a task is called, where it is said in words: one that only rests is not watched. */
export const nameOfState = ({ is, rests }: Pick<TaskState, 'is' | 'rests'>): string =>
  is === 'watches' && rests ? ON_HOLD : STATE_NAMES[is]

/**
 * Whether a task needs the user only to bring its pull request on, like to merge it: nobody asks them that and no agent
 * waits for it, so it stands after what somebody does.
 */
export const needsForPull = ({ is, waitsFor }: Pick<TaskState, 'is' | 'waitsFor'>): boolean =>
  is === 'needs' && waitsFor === 'pull'

/**
 * How a pull request stands, as GitHub says it: one of these for each, so that its mark is the same wherever a client shows
 * one. `none`: open, and no checks ran on it. `merged` says that it went into its branch, never that anybody has it already.
 */
export const PullIs = z.enum(['draft', 'running', 'none', 'green', 'red', 'conflicts', 'merged', 'closed'])
export type PullIs = z.infer<typeof PullIs>

/** What counts of a pull request where only one thing of it shows: what holds it up most. */
export function pullIs({ state, conflicts, draft }: Pick<BotPull, 'state' | 'conflicts' | 'draft'>): PullIs {
  if (state === 'merged' || state === 'closed') return state
  if (conflicts) return 'conflicts'
  return draft && (state === 'green' || state === 'none') ? 'draft' : state
}

/** The same in words, for the pointer that rests on such a mark and for who hears the screen. */
export const PULL_NAMES: Record<PullIs, string> = {
  draft: 'A draft',
  running: 'Checks run',
  none: 'Open, no checks ran',
  green: 'Checks passed, not merged yet',
  red: 'Checks failed',
  conflicts: 'Has conflicts',
  merged: 'Merged, maybe not released yet',
  closed: 'Closed without being merged',
}

/**
 * The same as a sentence about its task, like "Checks run on #12", by the engine and by who shows such a mark beside it: what
 * is exactly this needs no second word there, and what says more is never left out.
 */
export const PULL_STANDS: Record<PullIs, (name: string) => string> = {
  draft: (name) => `${name} is a draft`,
  running: (name) => `Checks run on ${name}`,
  none: (name) => `${name} is open, not merged yet`,
  green: (name) => `${name} is green, not merged yet`,
  red: (name) => `Checks failed on ${name}`,
  conflicts: (name) => `${name} has conflicts`,
  merged: (name) => `${name} was merged`,
  closed: (name) => `${name} was closed without being merged`,
}

/** What there is to do with one that only waits for somebody who merges it. */
export const toMerge = (name: string): string => `Merge ${name}`

/** A pull request of a task, for whatever links to it. */
export const TaskPull = z.object({
  number: z.int(),
  /** Its address, by which it is found in what somebody wrote: the number alone is another one in another repository. */
  url: z.string(),
  title: z.string(),
  is: PullIs,
  /** Since when. */
  at: z.int(),
  /** When GitHub said so last, where that was a while ago, like without the internet: it may be otherwise by now. */
  asOf: z.int().optional(),
})
export type TaskPull = z.infer<typeof TaskPull>
