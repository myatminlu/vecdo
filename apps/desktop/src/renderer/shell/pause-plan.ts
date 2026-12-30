import { type Chat, type PauseState, stateOf } from '@vecdo/protocol'
import { timeOfDay } from '../task/transcript.ts'
import type { Task } from './plan.ts'

// Pause all, Pause selected and Resume all, as the owner decided on 2026-12-18 (design B1): what the row at the bottom
// of the sidebar and the banner at the top of the window say. Pausing and resuming is the engine's (`pause.start`,
// `pause.resume`); this only reads what it says.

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
  const paused = live.filter(({ workspace, chat }) => chat.status === 'paused' && !withBot.has(workspace.id))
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
    since: times.length > 0 ? Math.min(...times) : null,
    held: pause.all !== null,
    kept: pause.kept,
  }
}

/** Whether anything is paused or held, so that the banner and "Resume all" show. */
export const isPaused = ({ paused, held }: PauseView) => paused.length > 0 || held

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * The row of the sidebar while tasks work, like "2 working · 5 soon", with those that go on by themselves in a while,
 * and how many tasks that is. "Working" is what works as on the Board. Those whose agent is there and waits, for the
 * user or for a command, are only said where none works: "Pause all" is about them too, and then says how many it is.
 */
export function workingWords({ working, soon }: PauseView): { words: string; count: number } {
  const works = working.filter(({ chat }) => stateOf(chat).is === 'works').length
  const now = works || working.length
  const words = [
    now > 0 ? `${now} ${works > 0 ? 'working' : 'waiting'}` : '',
    soon.length === 0
      ? ''
      : now > 0
        ? `${soon.length} soon`
        : `${soon.length} ${soon.length === 1 ? 'goes' : 'go'} on soon`,
  ]
  return { words: words.filter(Boolean).join(' · '), count: now + soon.length }
}

/** The row of the sidebar while tasks are paused, like "3 paused · 2:02 pm". */
export function pausedWords({ paused, since }: PauseView): string {
  const what = paused.length > 0 ? `${paused.length} paused` : 'Paused'
  return since === null ? what : `${what} · ${timeOfDay(since)}`
}

/**
 * The banner: what is paused, in strong words, and what follows from it, like "since 2:02 pm · follow-ups and
 * automations are held too · 1 question is kept".
 */
export function bannerWords({ paused, since, held, kept }: PauseView): { strong: string; rest: string } {
  const strong = paused.length > 0 ? `${count(paused.length, 'task')} paused` : 'Paused'
  const rest = [
    since === null ? '' : `since ${timeOfDay(since)}`,
    held ? 'follow-ups and automations are held too' : 'their follow-ups are held too',
    kept === 0 ? '' : kept === 1 ? '1 question is kept' : `${kept} questions are kept`,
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
