import { randomUUID } from 'node:crypto'
import { type Decision, PERMISSION, RequestError, type Turn } from '@vecdo/protocol'
import type { Permission, Question } from './adapter.ts'
import { concernOf } from './policy.ts'
import { callsIn, withoutShell } from './shell.ts'
import type { Store } from './store.ts'

/** Questions of agents that wait for the user. */
export class Decisions {
  readonly #store: Store
  readonly #waiting = new Map<
    string,
    { turnId: string; resolve: (answer: string) => void; reject: (e: Error) => void }
  >()

  constructor(store: Store) {
    this.#store = store
  }

  /** Ends the waiting of a turn that is being stopped. */
  cancel(turnId: string): void {
    for (const [id, waiting] of this.#waiting) {
      if (waiting.turnId !== turnId) continue
      this.#waiting.delete(id)
      waiting.reject(new Error('The turn was stopped'))
    }
  }

  /** Waits until somebody answers, however long that takes. */
  ask(turn: Turn, question: Question): Promise<string> {
    return this.#wait(turn, { category: 'question', ...question })
  }

  /** Lets a command pass, or asks when it cannot be undone or leaves this computer. */
  async permit(turn: Turn, command: string, workspace: string, folder?: string): Promise<Permission> {
    const concern = concernOf(command, workspace, folder)
    if (!concern) return { allowed: true }
    const detail = withoutShell(command)
    // A refusal holds up the whole line, also the harmless parts that the agent still needs.
    const others = callsIn(detail).length > 1 ? ' Nothing of this command has run. Run its other parts without it.' : ''
    const isSame = (earlier: Decision) => earlier.category === concern.category
    return this.#allow(turn, { ...concern, detail }, isSame, others)
  }

  /** Asks before an agent uses a tool of an MCP server that may change or delete something. */
  allowTool(turn: Turn, title: string, detail: string): Promise<Permission> {
    const isSame = (earlier: Decision) => earlier.category === 'tool' && earlier.title === title
    return this.#allow(turn, { category: 'tool', title, detail }, isSame, '')
  }

  /** Asks, unless the user has allowed the same thing for the whole task before. */
  async #allow(
    turn: Turn,
    decision: Pick<Decision, 'category' | 'title' | 'detail'>,
    isSame: (earlier: Decision) => boolean,
    afterRefusal: string,
  ): Promise<Permission> {
    const before = this.#store.listDecisions({ status: 'answered', chatId: turn.chatId })
    if (before.some((d) => isSame(d) && d.answer === PERMISSION.forTask)) return { allowed: true }
    const options = Object.values(PERMISSION).map((label) => ({ label, description: null }))
    const answer = await this.#wait(turn, { ...decision, options, multiple: false })
    if (answer === PERMISSION.once || answer === PERMISSION.forTask) return { allowed: true }
    const words = answer === PERMISSION.no ? '' : ` They said: ${answer}`
    return {
      allowed: false,
      message: `The user did not allow this.${words} Do not try to reach the same in another way.${afterRefusal}`,
    }
  }

  answer(id: string, answer: string): Decision {
    if (!this.#store.answerDecision(id, answer)) {
      const { status } = this.#store.getDecision(id)
      throw new RequestError(
        'invalid',
        status === 'answered' ? 'This was already answered' : 'This task no longer waits',
      )
    }
    this.#waiting.get(id)?.resolve(answer)
    this.#waiting.delete(id)
    return this.#store.getDecision(id)
  }

  #wait(turn: Turn, decision: Pick<Decision, 'category'> & Question): Promise<string> {
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { turnId: turn.id, resolve, reject })
      this.#store.addDecision(turn, { id, ...decision })
    })
  }
}
