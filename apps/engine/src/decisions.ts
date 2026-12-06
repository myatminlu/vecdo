import { randomUUID } from 'node:crypto'
import { type Decision, PERMISSION, RequestError, type Turn } from '@vecdo/protocol'
import type { Permission, Question } from './adapter.ts'
import { type Concern, concernsOf } from './policy.ts'
import { callsIn, withoutShell } from './shell.ts'
import type { Store } from './store.ts'

/** Never allowed for good, because they can lose data. */
const ALWAYS_ASKED = new Set<Decision['category']>(['data', 'history'])
const DONT_SPEND = "Don't spend"

/** "$5", or "$4.50". */
export const dollars = (usd: number) => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`

/** The amount in an answer about spending, also in the user's own words and with Burmese digits. `null`: nothing. */
export function amountIn(answer: string): number | null {
  if (answer === DONT_SPEND) return null
  const digits = answer.replace(/[၀-၉]/g, (digit) => String(digit.charCodeAt(0) - 0x1040))
  const found = /\d+(?:[.,]\d+)?/.exec(digits)
  const usd = found ? Math.floor(Number(found[0].replace(',', '.')) * 100) / 100 : 0
  return usd > 0 ? usd : null
}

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

  /**
   * Before a task spends money with an API key, and again when it has spent what was allowed. No estimate, as the owner
   * decided: a cap, which the user can change by answering with another amount. Gives the amount, `null` for nothing.
   */
  async spend(
    turn: Turn,
    {
      id,
      label,
      offer,
      left,
      budget,
      allowed,
    }: { id: string; label: string; offer: number; left: number; budget: number; allowed: number },
  ): Promise<number | null> {
    const title =
      allowed > 0
        ? `This task has spent the ${dollars(allowed)} allowed with "${label}". Spend up to ${dollars(offer)} more?`
        : `Use the key "${label}" for this task, up to ${dollars(offer)}?`
    const detail = `Every message with a key costs money. ${dollars(left)} of ${dollars(budget)} is left this month. Answer with another amount to allow that instead.`
    const options = [`Spend up to ${dollars(offer)}`, DONT_SPEND].map((option) => ({
      label: option,
      description: null,
    }))
    return amountIn(await this.#wait(turn, { category: 'spend', title, detail, options, multiple: false }, id))
  }

  /**
   * Lets a command pass, or asks when it cannot be undone or leaves this computer. What the user has turned off in
   * "When to ask" passes, but only when nothing else in the same line needs a question.
   */
  async permit(turn: Turn, command: string, workspace: string, folder?: string): Promise<Permission> {
    const [concern] = concernsOf(command, workspace, folder).filter((concern) => this.#asks(concern))
    if (!concern) return { allowed: true }
    const detail = withoutShell(command)
    // A refusal holds up the whole line, also the harmless parts that the agent still needs.
    const others = callsIn(detail).length > 1 ? ' Nothing of this command has run. Run its other parts without it.' : ''
    // The same question, not everything of its kind: allowing a push does not allow merging a pull request.
    const isSame = (earlier: Decision) => earlier.category === concern.category && earlier.title === concern.title
    return this.#allow(turn, { ...concern, detail }, isSame, others)
  }

  /** Asks before an agent uses a tool of an MCP server that may change or delete something. */
  allowTool(turn: Turn, title: string, detail: string): Promise<Permission> {
    const isSame = (earlier: Decision) => earlier.category === 'tool' && earlier.title === title
    return this.#allow(turn, { category: 'tool', title, detail }, isSame, '')
  }

  /** Whether the user wants to be asked about this. Deleting and spending money are always asked. */
  #asks({ category }: Concern): boolean {
    const { askBefore } = this.#store.getSettings()
    if (category === 'push' || category === 'deploy') return askBefore.push
    if (category === 'publish') return askBefore.publish
    return true
  }

  /** Asks, unless the user has allowed the same before: for the whole task, or for good in this project. */
  async #allow(
    turn: Turn,
    decision: Pick<Decision, 'category' | 'title' | 'detail'>,
    isSame: (earlier: Decision) => boolean,
    afterRefusal: string,
  ): Promise<Permission> {
    const before = this.#store.listDecisions({ status: 'answered', chatId: turn.chatId })
    if (before.some((d) => isSame(d) && d.answer === PERMISSION.forTask)) return { allowed: true }
    const { category, title } = decision
    const projectId = this.#store.projectOf(turn.chatId)
    // For a tool, the tool counts. Its arguments differ every time.
    const detail = category === 'tool' ? null : decision.detail
    if (this.#store.findAllowed(projectId, { category, title, detail })) {
      const text = `It is always allowed in this project, so nobody was asked: ${detail ?? title}`
      this.#store.append(turn, { type: 'notice', text })
      return { allowed: true }
    }
    const canAlways = !ALWAYS_ASKED.has(category)
    const options = Object.values(PERMISSION)
      .filter((label) => canAlways || label !== PERMISSION.always)
      .map((label) => ({ label, description: null }))
    const id = randomUUID()
    const answer = await this.#wait(turn, { ...decision, options, multiple: false }, id)
    if (answer === PERMISSION.always && canAlways) {
      this.#store.addAllowed({ id: randomUUID(), projectId, category, title, detail, decisionId: id })
      return { allowed: true }
    }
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

  #wait(turn: Turn, decision: Pick<Decision, 'category'> & Question, id: string = randomUUID()): Promise<string> {
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { turnId: turn.id, resolve, reject })
      this.#store.addDecision(turn, { id, ...decision })
    })
  }
}
