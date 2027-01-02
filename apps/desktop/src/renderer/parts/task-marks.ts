import {
  atTime,
  type Chat,
  GOES_ON_SOON,
  goesOnPart,
  goesOnWithAll,
  MARKED_DONE,
  needsForPull,
  ON_HOLD,
  STATE_NAMES,
  type Stood,
  stateOf,
  type TaskIs,
  type TaskState,
  type WhatIsLeft,
  whatIsLeft,
} from '@vecdo/protocol'
import { urlIn, withoutUrl } from '../task/left.ts'

// How a task looks in a list: the mark in front of it, and what is left of it in one line. Both say what the engine says
// of the task (`stateOf`), so that no two places of the app disagree. No React here, so that tests can check it.

/**
 * What the mark in front of a task shows: how it stands, with four of these told apart. `asks`: it needs the user, but it
 * holds no agent up, like a question at the end of an answer. `later`: the same, and it goes on by itself with all of it
 * where nobody answers (`goesOnWithAll`), so nothing there waits for them. `next`: it works in a moment, at its turn
 * (`Chat.lined`). `looks`: its agent waits until Vecdo Bot or the Decider has looked at what it asks, so nothing in it
 * moves meanwhile. `rests`: it waits for something that does not come by itself (`TaskState.rests`), so nobody watches it.
 * `marked`: it is done because the user says so, with whatever was left, and not by what its agent did.
 */
export type MarkIs = TaskIs | 'asks' | 'later' | 'next' | 'looks' | 'rests' | 'marked'

/** What each mark says, for the pointer that rests on it and for who hears the screen: the mark itself has no words. */
export const NAME_OF_MARK: Record<MarkIs, string> = {
  ...STATE_NAMES,
  marked: MARKED_DONE,
  // Told apart in words too, like by the two marks.
  needs: `${STATE_NAMES.needs} now`,
  asks: STATE_NAMES.needs,
  later: `${STATE_NAMES.needs}, or goes on by itself`,
  next: GOES_ON_SOON,
  looks: 'Looked at before you are asked',
  rests: ON_HOLD,
}

/** How many tasks have a mark. */
export interface MarkCount {
  is: MarkIs
  of: number
}
/** In which order they are counted: what works, what goes on soon, what waits for something, and then what stands still. */
const COUNTED: readonly MarkIs[] = [
  ...(['works', 'looks', 'next', 'watches', 'needs', 'asks', 'later'] as const),
  ...(['problem', 'rests', 'paused', 'stopped', 'new', 'done', 'marked'] as const),
]

/** How many of these tasks stand in each way, by the same marks as in every list, so that nothing that waits is told as work. */
export function countMarks(chats: readonly Stood[]): MarkCount[] {
  const marks = chats.map((chat) => markOf(chat))
  return COUNTED.map((is) => ({ is, of: marks.filter((one) => one === is).length })).filter(({ of }) => of > 0)
}

/** Whether it is the turn of its agent, also where that waits for who looks at what it asks before the user does. */
export const isAtWork = (is: MarkIs): boolean => is === 'works' || is === 'looks'

/** The colour of how a task stands, for what shows it besides its mark, like its number. */
export type MarkTone = 'waiting' | 'running' | 'failed' | 'done' | 'quiet'

export function toneOfMark(is: MarkIs): MarkTone {
  if (is === 'needs' || is === 'asks' || is === 'later') return 'waiting'
  if (isAtWork(is)) return 'running'
  if (is === 'problem') return 'failed'
  return is === 'done' ? 'done' : 'quiet'
}

const isHeldUp = (state: TaskState, { status }: Pick<Stood, 'status'>): boolean => {
  const { is, waitsFor, asks } = state
  return is === 'needs' && waitsFor !== 'step' && !needsForPull(state) && (asks === undefined || status === 'running')
}

/**
 * Whether an agent waits for the user, or a task cannot go on without them: not for what an ended answer asks, nor for
 * somebody who merges its pull request.
 */
export const holdsUp = (chat: Stood): boolean => isHeldUp(stateOf(chat), chat)

/** The mark of a state as the engine says it, also of a task of which only the board of Vecdo Bot tells here. */
export function markOfState(state: TaskState, task: Pick<Stood, 'status' | 'lined'>): MarkIs {
  if (state.is === 'done' && state.byUser) return 'marked'
  if (state.is === 'needs') return isHeldUp(state, task) ? 'needs' : goesOnWithAll(state) ? 'later' : 'asks'
  if (state.is === 'watches') return state.rests ? 'rests' : 'watches'
  if (state.is !== 'works') return state.is
  if (task.lined) return 'next'
  return state.waitsFor === 'bot' || state.waitsFor === 'decider' ? 'looks' : 'works'
}

export const markOf = (chat: Stood): MarkIs => markOfState(stateOf(chat), chat)

/** Whether a mark says that a task is done, whoever says so: what the engine knows of its work, or the user. */
export const saysDone = (is: MarkIs): boolean => is === 'done' || is === 'marked'

/** Whether nothing is open in a task, so that it may be put away with others. Also one in which nobody wrote yet. */
export function hasNothingOpen(chat: Stood): boolean {
  const { is } = stateOf(chat)
  return is === 'done' || is === 'new'
}

/** A question as one line of a list: without its address, and without the marks of Markdown. */
const inOneLine = (text: string) =>
  withoutUrl(text, urlIn(text)).replace(/[*`]+/g, '').replace(/\s+/g, ' ').trim() || text

/**
 * What is left of a task, for the line under its title. `null` where its mark says all, so that a list stays as short as
 * it was.
 */
export function leftLine(chat: Stood, now = Date.now()): WhatIsLeft | null {
  const left = whatIsLeft(chat, now)
  return left && stateOf(chat).is === 'needs' ? { ...left, text: inOneLine(left.text) } : left
}

/** The same in words with the name of its state, like "Watching: Checks run on #12", for where no line shows it. */
export function standsWords(chat: Stood, now = Date.now()): string {
  const left = leftLine(chat, now)
  const { is, what, detail, goesOn, asks } = stateOf(chat)
  const mark = markOf(chat)
  const name = NAME_OF_MARK[mark]
  // Who looks at it: what it asks is for them first.
  if (mark === 'looks') return what ?? name
  // What the user left as it was when they said that it is done, which its mark alone does not say.
  if (mark === 'marked') return [what ?? MARKED_DONE, detail].filter(Boolean).join(': ')
  // Of what has no line, and of what was stopped, which says there only what of its work is left.
  const own = [what, detail === what ? null : detail].filter(Boolean).join(' · ')
  const says = left && is !== 'stopped' ? `${left.text}${left.more > 0 ? ` +${left.more}` : ''}` : own
  const when = goesOn && goesOn.at > now ? atTime(goesOn.at, now) : null
  if (when && mark === 'later') return `${STATE_NAMES.needs}, or goes on ${when}${says ? `: ${says}` : ''}`
  const part = when && goesOn && asks ? ` · ${goesOnPart(goesOn.asks.length, asks.count)} ${when}` : ''
  // Like "Stopped by Vecdo Bot", which begins with the name.
  return (!says ? name : says.startsWith(name) ? says : `${name}: ${says}`) + part
}

/** Whether the last answer of a task that is done only mentions something, which nobody has to do: how many things. */
export function notesOf(chat: Pick<Chat, 'state'>): number {
  return chat.state?.is === 'done' ? (chat.state.notes ?? 0) : 0
}
