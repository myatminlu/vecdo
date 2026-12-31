import { z } from 'zod'

// How a goal goes on that the user gave Vecdo Bot, as the owner asked on 2026-12-26: at the end of its chat, where it changes
// in its place, and a report at the end. The steps are the todo list of the bot, and how each stands is what the engine
// knows from its own database and from GitHub (apps/engine/src/bot-goals.ts), never what an agent says of its work. There
// is no percent and no guess of when it is done, because nobody knows either.

/**
 * How a step stands. `done`: the bot ticked it, its task ended well, checks passed, and nothing speaks against it.
 * `untested`: the same without any check that passed. `look`: it is said to be done, but the engine knows something
 * against that. `works`: an agent works on it. `checks`: its work ended, and its checks still run or wait. `waits`: it
 * waits for the user, or for a time that is known. `stuck`: nothing goes on there by itself. `open`: not begun, or its
 * task ended and the bot has not ticked it.
 */
export const StepIs = z.enum(['done', 'untested', 'look', 'works', 'checks', 'waits', 'stuck', 'open'])
export type StepIs = z.infer<typeof StepIs>

/** The pull request of a step, as GitHub gave it to the engine: never an address that an agent wrote. */
export const GoalPull = z.object({
  number: z.int(),
  url: z.string(),
  state: z.enum(['green', 'red', 'running', 'none', 'merged', 'closed']),
})
export type GoalPull = z.infer<typeof GoalPull>

export const StepNow = z.object({
  is: StepIs,
  /** How it stands, in the words of the engine. */
  what: z.string(),
  /** Since when it is so. `null`: nobody knows. */
  at: z.int().nullable(),
  /** When it goes on by itself, like at the reset of a limit. */
  until: z.int().nullable(),
  pull: GoalPull.nullable(),
  /** The user ended its task themselves (enough.ts): it is over as it is, neither failed nor given up. */
  ended: z.literal(true).optional().catch(undefined),
})
export type StepNow = z.infer<typeof StepNow>

/** How all of a goal stands, beside its steps. */
export const GoalNow = z.object({
  id: z.uuid(),
  /** Since when it is on the list. */
  since: z.int(),
  /** Why it takes long, the first reason that counts, in the words of the engine. */
  why: z.object({ what: z.string(), at: z.int().nullable(), until: z.int().nullable() }).nullable(),
  /** Nothing goes on in it by itself any more, since when, with what is in the way. */
  stuck: z.object({ at: z.int(), what: z.string() }).nullable(),
  /** Every step is over, and the chat has its report. */
  reported: z.boolean(),
})
export type GoalNow = z.infer<typeof GoalNow>

const Place = z.uuid().nullable()

/** What came out of a goal, as things stood when it was told. Words of others in it are content: text and nothing more. */
export const GoalReport = z.object({
  from: z.int(),
  to: z.int(),
  steps: z.array(
    StepNow.pick({ is: true, what: true, pull: true, ended: true }).extend({ text: z.string(), workspaceId: Place }),
  ),
  /** Pictures that its tasks showed, kept with the files of their chats (`attachment.read`). */
  pictures: z.array(
    z.object({
      file: z.object({ id: z.uuid(), name: z.string(), mediaType: z.string(), size: z.int().min(0) }),
      title: z.string().nullable(),
      workspaceId: Place,
    }),
  ),
  /** What else its tasks handed over, by name. It opens in the chat of its task. */
  made: z.array(z.object({ kind: z.enum(['file', 'folder', 'link', 'page']), title: z.string(), workspaceId: Place })),
  /** What was decided in the user's place, the last ones, and how many there were in all. */
  decided: z.array(
    z.object({
      by: z.enum(['bot', 'vecdo', 'decider']),
      title: z.string(),
      answer: z.string(),
      why: z.string().nullable(),
      /** How to go back, in the words of the bot. */
      back: z.string().nullable(),
      /** Vecdo kept first what went, and Undo in the chat of the task puts it back. */
      undo: z.boolean(),
      workspaceId: Place,
    }),
  ),
  decidedOf: z.int().min(0),
  /** How many steps the bot took off its list before they were done. They are in `left`, and nothing counts them as done. */
  out: z.int().min(0),
  /** What was not done, besides the steps that say so themselves, and why. */
  left: z.array(z.object({ text: z.string(), why: z.string(), workspaceId: Place })),
})
export type GoalReport = z.infer<typeof GoalReport>

type Steps = readonly { now?: Pick<StepNow, 'is' | 'ended'> | undefined }[]

/** Whether a step needs nothing any more. */
export const isStepOver = (is: StepIs | undefined): boolean => is === 'done' || is === 'untested'

export interface GoalCounts {
  of: number
  done: number
  untested: number
  /** What the user ended themselves before it was tested, which is not `untested`: they wanted it so. */
  ended: number
}

export function goalCounts(steps: Steps): GoalCounts {
  const number = (is: StepIs) => steps.filter(({ now }) => now?.is === is).length
  const ended = steps.filter(({ now }) => now?.is === 'untested' && now.ended).length
  return { of: steps.length, done: number('done'), untested: number('untested') - ended, ended }
}

/** The steps in numbers, like "2 of 5 steps done · 1 not tested". Never more than the engine knows. */
export function goalWords({ of, done, untested, ended }: GoalCounts): string {
  if (of === 0) return 'No steps yet'
  const all =
    done === of
      ? of === 1
        ? 'Its step is done'
        : `All ${of} steps done`
      : `${done} of ${of} ${of === 1 ? 'step' : 'steps'} done`
  return [all, ended > 0 && `${ended} ended by you`, untested > 0 && `${untested} not tested`]
    .filter(Boolean)
    .join(' · ')
}

const GOES_ON: readonly StepIs[] = ['works', 'checks', 'waits', 'look', 'stuck']

/** The steps that something is happening with now, or should be, those that work first. */
export const stepsNow = <T extends Steps[number]>(steps: readonly T[]): T[] =>
  GOES_ON.flatMap((is) => steps.filter(({ now }) => now?.is === is))

/** The first step that nobody has begun. */
export const stepNext = <T extends Steps[number]>(steps: readonly T[]): T | null =>
  steps.find(({ now }) => now?.is === 'open') ?? null

/** How to take back what a goal changed, by what the engine knows of it. */
export function goalBack({ steps, decided }: Pick<GoalReport, 'steps' | 'decided'>): string[] {
  const numbers = (state: (pull: GoalPull) => boolean) =>
    [...new Set(steps.flatMap(({ pull }) => (pull && state(pull) ? [`#${pull.number}`] : [])))].join(', ')
  const merged = numbers(({ state }) => state === 'merged')
  const open = numbers(({ state }) => state !== 'merged' && state !== 'closed')
  const undo = decided.filter((one) => one.undo).length
  return [
    merged && `Merged: ${merged}. “Revert” on its page on GitHub takes it out of the main branch again.`,
    open && `Not merged: ${open}. Close it on GitHub, and nothing of it gets into the main branch.`,
    undo > 0 &&
      `Vecdo kept first what went ${undo === 1 ? 'once' : `${undo} times`}. Undo in the chat of its task puts it back.`,
  ].filter((line) => typeof line === 'string' && line !== '') as string[]
}
