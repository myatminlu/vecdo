import type { Decision, Turn } from '@vecdo/protocol'
import { noOf, WaysTold } from './aside.ts'
import { COUNTS_MS, DROPPED, NOT_THERE, THERE_MS, TOO_MUCH, TRIES, TRIES_ON } from './authority.ts'
import type { Decisions } from './decisions.ts'
import type { IsTheirs } from './full-permission.ts'
import type { NewDecision, Store } from './store.ts'
import { count } from './vecdo-bot-lines.ts'

// What becomes of what only the user decides, in a task that they lead themselves with full permission, as the owner
// decided on 2026-12-25: it never waits for them. The task is told how to do the same so that nobody has to be asked,
// once in a run of its agent for each way, else it is left out, as they asked on 2026-12-26: there is no list on which
// they press something, the task does all the rest and says at its end what is left out, and what they ask for in their
// own words is done (their-words.ts). Vecdo Bot does the same for its own tasks (authority.ts).
//
// It is Vecdo's no and nobody's answer: it allows nothing and teaches nothing. A task that wants too much of it is
// paused by itself, by the same numbers as one of Vecdo Bot, and only the user lets it go on.

/** What the user reads when their list ends, because full permission holds there now. */
const leftOutLine = (steps: number, tasks: number): string => {
  const [were, none, they] =
    steps === 1 ? ['was', 'It has not run', 'It stays'] : ['were', 'None of them has run', 'They stay']
  return `Full permission has no list to press, so ${count(steps, 'step')} of ${count(tasks, 'task')} that stood on it ${were} left out. ${none}. ${they} written down in the Decision Box, under Decided. If you want one after all, tell Vecdo Bot or its task.`
}

export class SetAside {
  readonly #store: Store
  readonly #decisions: Pick<Decisions, 'setAsideNow'>
  readonly #pause: (turnId: string, why: string) => void
  readonly #tell: (text: string) => void
  readonly #now: () => number
  readonly #ways = new WaysTold()
  /** The turn of each chat that was paused for too much, so that it is paused once. */
  readonly #paused = new Map<string, string>()

  constructor(parts: {
    store: Store
    decisions: Pick<Decisions, 'setAsideNow'>
    /** Pauses a turn, so that only the user lets its task go on, and says why in its chat. */
    pause: (turnId: string, why: string) => void
    /** Tells the user in the chat of Vecdo Bot and writes it into its log. */
    tell: (text: string) => void
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#decisions = parts.decisions
    this.#pause = parts.pause
    this.#tell = parts.tell
    this.#now = parts.now ?? Date.now
  }

  /** Whether what only the user decides is set aside here in the task of a chat, and not by the gate of Vecdo Bot. */
  takes(chatId: string): boolean {
    return this.#store.setsAside(chatId) && !this.#store.ledByBot(chatId)
  }

  /** The run of the agent of a turn ended, so the next one is told what this one may not have read. */
  runEnded(turnId: string): void {
    this.#ways.forget(turnId)
  }

  /** Keeps it, without asking anybody, and gives the answer to it, which allows nothing. */
  put(turn: Turn, decision: NewDecision, { why, way }: IsTheirs): string {
    const answer = noOf(decision)
    let tooMuch: string | null = null
    this.#store.addUnasked(turn, decision, answer, (asked) => {
      const dropped = this.#store.droppedAside(asked) !== undefined
      tooMuch = this.#tooMuch(turn, asked)
      const itsWhy = dropped ? DROPPED : why
      return {
        why: tooMuch ? `${itsWhy} ${tooMuch}` : itsWhy,
        way: way && !dropped && !tooMuch && this.#ways.isNew(turn.id, way) ? way : null,
      }
    })
    // Once for a turn, which ends its step first and may want more until then.
    if (tooMuch && this.#paused.get(turn.chatId) !== turn.id) {
      this.#paused.set(turn.chatId, turn.id)
      this.#pause(turn.id, tooMuch)
    }
    return answer
  }

  /**
   * Whether a task wanted so many different things in this turn, and did not get them, that one more pauses it: why, else
   * `null`. The same step counts once, until it is tried too often.
   */
  #tooMuch(turn: Turn, asked: Decision): string | null {
    if (this.#store.triesAside(asked).here >= TRIES) return TRIES_ON
    const since = Math.max(this.#now() - COUNTS_MS, turn.createdAt)
    const { most, why } = TOO_MUCH.wants
    const stepOf = ({ category, title, detail }: Decision) => JSON.stringify([category, title, detail])
    const steps = new Set(
      this.#store
        .listDecisions({ status: 'answered', chatId: turn.chatId })
        .filter(({ category, byVecdo, createdAt }) => byVecdo && category !== 'question' && createdAt >= since)
        // Not what they let it do since.
        .filter(({ aside }) => aside?.state !== 'used' && aside?.state !== 'allowed')
        .map(stepOf),
    )
    steps.delete(stepOf(asked))
    return steps.size >= most ? why : null
  }

  /**
   * What stands on the list of the user where there is none any more, like in the moment that they turn full permission
   * on: all of it is left out, and told to them once, in one line, however much it is. None of it runs by that.
   */
  leaveOut(): void {
    const left = this.#store.leaveOut()
    if (left.length === 0) return
    const tasks = new Set(left.map(({ chatId }) => this.#store.getChat(chatId).workspaceId)).size
    this.#tell(leftOutLine(left.length, tasks))
  }

  /**
   * What the user let a task ask from their list, and nobody answered for a while, stands there again, or is left out with
   * full permission, where nothing stands on it any more.
   */
  tick(): void {
    this.leaveOut()
    for (const { id, chatId, aside, createdAt } of this.#store.listDecisions({ status: 'waiting' }))
      if (aside?.state === 'allowed' && this.takes(chatId) && Math.abs(this.#now() - createdAt) >= THERE_MS)
        this.#decisions.setAsideNow(id, NOT_THERE)
  }
}
