import {
  type BotGoal,
  type ChatEvent,
  type GoalPull,
  type GoalReport,
  goalBack,
  goalCounts,
  goalWords,
  isStepOver,
  type StepIs,
  type StepNow,
  stepNext,
  stepsNow,
} from '@vecdo/protocol'
import type { EngineData } from '../state/engine-state.ts'
import { lookedAfter, untilWord } from './plan.ts'

// The words and the rows of a goal of Vecdo Bot in the window (page "bot-goal-progress", design 1). How it stands is what
// the engine says (`BotGoal.now`), never a tick of the bot, and nothing here guesses how much of it is done or when it ends.

/** A goal as the engine knows it. An older one does not say how its goals stand, and those show only on the board. */
export type KnownBotGoal = BotGoal & { now: NonNullable<BotGoal['now']> }

/** The goals that have a card in the chat: one whose report is there already has none any more. */
export const goalsOnCards = (goals: readonly BotGoal[]): KnownBotGoal[] =>
  goals.filter((goal): goal is KnownBotGoal => goal.now !== undefined && !goal.now.reported)

/**
 * The chats that Vecdo Bot looks after for a goal that still goes on: the tasks of its steps, and what those split off.
 * That one of them failed or was answered is told on the card of the goal, which calls the user only when all of it is
 * done or nothing goes on any more. Of an engine that does not say how its goals stand there are none.
 */
export function inGoals(data: Pick<EngineData, 'bot' | 'projects' | 'workspaces' | 'chats'>): Set<string> {
  const goals = goalsOnCards(data.bot?.board.goals ?? [])
  const found = new Set(goals.flatMap(({ steps }) => steps.flatMap(({ task }) => task?.chatId ?? [])))
  if (found.size === 0) return found
  const leadOf = new Map(data.workspaces.map(({ id, leadChatId }) => [id, leadChatId]))
  // A main chat comes before the tasks that it split off, however deep they go.
  for (let before = -1; before !== found.size; ) {
    before = found.size
    for (const { id, workspaceId } of data.chats) if (found.has(leadOf.get(workspaceId) ?? '')) found.add(id)
  }
  const looked = lookedAfter(data)
  return new Set([...found].filter((id) => looked.has(id)))
}

/** More goals than this show as a line each at first, so that the chat above them stays in sight. */
export const OPEN_GOALS = 2

/** How a step stands in a few words, for its mark and for who does not see it. */
export const STEP_WORDS: Record<StepIs, string> = {
  done: 'Done',
  untested: 'Not tested',
  look: 'Needs a look',
  works: 'Works',
  checks: 'Checks run',
  waits: 'Waits',
  stuck: 'Stuck',
  open: 'Not done yet',
}

/** So many steps have a piece of the bar each. Of more, those that stand the same are one piece. */
const PIECES = 24
const ORDER: readonly StepIs[] = ['done', 'untested', 'look', 'stuck', 'waits', 'checks', 'works', 'open']

export interface Piece {
  key: string
  is: StepIs
  /** How many steps it is for. */
  of: number
}

export function pieces(steps: readonly { now?: Pick<StepNow, 'is'> | undefined }[]): Piece[] {
  const all = steps.map(({ now }) => now?.is ?? 'open')
  if (all.length <= PIECES) return all.map((is, index) => ({ key: String(index), is, of: 1 }))
  return ORDER.flatMap((is) => {
    const of = all.filter((one) => one === is).length
    return of > 0 ? [{ key: is, is, of }] : []
  })
}

/** Since when something is so, or when it goes on by itself, where that is known and still to come. */
export function whenWords({ at, until }: Pick<StepNow, 'at' | 'until'>, now: number): string | null {
  if (until !== null && until > now) return `goes on at ${untilWord(until, now)}`
  return at === null ? null : `since ${untilWord(at, now)}`
}

/** The time beside a step of the list. One that nobody has begun has none, and one that is over only when it was that. */
export const stepWhen = (step: StepNow, now: number): string | null =>
  step.is === 'open' || step.at === null ? null : isStepOver(step.is) ? untilWord(step.at, now) : whenWords(step, now)

