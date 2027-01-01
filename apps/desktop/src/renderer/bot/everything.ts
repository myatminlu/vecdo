import { type Project, unaskedTasks, type VecdoBot, type Workspace } from '@vecdo/protocol'
import { createContext } from 'react'
import type { EngineData } from '../state/engine-state.ts'
import type { Block } from '../task/transcript.ts'
import { firstChoice, type HowLong, howMany, keptIn } from './hand-overs.ts'
import { lasted, untilWord } from './plan.ts'

// "Hand over everything, and stop asking me", as the owner chose it on 2026-12-24: what its card, its banner and its
// buttons say. All of it is from the data of the engine (`VecdoBot`). Nothing here hands anything over: only the press of
// the user does, which their app signs and without which the engine takes nothing (`bot.handEverything`).

/** What is handed over at once, as the engine has it. */
export type Handed = NonNullable<VecdoBot['everything']>

/** What would come under the bot now. */
export interface AllOfIt {
  /** The tasks that are not archived, and in how many projects they are. */
  tasks: number
  projects: number
  /** How many of them the user keeps for themselves until now, which come along too. */
  kept: number
  /** The names of the projects with Full access, of which the bot takes a part away. */
  full: string[]
}

/** Everything at once, for the whole window: how it stands, and how the user hands it over and takes it back. */
export interface EverythingNow extends AllOfIt {
  /** Whether the bot is on, so that anything can be handed over at all. */
  on: boolean
  /** As the engine said it last. Its time can be over since then, see `stillHanded`. */
  handed: Handed | null
  /** Whether the engine lets a task merge its own green pull request meanwhile. Only then the card says so. */
  merges: boolean
  /** Whether the user let the Decider merge: then it does so in every task, however it was handed over. */
  deciderMerges: boolean
  /** What is in the way of it now (`inTheWay`), for before it is handed over. `null`: nothing. */
  way: string | null
  /** Why the tasks ask the user although everything is handed over (`asksAnyway`). `null`: they do not. */
  asks: string | null
  /** What stays the user's own however freely agents work, in a sentence (`staysWords`). Empty for nothing. */
  stays: string
  /** What they took back since it was handed over (`takenWords`), which asks them. `null`: nothing. */
  taken: string | null
  /** Begins it, or changes until when: a time, or `null` until the user takes it back. */
  hand: (until: number | null) => Promise<unknown>
  takeBack: () => Promise<unknown>
  /** Opens the dialog, which says the same as the card in the chat of the bot. */
  ask: () => void
}

/** `null`: there is nowhere to press, like with an engine from before it. */
export const Everything = createContext<EverythingNow | null>(null)

/** What is handed over while it counts. Its time is over by the clock, also before the engine has said so. */
export const stillHanded = (handed: Handed | null | undefined, now: number): Handed | null =>
  handed && (handed.until === null || handed.until > now) ? handed : null

/**
 * Whether a task gets its own green pull request merged now without the user: by the engine while everything is handed
 * over, and by the Decider wherever they let it merge.
 */
export const mergesNow = (
  everything: Pick<EverythingNow, 'merges' | 'deciderMerges' | 'handed'> | null,
  now = Date.now(),
): boolean =>
  everything !== null &&
  (everything.deciderMerges || (everything.merges && stillHanded(everything.handed, now) !== null))

/** What the engine says of it. While the bot is off nothing is handed over. */
export const everythingNow = (bot: VecdoBot | null, now = Date.now()): Handed | null =>
  bot?.on ? stillHanded(bot.everything, now) : null

/** What comes under it: every project but This computer, whose chats are handed over one by one. */
export function allOfIt(projects: readonly Project[], workspaces: readonly Workspace[]): AllOfIt {
  const all = projects.filter(({ computer }) => !computer)
  const ids = new Set(all.map(({ id }) => id))
  const tasks = workspaces.filter(({ projectId, archivedAt }) => archivedAt === null && ids.has(projectId))
  return {
    ...{ tasks: tasks.length, projects: new Set(tasks.map(({ projectId }) => projectId)).size, kept: keptIn(tasks) },
    full: all.flatMap(({ name, access }) => (access === 'full' ? [name] : [])),
  }
}

export const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

export const TITLE = 'Hand over everything, and stop asking you?'
/** What the one press says that begins it. */
export const HAND = 'Hand over, don’t ask me'

/** What it is about, like "103 tasks in 16 projects, and those that begin later, also in new projects." */
export function whatWords({ tasks, projects, kept }: Pick<AllOfIt, 'tasks' | 'projects' | 'kept'>): string {
  const now = tasks === 0 ? 'No task yet' : `${count(tasks, 'task')} in ${count(projects, 'project')}`
  const own =
    kept === 0
      ? ''
      : ` ${kept === 1 ? 'The one that you keep for yourself comes' : `The ${kept} that you keep for yourself come`} along.`
  return `${now}, and those that begin later, also in new projects.${own} Chats of This computer stay yours. One that these tasks started comes along, but asks you as before.`
}

