import {
  type BotGoal,
  type GoalPull,
  type GoalStands,
  type StandsIs,
  type StepIs,
  type StepStands,
  standsInOrder,
  stepStandsLine,
} from '@vecdo/protocol'
import { untilWord } from './plan.ts'

// How the goals of Vecdo Bot and their steps stand, for their marks and the line of each (GoalStands.tsx). The engine works
// it out, and the words are those of the protocol (goal-stands.ts there), the same in every client. An older engine only
// says how its steps are: then the same marks say that and no more, like that something waits, but not for whom. No React
// here, so that tests can check it.

type Step = BotGoal['steps'][number]
type AnyStep = Pick<Step, 'done' | 'now'>

/** How a step stands, by the engine. One that says nothing of it has only the tick of the bot. */
export const stepIs = ({ now, done }: AnyStep): StepIs => now?.is ?? (done ? 'done' : 'open')

const NOBODY = { detail: null, at: null, until: null, opens: null }

/** The same of an older engine. That it waits for the user it did not tell from other waiting, so neither does this. */
const OLDER: Record<Exclude<StepIs, 'done' | 'untested'>, StandsIs> = {
  ...{ look: 'look', stuck: 'look', works: 'works', checks: 'waits', waits: 'waits', open: 'next' },
}

/** Who or what has to do something next in a step. `null`: it needs nothing any more. */
export function standsOfStep(step: AnyStep): StepStands | null {
  const { now } = step
  const is = stepIs(step)
  if (is === 'done' || is === 'untested') return null
  if (!now) return { ...NOBODY, is: 'next', what: 'Not done yet' }
  if (now.stands) return now.stands
  const { what, at, until } = now
  return { ...NOBODY, is: is === 'waits' && until !== null ? 'later' : OLDER[is], what, at, until }
}

/** How a goal that is not over stands. */
export function standsOf({ now, steps }: BotGoal): GoalStands {
  if (now?.stands) return now.stands
  const open = steps.flatMap((step) => {
    const stands = standsOfStep(step)
    return stands ? [{ step: step.text as string | null, stands }] : []
  })
  const of = (is: StandsIs) => open.filter(({ stands }) => stands.is === is)
  const all = (is: StandsIs, what: string, more: Partial<StepStands> = {}) => ({
    ...{ step: null, stands: { ...NOBODY, is, what, ...more } },
  })
  const { stuck = null, why = null } = now ?? {}
  const [works, next] = [of('works'), of('next')]
  const { step, stands } =
    of('look')[0] ??
    (stuck && all('look', stuck.what, { at: stuck.at })) ??
    works[0] ??
    (why && all(why.until === null ? 'waits' : 'later', why.what, { at: why.at, until: why.until })) ??
    of('later')[0] ??
    of('waits')[0] ??
    next[0] ??
    all('next', steps.length === 0 ? 'No steps yet' : 'All of its steps are over')
  const first = works[0]?.step
  return {
    ...{ ...stands, step, also: null },
    works: first ? { step: first, of: works.length } : null,
    next: next.find((one) => one.step !== step)?.step ?? null,
  }
}

/** What stands beside the name of a step: what it waits for or how it ended, and since when. */
export function stepSays(step: AnyStep, now: number): string {
  const stands = standsOfStep(step)
  if (!stands) return [step.now?.what, step.now?.at && untilWord(step.now.at, now)].filter(Boolean).join(' · ')
  // When it goes on says more than since when it waits, and what nobody has begun has no time.
  const since = stands.at !== null && !['later', 'next', 'off'].includes(stands.is)
  return [stepStandsLine(stands, now), since && `since ${untilWord(stands.at ?? now, now)}`].filter(Boolean).join(' · ')
}

/**
 * The pull request of a step: that of its task, or the one that it waits for. Its address the engine has from GitHub, and
 * another kind of address is never opened.
 */
export function pullOfStep(step: AnyStep): Pick<GoalPull, 'number' | 'url'> | null {
  const opens = standsOfStep(step)?.opens
  return webPull(step.now?.pull) ?? webPull(opens?.kind === 'pull' ? opens : null)
}

export const webPull = <T extends Pick<GoalPull, 'url'>>(pull: T | null | undefined): T | null =>
  pull && /^https:\/\//i.test(pull.url) ? pull : null

/** So many steps have a piece of the bar each. Of more, those that stand the same are one piece. */
const PIECES = 24

/** What a piece of the bar is of: a step that is over, or how one stands. */
export type PieceIs = 'done' | 'untested' | StandsIs
const ORDER: readonly PieceIs[] = [
  'done',
  'untested',
  'look',
  'needs',
  'works',
  'later',
  'waits',
  'next',
  'paused',
  'off',
]

export interface Piece {
  key: string
  is: PieceIs
  /** How many steps it is for. */
  of: number
}

export function pieces(steps: readonly AnyStep[]): Piece[] {
  const all = steps.map((step): PieceIs => standsOfStep(step)?.is ?? (stepIs(step) === 'done' ? 'done' : 'untested'))
  if (all.length <= PIECES) return all.map((is, index) => ({ key: String(index), is, of: 1 }))
  return ORDER.flatMap((is) => {
    const of = all.filter((one) => one === is).length
    return of > 0 ? [{ key: is, is, of }] : []
  })
}

/**
 * Of many steps the few that show first: what needs somebody or goes on now, and the one that comes next, at their places
 * in the list. What is over and what nobody has begun shows with the others.
 */
export function firstSteps(steps: readonly AnyStep[], most: number): ReadonlySet<number> {
  const open = steps.flatMap((step, place) => {
    const is = standsOfStep(step)?.is
    return is && is !== 'off' ? [{ place, is }] : []
  })
  const next = open.find(({ is }) => is === 'next')
  const now = standsInOrder(
    open.filter(({ is }) => is !== 'next'),
    ({ is }) => is,
  )
  const first = next ? [...now.slice(0, most - 1), next] : now.slice(0, most)
  return new Set(first.map(({ place }) => place))
}