export interface GoalRow {
  name: 'Now' | 'Next' | 'Why' | 'Stuck'
  text: string
  /** How it is there, beside what it is. */
  rest: string | null
}

/** What stands on the card below its count: what happens now, what comes next, and what holds it up. */
export function goalRows({ steps, now: stands }: KnownBotGoal, now: number): GoalRow[] {
  const going = stepsNow(steps)
  const [first] = going
  const next = stepNext(steps)
  const { why, stuck } = stands
  const reason = stuck ? { what: stuck.what, at: stuck.at, until: null } : why
  // What holds it up is said once: below, with since when.
  const how = first?.now && first.now.what !== reason?.what ? [first.now.what, whenWords(first.now, now)] : []
  const more = going.length > 1 ? `${going.length - 1} more` : null
  const rows: (GoalRow | null)[] = [
    first ? { name: 'Now', text: first.text, rest: [...how, more].filter(Boolean).join(' · ') || null } : null,
    next ? { name: 'Next', text: next.text, rest: first || !next.now ? null : next.now.what } : null,
    reason ? { name: stuck ? 'Stuck' : 'Why', text: reason.what, rest: whenWords(reason, now) } : null,
  ]
  return rows.filter((row) => row !== null)
}

/** The mark of a goal as a whole, for the line that it folds to: only what the user should look at has one. */
export const goalTone = ({ now: { stuck }, steps }: KnownBotGoal): 'stuck' | 'waits' | null =>
  stuck ? 'stuck' : steps.some(({ now }) => now?.is === 'waits') ? 'waits' : null

/** How far it is. */
export const goalCount = ({ steps }: Pick<BotGoal, 'steps'>): string => goalWords(goalCounts(steps))

/** How many steps are over and how many there are, for the board. An older engine only has the ticks of the bot. */
export function overOf({ steps }: Pick<BotGoal, 'steps'>): string {
  if (steps.length === 0) return ''
  const over = steps.filter(({ now, done }) => (now ? isStepOver(now.is) : done)).length
  return `${over}/${steps.length}`
}

// ---- What the chat says of a goal ----

export type GoalSaid = Extract<ChatEvent['event'], { type: 'goal' }>

/** The chip before the line, and its colour. */
export function saidChip({ did, report }: Pick<GoalSaid, 'did' | 'report'>): { text: string; tone: StepIs } {
  if (did === 'step') return { text: 'step done', tone: 'done' }
  if (did === 'stuck') return { text: 'stuck', tone: 'stuck' }
  if (did === 'dropped') return { text: 'given up', tone: 'look' }
  // What the bot left out is no detail: a goal is not done like one of which everything is.
  if (report && report.out > 0) return { text: 'done, not all of it', tone: 'look' }
  const isUntested = report?.steps.some(({ is }) => is === 'untested')
  return isUntested ? { text: 'done, not all tested', tone: 'untested' } : { text: 'done', tone: 'done' }
}

/** What was not done: the steps that are not over, then what is left besides them, each with why. */
export const notDone = ({ steps, left }: GoalReport): GoalReport['left'] => [
  ...steps.filter(({ is }) => !isStepOver(is)).map(({ text, what, workspaceId }) => ({ text, why: what, workspaceId })),
  ...left,
]

export const WHO: Record<GoalReport['decided'][number]['by'], string> = {
  bot: 'Vecdo Bot',
  vecdo: 'Vecdo',
  decider: 'The Decider',
}

export const MADE: Record<GoalReport['made'][number]['kind'], string> = {
  file: 'File',
  folder: 'Folder',
  link: 'Link',
  page: 'Page',
}

/** How to take back what it changed. Where the engine knows of nothing that was changed, that is said. */
export const backWords = (report: GoalReport): string[] => {
  const lines = goalBack(report)
  return [
    ...(lines.length > 0 ? lines : ['Vecdo knows of nothing that was merged or taken away.']),
    ...(report.decided.length > 0
      ? ['To have something else than what was decided for you, say so in the chat of its task.']
      : []),
  ]
}

/** The pull request of a step, whose address the engine has from GitHub. Another kind of address is never opened. */
export const webPull = (pull: GoalPull | null | undefined): GoalPull | null =>
  pull && /^https:\/\//i.test(pull.url) ? pull : null
