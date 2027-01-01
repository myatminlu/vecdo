import { type Chat, type PauseState, RESUME_ALL, stateOf } from '@vecdo/protocol'
import { timeWithDay } from '../task/transcript.ts'
import type { Task } from './plan.ts'

// Pause all, Pause selected and Resume all, as the owner decided on 2026-12-18 (design B1): what the row at the bottom
// of the sidebar and the banner at the top of the window say. Pausing and resuming is the engine's (`pause.start`,
// `pause.resume`); this only reads what it says. What the user paused by itself goes on only by its name, as they asked on
// 2026-12-31: "Resume all" leaves it, and the banner says so before it is pressed.

/** Paused, and not ended for good since: a button for all of them lets nothing go on that they are done with. */
const isResting = ({ status, enough }: Pick<Chat, 'status' | 'enough'>) =>
  status === 'paused' && (enough === undefined || enough.now === true)

/** Until the engine has said what is paused. */
export const NO_PAUSE: PauseState = { all: null, pausing: [], kept: 0 }

/** A task that can be paused: its agent works, or waits for the user. */
export const isWorking = ({ status }: Pick<Chat, 'status'>) => status === 'running' || status === 'waiting'

/** The same, or one that waits for its turn to go on by itself, which it does not once it is paused. */
export const canPause = (chat: Pick<Chat, 'status' | 'lined'>) => isWorking(chat) || chat.lined !== undefined

export interface PauseView {
  /** The tasks that work and are not being paused yet, which "Pause all" would pause. */
  working: Task[]
  /** Those that wait for their turn to go on by themselves, which "Pause all" keeps from it. */
  soon: Task[]
  /** Those whose agent still ends the step that runs. */
  pausing: Task[]
  paused: Task[]
  /** Those of the paused ones that the user paused or stopped by themselves, which "Resume all" leaves so. */
  own: Task[]
  /** Since when: the first of the paused tasks, or "Pause all" when it was before them or paused nothing. */
  since: number | null
  /** After "Pause all": nothing starts by itself, like the runs of automations. */
  held: boolean
  /** How many questions wait for the tasks to go on. */
  kept: number
}

/**
 * What is paused and what could be, of the tasks that are not archived. `withBot`: the tasks that the stop of Vecdo Bot
 * holds, by their workspaces. They go on with the bot, not with "Resume all", so its banner says them and this one not.
 */
export function pauseView(
  tasks: readonly Task[],
  pause: PauseState,
  withBot: ReadonlySet<string> = new Set(),
): PauseView {
  const live = tasks.filter(({ workspace }) => workspace.archivedAt === null)
  const pausing = live.filter(({ chat }) => pause.pausing.includes(chat.id) && isWorking(chat))
  const paused = live.filter(({ workspace, chat }) => isResting(chat) && !withBot.has(workspace.id))
  // Tasks that were paused one by one before "Pause all" are paused since then, not since "Pause all".
  const times = [
    ...paused.flatMap(({ chat }) => chat.lastTurn?.endedAt ?? []),
    ...(pause.all === null ? [] : [pause.all]),
  ]
  return {
    working: live.filter(({ chat }) => isWorking(chat) && !pause.pausing.includes(chat.id)),
    soon: live.filter(({ chat }) => chat.lined && !isWorking(chat)),
    pausing,
    paused,
    own: paused.filter(({ chat }) => pause.own?.includes(chat.id)),
    since: times.length > 0 ? Math.min(...times) : null,
    held: pause.all !== null,
    kept: pause.kept,
  }
}

/** Whether anything is paused or held, so that the banner and "Resume all" show. */
export const isPaused = ({ paused, held }: PauseView) => paused.length > 0 || held

/** The button for all of what is paused: `chatIds` is `null` for "Resume all", which ends "Pause all". */
export interface ResumeButton {
  words: string
  /** Whether it says how many they are, because it names each of them. */
  counted: boolean
  chatIds: string[] | null
  /** Those that go on by it. */
  tasks: Task[]
}

/** Whether it is "Resume all", which leaves what the user had paused by itself: something else is paused, or all is held. */
const isForAll = ({ paused, own, held }: Pick<PauseView, 'paused' | 'own' | 'held'>) =>
  held || own.length < paused.length

/**
 * What that button does. Only where they paused each of these themselves, it lets go on by name exactly those that the
 * banner counts. What an account that they paused took along does not go on by its name with that very account.
 */
export function resumeButton(view: PauseView): ResumeButton {
  const { paused, own } = view
  if (isForAll(view))
    return { words: RESUME_ALL, counted: false, chatIds: null, tasks: paused.filter((task) => !own.includes(task)) }
  return { words: 'Resume', counted: own.length > 1, chatIds: own.map(({ chat }) => chat.id), tasks: own }
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * The row of the sidebar while tasks work, like "2 working · 5 soon", with those that go on by themselves in a while,
 * and how many tasks that is. "Working" is what works as on the Board. Those whose agent is there and waits, for the
 * user or for a command, are only said where none works: "Pause all" is about them too, and then says how many it is.
 * One whose turn has begun and whose agent has not, because it waits for its place in the line, goes on soon.
 */
export function workingWords({ working, soon }: PauseView): { words: string; count: number } {
  const begun = working.filter(({ chat }) => !chat.lined)
  const works = begun.filter(({ chat }) => stateOf(chat).is === 'works').length
  const now = works || begun.length
  const next = soon.length + working.length - begun.length
  const words = [
    now > 0 ? `${now} ${works > 0 ? 'working' : 'waiting'}` : '',
    next === 0 ? '' : now > 0 ? `${next} soon` : `${next} ${next === 1 ? 'goes' : 'go'} on soon`,
  ]
  return { words: words.filter(Boolean).join(' · '), count: now + next }
}

/** The row of the sidebar while tasks are paused, like "3 paused · 2:02 pm", with the day where that was not today. */
export function pausedWords({ paused, since }: PauseView, now = Date.now()): string {
  const what = paused.length > 0 ? `${paused.length} paused` : 'Paused'
  return since === null ? what : `${what} · ${timeWithDay(since, now)}`
}

/**
 * The banner: what is paused, in strong words, and what follows from it, like "since 2:02 pm · follow-ups and
 * automations are held too · 1 question is kept".
 */
export function bannerWords(view: PauseView, now = Date.now()): { strong: string; rest: string } {
  const { paused, own, since, held, kept } = view
  const strong = paused.length > 0 ? `${count(paused.length, 'task')} paused` : 'Paused'
  const rest = [
    since === null ? '' : `since ${timeWithDay(since, now)}`,
    held
      ? 'follow-ups and automations are held too'
      : `${paused.length === 1 ? 'its' : 'their'} follow-ups are held too`,
    kept === 0 ? '' : kept === 1 ? '1 question is kept' : `${kept} questions are kept`,
    // Only while the button beside it leaves them.
    !isForAll(view) || own.length === 0
      ? ''
      : own.length === 1
        ? 'the one you paused by itself stays so'
        : `the ${own.length} you paused by themselves stay so`,
  ]
  return { strong, rest: rest.filter(Boolean).join(' · ') }
}

/** What the dialog says before tasks are paused whose agents run a command in the background, which ends with them. */
export function jobsWords(tasks: readonly { title: string; jobs: string[] }[]): { title: string; lines: string[] } {
  const title =
    tasks.length === 1
      ? 'A command in the background would end'
      : `Commands of ${tasks.length} tasks in the background would end`
  return { title, lines: tasks.map(({ title, jobs }) => `${title}: ${jobs.join(', ')}`) }
}
