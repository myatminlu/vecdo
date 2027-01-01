import {
  type BotGoal,
  type ChatEvent,
  type GoalReport,
  goalBack,
  goalCounts,
  goalProgress,
  goalWords,
  isStepOver,
  type StandsIs,
  type StepIs,
} from '@vecdo/protocol'
import type { EngineData } from '../state/engine-state.ts'
import type { Shown, StuckBlock } from '../task/transcript.ts'
import { stepIs } from './goal-stands.ts'
import { lookedAfter } from './plan.ts'

// The words of a goal of Vecdo Bot in the window (page "bot-goal-progress", design 1, and since 2026-12-30 one line until
// it is opened, as the owner asked): how far it is, and what the chat says of it. How it stands is in goal-stands.ts. All
// of it is what the engine says (`BotGoal.now`), never a tick of the bot, and nothing here guesses when a goal is done.

/** Whether all of a goal is over, so that the chat has its report. The bot takes it off its list some time after that. */
export const isGoalOver = ({ now }: Pick<BotGoal, 'now'>): boolean => now?.reported === true

/**
 * The chats that Vecdo Bot looks after for a goal that still goes on: the tasks of its steps, and what those split off.
 * That one of them failed or was answered stands at the goal, which calls the user only when all of it is done or nothing
 * goes on any more. Of an engine that does not say how its goals stand there are none.
 */
export function inGoals(data: Pick<EngineData, 'bot' | 'projects' | 'workspaces' | 'chats'>): Set<string> {
  const goals = (data.bot?.board.goals ?? []).filter((goal) => goal.now && !isGoalOver(goal))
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

/** Of more goals that got stuck than this one line says how many, so that what the user and the bot say stays in sight. */
const ONE_BY_ONE = 2

/** How a step stands in a few words, for its mark and for who does not see it. */
export const STEP_WORDS: Record<StepIs, string> = {
  done: 'Done',
  untested: 'Not tested',
  look: 'Needs a look',
  works: 'Works',
  checks: 'Checks run',
  waits: 'Waits',
  stuck: 'Needs a look',
  open: 'Not done yet',
}

const countsOf = ({ steps }: Pick<BotGoal, 'steps'>) => goalCounts(steps.map((step) => ({ now: { is: stepIs(step) } })))

/** How far it is, like "5 of 8". `null`: it has no steps yet. */
export const goalOver = (goal: Pick<BotGoal, 'steps'>): string | null =>
  goal.steps.length === 0 ? null : goalProgress(countsOf(goal))

/** The same in words, which also say how many of its steps nobody tested. */
export const goalCount = (goal: Pick<BotGoal, 'steps'>): string => goalWords(countsOf(goal))

/** The mark of one that is over: "done" only where somebody tested all of it. */
export const overAs = ({ steps }: Pick<BotGoal, 'steps'>): 'done' | 'untested' =>
  steps.some((step) => stepIs(step) === 'untested') ? 'untested' : 'done'

// ---- What the chat says of a goal ----

type GoalEvent = Extract<ChatEvent['event'], { type: 'goal' }>

/** That a step is done is not said in the chat, as the owner asked on 2026-12-30: it stands at its goal. */
export type GoalSaid = Omit<GoalEvent, 'did'> & { did: Exclude<GoalEvent['did'], 'step'> }

/** The mark of a goal that ended: `look`, something of it was not done. */
export type GoalIs = 'done' | 'untested' | 'look' | 'dropped'

const isStuck = (block: Shown): block is StuckBlock => block.type === 'goal' && block.did === 'stuck'

/** Why the chat says that nothing goes on in a goal any more: it waits for the user, or it needs a look. */
export const toldAs = ({ needs }: Pick<GoalSaid, 'needs'>): StandsIs => (needs ? 'needs' : 'look')

/** What the one line for many such goals says, and its mark. */
export function toldWords(goals: readonly Pick<GoalSaid, 'needs'>[]): { is: StandsIs; words: string } {
  const of = (is: StandsIs) => goals.filter((goal) => toldAs(goal) === is).length
  const [needs, look] = [of('needs'), of('look')]
  if (needs === 0) return { is: 'look', words: `${look} goals need a look` }
  const more = look > 0 ? `, and ${look} ${look === 1 ? 'needs' : 'need'} a look` : ''
  return { is: 'needs', words: `${needs} ${needs === 1 ? 'goal needs' : 'goals need'} you${more}` }
}

/**
 * That nothing goes on any more can be so in many goals at once, like after a night. Of more than two that the chat tells
 * one after the other it has one line, and of one that it told twice in a row what it said last.
 */
export function withStuckTogether(blocks: readonly Shown[]): Shown[] {
  const shown: Shown[] = []
  let told: StuckBlock[] = []
  const tell = () => {
    const [first] = told
    const goals = [...new Map(told.map((goal) => [goal.goalId, goal])).values()]
    if (first && goals.length > ONE_BY_ONE) shown.push({ type: 'stuck', key: first.key, goals })
    else shown.push(...goals)
    told = []
  }
  for (const block of blocks) {
    if (isStuck(block)) told.push(block)
    else {
      tell()
      shown.push(block)
    }
  }
  tell()
  return shown
}

/**
 * How a goal ended, for its line: it says "Done" only when nothing is left, and how much was not done or not tested, also
 * of one that was given up, because its report opens only with a press. What the user ended themselves is over as they
 * wanted it, so it is told apart from what nobody tested.
 */
export function endedAs({ did, report }: Pick<GoalSaid, 'did' | 'report'>): { is: GoalIs; words: string } {
  const dropped = did === 'dropped'
  if (!report) return dropped ? { is: 'dropped', words: 'Given up' } : { is: 'untested', words: 'Done' }
  const left = notDone(report).length
  const { of, untested, ended } = goalCounts(report.steps.map((step) => ({ now: step })))
  const words = [
    dropped ? 'Given up' : left > 0 ? 'Ended' : ended > 0 && ended === of ? 'Ended by you' : 'Done',
    left > 0 && `${left} not done`,
    ended > 0 && ended < of && `${ended} ended by you`,
    untested > 0 && `${untested} not tested`,
  ]
  const is = dropped ? 'dropped' : left > 0 ? 'look' : untested + ended > 0 ? 'untested' : 'done'
  return { is, words: words.filter(Boolean).join(' · ') }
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