export const ALLOWS =
  'What can be undone, what Vecdo keeps first, and commands that a second check agrees with. Questions are answered for you, also those that wait now.'
export const MERGES = 'Merge a task’s own pull request into the main branch, when everything is green.'

/** What nobody does for the user. The main branch is among it while the engine merges nothing there by itself. */
export const neverList = (merges: boolean): string =>
  `Money, passwords, sign-ins, production${merges ? ' and releases' : ', releases and the main branch'}`
/** Nobody takes back for them what they let go before without a question: with Full access, "Always" or in When to ask. */
export const BUT = 'but for what you let go without a question before'
export const neverWords = (merges: boolean): string =>
  `${neverList(merges)}. Vecdo leaves them undone, and the task goes on with the rest. What you let go without a question before, like with “Always allow”, still goes.`

/**
 * What is in the way of it when the user hands it over now: a bot that does not work, for which the card would promise too
 * much. After a trip wire the same press lets the bot answer again, as the engine does it, so the user reads that before
 * they press. Not why: that names a task, and no words of a task stand on a card that Vecdo writes.
 */
export function inTheWay(
  { stopped, halted, problem }: Pick<VecdoBot, 'stopped' | 'halted' | 'problem'>,
  paused: boolean,
): string | null {
  const again =
    halted &&
    'Vecdo stopped the bot from answering, because something may be wrong. Read why in its chat first: handing over lets it answer again.'
  const still = stopped
    ? 'The bot is stopped. Until you resume it, its tasks ask you as always.'
    : paused
      ? 'All is paused. Until you resume it, what its tasks ask is kept for you.'
      : problem &&
        'The bot has no account to work on. Until it has one, Vecdo answers what its tasks ask, or leaves it undone.'
  return [again, still].filter(Boolean).join(' ') || null
}

/**
 * Why the tasks ask the user although everything is handed over, as the engine has it (`Store.withoutAsking`). `null`: they
 * do not.
 */
export const asksAnyway = ({ stopped }: Pick<VecdoBot, 'stopped'>, paused: boolean): string | null =>
  stopped
    ? 'While the bot is stopped, its tasks ask you as always'
    : paused
      ? 'While all is paused, what its tasks ask is kept for you'
      : null

/**
 * What the user reads of Full access wherever they hand something over, besides the guard that its agents keep then: that
 * comes only with the next turn of an agent, and what Full access lets go without a question goes on.
 */
export const FULL_STILL =
  'An agent that works there now goes on without a guard until its answer ends. What Full access lets go without a question still goes, like a push to the main branch, a release or a deploy.'

/** What becomes of Full access meanwhile. `null`: no project has it. */
export function fullWords(names: readonly string[]): string | null {
  if (names.length === 0) return null
  const listed = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  const who = names.length > 3 ? count(names.length, 'project') : listed
  return `${who} ${names.length === 1 ? 'has' : 'have'} it. While the bot leads them, their agents keep a guard. Docker and simulators are closed to them, and what needs those is left undone. ${FULL_STILL}`
}

/**
 * What is chosen before the user chooses: 24 hours, as the owner decided, unless they named a time. Nobody but the user
 * chooses the one without an end.
 */
export const firstOfAll = (asked: number | null, now: number): HowLong | null =>
  asked === null ? 'day' : firstChoice(asked, now).how

const HOUR = 60 * 60_000

/** How long it goes on, like "6 days 23 h", "23 h 12 min" or "12 min". */
export function timeLeft(until: number, now: number): string {
  const hours = Math.floor((until - now) / HOUR)
  if (hours < 48) return lasted(until - now)
  return `${Math.floor(hours / 24)} days${hours % 24 > 0 ? ` ${hours % 24} h` : ''}`
}

/** Until when, like "until 10:50 pm" or "until you take it back". */
export const endWord = ({ until }: Pick<Handed, 'until'>, now: number): string =>
  `until ${until === null ? 'you take it back' : untilWord(until, now)}`

/** The same with how long that is, like "23 h 12 min left, until 10:50 pm". */
export const leftWords = ({ until }: Pick<Handed, 'until'>, now: number): string =>
  `${until === null ? '' : `${timeLeft(until, now)} left, `}${endWord({ until }, now)}`

/**
 * What the user took back meanwhile. It asks them, also what they handed over by itself again since, as the engine has it
 * (`unaskedTasks`). `null`: nothing.
 */
export function takenWords(
  { kept }: Pick<Handed, 'kept'>,
  projects: readonly Pick<Project, 'id'>[],
  workspaces: readonly Pick<Workspace, 'id' | 'archivedAt'>[],
): string | null {
  const tasks = workspaces.filter(({ id, archivedAt }) => archivedAt === null && kept.includes(id)).length
  const whole = projects.filter(({ id }) => kept.includes(id)).length
  if (tasks + whole === 0) return null
  return `${howMany(whole, tasks)} that you took back ${tasks + whole === 1 ? 'asks' : 'ask'} you as before`
}

