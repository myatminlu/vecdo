import { amountIn, type Decision, DONT_SPEND, PERMISSION, trashChosen } from '@vecdo/protocol'
import { CHECKS_STOP, DECIDE_YOURSELF, isOwnQuestion } from './instructions.ts'

// What becomes of what a task asks while the user handed over everything and is not asked (`Store.withoutAsking`), as the
// owner decided on 2026-12-24. What Vecdo Bot may answer, it answers as always (authority.ts). Nothing else waits: Vecdo
// answers a question of an agent itself, and a permission is set aside for the user, on their list, while its task does
// all the rest that needs nobody. Nothing here allows anything.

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

/** What the agent recommends as the answer to its question, `null` where it does not say it clearly. */
export function recommendedIn({ options, multiple }: Pick<Decision, 'options' | 'multiple'>): string | null {
  const labels = options.filter(({ recommended }) => recommended).map(({ label }) => label)
  return labels.length === 1 || (multiple && labels.length > 0) ? labels.join(', ') : null
}

/**
 * What Vecdo answers to a question that nobody else answers: what the agent recommends, or that it decides itself. To its
 * own question about checks that still fail it says stop, because every other answer would begin the same tries again.
 */
export const ownAnswer = (decision: Pick<Decision, 'title' | 'options' | 'multiple'>): string =>
  isOwnQuestion(decision.title) ? CHECKS_STOP : (recommendedIn(decision) ?? DECIDE_YOURSELF)
