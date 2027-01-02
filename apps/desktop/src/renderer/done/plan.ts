import { type Chat, type DoneAsking, type MarkedDone, type Params, type Stood, stateOf } from '@vecdo/protocol'
import type { Task } from '../shell/plan.ts'

// "Done", which the user says of a task themselves, as the owner asked on 2027-01-01: what an agent leaves or asks at its
// end often needs no answer, and whatever they pressed to be rid of it woke the agent, and the task worked again. The engine
// does it (apps/engine/src/marked-done.ts): the task is over as it is, nobody goes on there, and nothing starts for it.
//
// What the app has for it is the same everywhere: one button (`DoneButton`), a row in the menu of a task and a button of
// the bar for the chosen ones, which all go through one hook (`useMarkDone`), with one dialog where something runs and one
// line with Undo. Here stands where the button is, and of what they are told in that dialog. What is asked of the engine
// after each answer is the same in every client (`doneWithAll` and `doneWithLess` of the protocol). No React, so that tests
// can check it.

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

/** What the user is told before these are marked. `null`: the app knows none of these tasks yet. */
export function askingOf(
  request: Params<'chat.done'>,
  { asks }: Pick<MarkedDone, 'asks'>,
  tasks: readonly Task[],
): DoneAsking | null {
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

export function toldOf({ request, asks }: DoneAsking, tasks: readonly Task[]): Told {
  const byChat = new Map(tasks.map((task) => [task.chat.id, task]))
  const of = (isBelow: boolean) =>
    asks.flatMap(({ id, ends, below }): ToldOf[] => {
      const task = byChat.get(id)
      return task && (below !== undefined) === isBelow ? [{ task, ends }] : []
    })
  return { chosen: request.chatIds.flatMap((id) => byChat.get(id) ?? []), runs: of(false), below: of(true) }
}