/**
 * What the banner over the chat says while everything is handed over, by how the engine treats it then: stopped or
 * paused, its tasks ask as always. Without a login nobody is asked, but it is not the bot that answers.
 */
export function bannerWords(
  { stopped, halted, problem, order }: Pick<VecdoBot, 'stopped' | 'halted' | 'problem' | 'order'>,
  handed: Handed,
  { paused, taken, now }: { paused: boolean; taken: string | null; now: number },
): { strong: string; rest: string } {
  const still = 'Everything is still handed over'
  const left = leftWords(handed, now)
  const said = (strong: string, ...rest: (string | null)[]) => ({ strong, rest: rest.filter(Boolean).join(' · ') })
  const asks = asksAnyway({ stopped }, paused)
  if (asks) return said(still, asks, left)
  // Why, and who answers then, stands in the banner about that.
  if (halted) return said(still, left, taken)
  if (problem) {
    const instead = 'You are not asked: Vecdo answers what its tasks ask, or leaves it undone'
    return said('Vecdo Bot leads everything, but cannot work now', instead, left)
  }
  // They told it to finish everything: then it does what is left out otherwise, which has to stand where they see it.
  if (order)
    return said(
      'Vecdo Bot finishes everything and does not ask you',
      'It merges, deploys and releases too',
      left,
      taken,
    )
  return said('Vecdo Bot leads everything and does not ask you', left, taken)
}

/**
 * What is so now, where Vecdo said of everything that its time is nearly over (`soon`), or that it has none (`week`), and
 * the user took it back or chose another time since. `null`: it is as it says.
 */
export function sinceWords(did: string, handed: Handed | null, now: number): string | null {
  if (did === 'ended') return null
  if (!handed) return 'Not any more: it is yours.'
  const isSo = did === 'soon' ? handed.until !== null && handed.until <= now + HOUR : handed.until === null
  return isSo ? null : `Now ${endWord(handed, now)}.`
}

/**
 * What the chat of the bot says only after everything was handed over: that the bot was woken with it, or what Vecdo said
 * of it later. A card before that was answered, also in a window that did not see its button pressed.
 */
export const isAboutAll = (block: Block): boolean =>
  (block.type === 'user' && block.woke?.everything === true) || (block.type === 'handed' && block.everything === true)

/**
 * What stands there after "Take everything back". `left`: the tasks that the bot still leads, because it started them.
 * `paused`: they were paused before, with the bot or all at once, and nothing goes on by itself.
 */
export function backWords(left: number, paused = false): { strong: string; rest: string } {
  const its = left === 0 ? '' : ` It still leads the ${left === 1 ? 'one' : left} that it started itself.`
  const tasks = paused
    ? 'Tasks are yours again, and stay paused until you resume them.'
    : 'Tasks work on as your own, and ask you again.'
  return { strong: 'You took everything back', rest: `${tasks}${its}` }
}

/** The workspaces of the tasks in which nobody asks the user now, as the engine has it (`Store.withoutAsking`). */
export function unaskedOf(
  { projects, workspaces, chats }: Pick<EngineData, 'projects' | 'workspaces' | 'chats'>,
  bot: VecdoBot | null,
  paused: boolean,
  now = Date.now(),
): ReadonlySet<string> {
  const everything = everythingNow(bot, now)
  if (!bot?.chatId || !everything || asksAnyway(bot, paused)) return new Set()
  const placeOf = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  return unaskedTasks(workspaces, {
    ...{ botId: bot.chatId, projects, everything },
    placeOf: (chatId) => placeOf.get(chatId),
  })
}

/**
 * Whether the bot answers the questions of a task that the user is asked about (`Authority.isAnswering`). While everything
 * is handed over, `answering` is about what came with that: then it goes by the setting. `setting`: "Answers for you".
 */
export function answersAsked(bot: VecdoBot | null, setting: boolean, paused: boolean, now = Date.now()): boolean {
  if (!bot || !everythingNow(bot, now)) return bot?.answering === true
  return setting && !bot.stopped && !bot.halted && !paused
}

/**
 * What the bot does with the questions of a task that it leads, on the page of that task. `goesOn`: with full permission,
 * after how many minutes without an answer its agent goes on by itself.
 */
export function questionWords(
  { halted, problem }: Pick<VecdoBot, 'halted' | 'problem'>,
  { unasked, answers, goesOn = null }: { unasked: boolean; answers: boolean; goesOn?: number | null },
): string {
  if (unasked && (halted || problem))
    return 'You are not asked: Vecdo itself answers what it asks, or leaves it undone.'
  if (unasked) return 'You are not asked: it answers what it may, and the rest is left undone.'
  if (answers && goesOn !== null) return 'It answers its questions, and nothing waits for you.'
  if (goesOn !== null)
    return `You can answer its questions here. Without you it goes on by itself after ${goesOn} minutes.`
  return answers
    ? 'It answers what can be undone and what you handed over. The rest comes to you.'
    : 'You answer its questions, here or there.'
}
