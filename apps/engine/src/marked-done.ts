import {
  type Chat,
  type DoneAsk,
  type MarkedDone,
  type Params,
  RequestError,
  type TakenBackDone,
  type TaskState,
} from '@vecdo/protocol'
import type { Decider } from './decider.ts'
import type { SaidEnough } from './enough.ts'
import { ENDS_THERE, endsJob, IS_GONE, TELL_FIRST } from './enough-words.ts'
import { membersOf } from './managing.ts'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'

// "Done", which the user says themselves, as the owner asked on 2027-01-01: what an agent leaves or asks at its end often
// needs no answer, and whatever they pressed or wrote to be rid of it woke the agent, and the task worked again. So they
// mark it as done: for one task or for many at once, it is over as it is. That is the end that they give the work for good
// (enough.ts), by a press, and nothing else: no agent begins, no AI is asked for anything, nothing that waits is allowed,
// and code, branch and pull request stay as they are.
//
// What is here besides is what they have to know before that, each once:
//
// - What no Undo brings back: an agent in the middle of its work, its checks, its review, a command in the background for
//   which it waits, or the merge of its pull request by the Decider. The answer says what ends, nothing is done yet, and the
//   same request once more names the turns that may end. Another turn that began meanwhile they have not seen, so they are
//   told of that one too. A task in which nothing runs is marked at once. No client can leave this out (`press`).
// - The tasks below a main chat. They neither end nor go on without a word: the answer names each in which something is
//   open, and they say of all of them whether they are done too.
//
// An Undo names the moment of the end that it takes back, so one that comes late, or from another window, never takes back
// another one. It starts nothing and has nothing read either: how they had stopped or ended the work before holds again.

/** How a task stands in which something is open, so that its main chat is not marked over its head. */
const IS_OPEN: ReadonlySet<TaskState['is']> = new Set(['works', 'watches', 'needs', 'problem', 'paused'])

/** Why one of many is not marked, when something broke. The others are marked all the same. */
const BROKEN = 'Vecdo could not do this. Try it again in a moment'

/** So many are written down together (`Store.together`): enough for a thousand to be quick, and few if the engine dies then. */
const TOGETHER = 25

export interface MarkParts {
  store: Store
  enough: Pick<SaidEnough, 'mark' | 'press' | 'isMarked' | 'cannotEnd' | 'takesBack'>
  runner: Pick<Runner, 'does'>
  decider: Pick<Decider, 'isMerging'>
  /** How the task of a chat stands now. */
  stateOf: (chat: Chat) => TaskState | undefined
  now?: (() => number) | undefined
}

export class MarkedByUser {
  readonly #parts: MarkParts
  readonly #store: Store

  constructor(parts: MarkParts) {
    this.#parts = parts
    this.#store = parts.store
  }

  /** What they have to be told before all of these are marked, and nothing is done by asking. Empty: nothing. */
  asks({ chatIds, ends = [], goOnChatIds = [] }: Params<'chat.done'>): DoneAsk[] {
    return this.#asks(this.#chosen(chatIds).chosen, new Set(ends), new Set([...chatIds, ...goOnChatIds]))
  }

  /** Marks all of these, or none of them while something is to be told first (`asks`). */
  mark(params: Params<'chat.done'>): MarkedDone {
    const asks = this.asks(params)
    if (asks.length > 0) return { done: [], left: [], asks }
    const { chosen, left } = this.#chosen(params.chatIds)
    // Those below a main chat first, so that it never hears of them as if they went on.
    const isMain = ({ id }: Chat) => membersOf(this.#store, id).length > 0
    const mains = new Set(chosen.filter(isMain))
    const at = (this.#parts.now ?? Date.now)()
    const done: MarkedDone['done'] = []
    this.#each([...chosen.filter((chat) => !mains.has(chat)), ...mains], ({ id }) => {
      try {
        this.#parts.enough.mark(id, at)
        // What an Undo takes back is the end that stands there now.
        done.push({ id, at: this.#store.enoughOf(id)?.at ?? at })
      } catch (error) {
        console.error(`The chat ${id} could not be marked as done`, error)
        left.push({ id, why: BROKEN })
      }
    })
    return { done, left, asks: [] }
  }

  /**
   * The same for one chat with `chat.enough`, whose answer has no room for what they have to be told first: where there is
   * something of that, nothing is done, whoever asks.
   */
  press(id: string): Chat {
    if (this.asks({ chatIds: [id] }).length > 0) throw new RequestError('invalid', TELL_FIRST)
    return this.#parts.enough.press(id, true)
  }

  /** Takes back just these ends. What the user ended anew since, or went on with, stays. */
  takeBack({ chats }: Params<'chat.notDone'>): TakenBackDone {
    const done: string[] = []
    const left: TakenBackDone['left'] = []
    this.#each(chats, ({ id, at }) => {
      const chat = this.#store.findChat(id)
      const why = chat ? (this.#archived(chat) ?? this.#parts.enough.takesBack(chat, at)) : IS_GONE
      if (why) left.push({ id, why })
      else done.push(id)
    })
    return { done, left }
  }

  #each<T>(all: readonly T[], work: (one: T) => void): void {
    for (let from = 0; from < all.length; from += TOGETHER)
      this.#store.together(() => all.slice(from, from + TOGETHER).forEach(work))
  }

