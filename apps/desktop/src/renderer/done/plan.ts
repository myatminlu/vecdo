import { type Chat, type DoneAsk, type MarkedDone, type Params, type Stood, stateOf } from '@vecdo/protocol'
import type { Task } from '../shell/plan.ts'

// "Done", which the user says of a task themselves, as the owner asked on 2027-01-01: what an agent leaves or asks at its
// end often needs no answer, and whatever they pressed to be rid of it woke the agent, and the task worked again. The engine
// does it (apps/engine/src/marked-done.ts): the task is over as it is, nobody goes on there, and nothing starts for it.
//
// What the app has for it is the same everywhere: one button (`DoneButton`), a row in the menu of a task and a button of
// the bar for the chosen ones, which all go through one hook (`useMarkDone`), with one dialog where something runs and one
// line with Undo. Here stands where the button is, and what is asked of the engine after each answer in that dialog. No
// React, so that tests can check it.

/** What of a chat says whether it can be marked. */
export type Markable = Stood & Pick<Chat, 'enough' | 'goOn'>

/** Whether the user ended the work in a chat for good, with a press or with words. */
export const isMarked = ({ enough }: Pick<Chat, 'enough'>): boolean => enough !== undefined && !enough.now

/**
 * Whether the user can mark a task as done, so that the button is only where it does something: not for one that is done
 * with nothing left, nor for one in which nobody has asked for anything yet.
 */
export const canMark = ({ workspace, chat }: Task): boolean => workspace.archivedAt === null && canMarkChat(chat)

/** The same of the chat of a task that is not archived. */
export function canMarkChat(chat: Markable): boolean {
  if (!chat.lastTurn) return false
  // One that they ended asks them once more only whether it goes on. What else needs them there is in a task of its own.
  if (isMarked(chat)) return chat.goOn !== undefined
  const { is, notes } = stateOf(chat)
  return is === 'done' ? notes !== undefined : is !== 'new'
}

/** What it means for one task or for several, for the pointer that rests on it. */
export const doneMeans = (one = true): string =>
  one
    ? 'It is over as it is. Nothing is asked and nothing goes on in it any more, until you write there again.'
    : 'They are over as they are. Nothing is asked and nothing goes on in them any more, until you write there again.'

type Request = Params<'chat.done'>

/** What the user is told before these are marked: nothing is done yet. */
export interface Asking {
  /** What was asked for, with all that they had said yes to before. */
  request: Request
  /** Only of tasks that the app knows, because to what nobody showed them they say no yes. */
  asks: readonly DoneAsk[]
}

/** `null`: the app knows none of these tasks yet. */
export function askingOf(request: Request, { asks }: Pick<MarkedDone, 'asks'>, tasks: readonly Task[]): Asking | null {
  const known = new Set(tasks.map(({ chat }) => chat.id))
  const shown = asks.filter(({ id }) => known.has(id))
  return shown.length > 0 ? { request, asks: shown } : null
}

/** A task of which they are told. `ends`: what ends there with it, empty where nothing runs. */
export interface ToldOf {
  task: Task
  ends: readonly string[]
}

export interface Told {
  /** Those that they chose themselves. */
  chosen: readonly Task[]
  /** The ones of these in which something runs. */
  runs: readonly ToldOf[]
  /** What the main chats among these split off and they did not choose, in which something is open. */
  below: readonly ToldOf[]
}

export function toldOf({ request, asks }: Asking, tasks: readonly Task[]): Told {
  const byChat = new Map(tasks.map((task) => [task.chat.id, task]))
  const of = (isBelow: boolean) =>
    asks.flatMap(({ id, ends, below }): ToldOf[] => {
      const task = byChat.get(id)
      return task && (below !== undefined) === isBelow ? [{ task, ends }] : []
    })
  return { chosen: request.chatIds.flatMap((id) => byChat.get(id) ?? []), runs: of(false), below: of(true) }
}

const turnsOf = (asks: readonly DoneAsk[]) => asks.flatMap(({ turnId }) => turnId ?? [])

/** So many go with one request, as the engine takes them. */
export const MOST = 1_000
export const parts = <One>(all: readonly One[]): One[][] =>
  Array.from({ length: Math.ceil(all.length / MOST) }, (_, n) => all.slice(n * MOST, (n + 1) * MOST))

/**
 * They said yes to all of it: what was split off is done too, and the turns end of which they were told. That is another
 * request where it is too much for one, and it goes first, so that nobody is asked about it once more.
 */
export function withAll({ request, asks }: Asking): Request[] {
  const chosen = new Set(request.chatIds)
  const below = asks.flatMap(({ id }) => (chosen.has(id) ? [] : [id]))
  const all = { ...request, ends: [...(request.ends ?? []), ...turnsOf(asks)] }
  return chosen.size + below.length > MOST
    ? [...parts(below), [...chosen]].map((chatIds) => ({ ...all, chatIds }))
    : [{ ...all, chatIds: [...chosen, ...below] }]
}

/**
 * The other answer: only what they chose, where something below that is open, which then goes on. Else only those in which
 * nothing runs. `null`: that is none, and there is no other answer.
 */
export function withLess({ request, asks }: Asking): Request | null {
  const below = asks.filter((ask) => ask.below !== undefined)
  if (below.length > 0)
    return {
      ...request,
      ends: [...(request.ends ?? []), ...turnsOf(asks.filter((ask) => ask.below === undefined))],
      goOnChatIds: [...(request.goOnChatIds ?? []), ...below.map(({ id }) => id)],
    }
  const run = new Set(asks.map(({ id }) => id))
  const chatIds = request.chatIds.filter((id) => !run.has(id))
  return chatIds.length > 0 ? { ...request, chatIds } : null
}
