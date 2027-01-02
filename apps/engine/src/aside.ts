import { amountIn, type Decision, DONT_SPEND, PERMISSION, trashChosen, type Way } from '@vecdo/protocol'
import { CHECKS_STOP, DECIDE_YOURSELF, isOwnQuestion } from './instructions.ts'
import { inLine } from './vecdo-bot-lines.ts'

// What becomes of what a task asks while the user handed over everything and is not asked (`Store.withoutAsking`), as the
// owner decided on 2026-12-24. What Vecdo Bot may answer, it answers as always (authority.ts). Nothing else waits: Vecdo
// answers a question of an agent itself, and a permission is set aside for the user, on their list, while its task does
// all the rest that needs nobody. Nothing here allows anything.
//
// With full permission, as the owner decided on 2026-12-25, the same becomes of a permission that stays theirs
// (full-permission.ts): in a task of Vecdo Bot as here, and in one that they lead by Vecdo itself (set-aside.ts).
// Questions of agents wait for them there as always.

/** The answer to a permission that allows nothing. */
export function noOf({ category, options }: Pick<Decision, 'category' | 'options'>): string {
  if (category === 'spend') return DONT_SPEND
  // Like "Go on without Figma".
  if (category === 'signIn') return options.at(-1)?.label ?? PERMISSION.no
  return PERMISSION.no
}

/** Whether an answer to a permission allows it, or a part of it. */
export function allows(decision: Decision, answer: string): boolean {
  if (decision.category === 'spend') return amountIn(answer) !== null
  if (decision.trash) return trashChosen(answer, decision.trash) !== null
  return answer !== noOf(decision) && decision.options.some(({ label }) => label === answer)
}

/**
 * Whether nobody has decided a permission that Vecdo Bot may give: it has no login, it answers nothing now, or it did not
 * get to it. That says nothing against its task.
 */
export const isUndecided = ({ bot, authority }: Pick<Decision, 'bot' | 'authority'>): boolean =>
  (bot?.why ?? null) === null && (authority?.class === 'A' || authority?.class === 'B')

const REFUSED = 'Vecdo Bot did not allow it'
/** Why something is on the list of the user that Vecdo Bot said no to: they read its reason before they allow it. */
export function refusedByBot(why: string | null): string {
  const said = inLine(why ?? '', 300)
  return `${REFUSED}${said && `: ${said}`}${/\p{P}$/u.test(said) ? '' : '.'}`
}
/** Whether that is why it was left to them, and not that nobody has decided it. */
export const isRefusedByBot = (left: string | null | undefined): boolean => left?.includes(REFUSED) === true

/** Within this time it is counted what a task asks, what it wants and does not get, and how often it is told another way. */
export const COUNTS_MS = 10 * 60_000
/** So many steps within that time a task is told how to do in another way, before one more is left out. */
const MOST_TOLD = 3
/** So many steps of one run are remembered. */
const MOST_KEPT = 100

/** What a permission is about, as one step of its task: the same words ask for the same. */
export const stepOf = ({ category, title, detail }: Pick<Decision, 'category' | 'title' | 'detail'>): string =>
  JSON.stringify([category, title, detail])

/**
 * How tasks were told to do something in another way first, for which nobody has to be asked. Each step once in a run of
 * their agent, because a run that is cut off may not have read what it was told last. Such a run may take hours, and that
 * an earlier step could be done otherwise tells its agent nothing of the next one, which would be left out for no reason.
 * A task that only writes the same in more and more ways hears it a few times, and then that it is left out.
 */
export class WaysTold {
  readonly #told = new Map<string, { way: Way; step: string; at: number }[]>()
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  /** Whether the agent of a turn was told this way already, of whatever step. */
  has(turnId: string, way: Way): boolean {
    return this.#told.get(turnId)?.some((one) => one.way === way) === true
  }

  /** The run of the agent of a turn ended, and maybe not the turn. */
  forget(turnId: string): void {
    this.#told.delete(turnId)
  }

  /** Whether the agent of a turn is told so for a step, as it was not yet. It is from now on. */
  isNew(turnId: string, way: Way | null, step: string): boolean {
    if (!way) return false
    const at = this.#now()
    const told = this.#told.get(turnId) ?? []
    if (told.some((one) => one.way === way && one.step === step)) return false
    if (told.filter((one) => Math.abs(at - one.at) < COUNTS_MS).length >= MOST_TOLD) return false
    this.#told.set(turnId, [...told, { way, step, at }].slice(-MOST_KEPT))
    // Only the latest turns are remembered.
    for (const old of this.#told.keys()) {
      if (this.#told.size <= 200) break
      this.#told.delete(old)
    }
    return true
  }
}

/** What the agent recommends as the answer to its question, `null` where it does not say it clearly. */
export function recommendedIn({ options, multiple }: Pick<Decision, 'options' | 'multiple'>): string | null {
  const labels = options.filter(({ recommended }) => recommended).map(({ label }) => label)
  return labels.length === 1 || (multiple && labels.length > 0) ? labels.join(', ') : null
}

/**
 * What Vecdo answers to a question that nobody else answers: what the agent recommends, or that it decides itself, in
 * the words of `itself`. To its own question about checks that still fail it says stop, because every other answer would
 * begin the same tries again.
 */
export const ownAnswer = (
  decision: Pick<Decision, 'title' | 'options' | 'multiple'>,
  itself = DECIDE_YOURSELF,
): string => (isOwnQuestion(decision.title) ? CHECKS_STOP : (recommendedIn(decision) ?? itself))