  /** Those that can be marked now, each once, and why the others cannot. What is marked already is in neither. */
  #chosen(chatIds: readonly string[]): { chosen: Chat[]; left: MarkedDone['left'] } {
    const chosen: Chat[] = []
    const left: MarkedDone['left'] = []
    for (const id of new Set(chatIds)) {
      const chat = this.#store.findChat(id)
      const why = chat ? this.#parts.enough.cannotEnd(chat) : IS_GONE
      if (why) left.push({ id, why })
      else if (chat && !this.#parts.enough.isMarked(id)) chosen.push(chat)
    }
    return { chosen, left }
  }

  #archived({ workspaceId }: Chat): string | null {
    const { name, archivedAt } = this.#store.getWorkspace(workspaceId)
    return archivedAt === null ? null : `"${name}" is archived already`
  }

  /** What they have to know first. `known`: those that are marked with this or go on, as they said already. */
  #asks(chosen: readonly Chat[], ends: ReadonlySet<string>, known: ReadonlySet<string>): DoneAsk[] {
    const asks = new Map<string, DoneAsk>()
    for (const chat of chosen) {
      const ask = this.#askOf(chat)
      if (ask.turnId && !ends.has(ask.turnId)) asks.set(chat.id, ask)
    }
    for (const { id } of chosen)
      for (const { chat } of membersOf(this.#store, id)) {
        if (known.has(chat.id) || asks.has(chat.id) || this.#store.isAtRest(chat.id)) continue
        const { is } = this.#parts.stateOf(chat) ?? {}
        if (is && IS_OPEN.has(is)) asks.set(chat.id, { ...this.#askOf(chat), below: id })
      }
    return [...asks.values()]
  }

  #askOf(chat: Chat): DoneAsk {
    const ends = this.#endsIn(chat)
    return { id: chat.id, ends, turnId: ends.length > 0 ? (chat.lastTurn?.id ?? null) : null }
  }

  /** What ends in a chat with its work, and does not come back by an Undo. */
  #endsIn({ id, status, lined, lastTurn }: Chat): string[] {
    if (lined) return [ENDS_THERE.lined]
    const does =
      lastTurn && (status === 'running' || status === 'waiting') ? this.#parts.runner.does(lastTurn.id) : null
    if (!lastTurn) return []
    // Its turn is over, and the Decider merges by what that turn has done.
    if (!does) return this.#parts.decider.isMerging(id) ? [ENDS_THERE.merges] : []
    if (does === 'rests') {
      const jobs = this.#jobsOf(lastTurn.id)
      return jobs.length > 0 ? jobs.map(endsJob) : [ENDS_THERE.rests]
    }
    if (does !== 'works') return [ENDS_THERE[does]]
    const waiting = this.#store.listDecisions({ chatId: id, status: 'waiting' })
    if (waiting.length === 0) return [ENDS_THERE.works]
    return [waiting.some(({ category }) => category !== 'question') ? ENDS_THERE.permits : ENDS_THERE.asks]
  }

  /** The commands for which its agent waits, as it named them. */
  #jobsOf(turnId: string): string[] {
    const last = this.#store.readTurn(turnId).findLast((event) => event.type === 'jobs')
    return last?.type === 'jobs' ? last.jobs.map(({ title }) => title) : []
  }
}
