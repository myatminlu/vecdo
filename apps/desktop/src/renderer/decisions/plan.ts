import { amountIn, type Decision, dollars, FULL_ACCESS, PERMISSION } from '@vecdo/protocol'

// What the Decision Box page shows, without React, so that tests can check it.

/** An answer in quotes, on one line, cut when it is long. */
function quoted(answer: string): string {
  const line = answer.replace(/\s+/g, ' ').trim()
  return `“${line.length > 40 ? `${line.slice(0, 39)}…` : line}”`
}

/** What marks an answer that was given with `vecdo` in a terminal, in the chat and in the Decision Box. */
export const FROM_TERMINAL = 'answered from the terminal'

/**
 * A yes to a permission from the terminal, as it is shown: it counted once, whatever was picked there, and the words say
 * so. `null` for every other answer, which shows as it is.
 */
export function countedOnce({
  category,
  answer,
  fromTerminal,
}: Pick<Decision, 'category' | 'answer' | 'fromTerminal'>): string | null {
  if (!fromTerminal || answer !== PERMISSION.once) return null
  return category === 'question' || category === 'signIn' || category === 'spend' ? null : 'Allow — counted once'
}

/** What a decided row says on its right, like "Allowed", "Not allowed", "Answered “MMK”" or "Allowed up to $2". */
export function resultOf(decision: Decision): string {
  if (decision.status !== 'answered') return 'Not answered'
  const answer = decision.answer ?? ''
  if (decision.category === 'question') return `Answered ${quoted(answer)}`
  // The first option signs in, like "Sign in to Figma"; the second goes on without it.
  if (decision.category === 'signIn')
    return answer === decision.options[0]?.label
      ? 'Signed in'
      : answer === decision.options[1]?.label
        ? 'Went on without it'
        : `Answered ${quoted(answer)}`
  if (decision.category === 'spend') {
    const usd = amountIn(answer)
    return usd === null ? 'Not allowed' : `Allowed up to ${dollars(usd)}`
  }
  switch (answer) {
    case PERMISSION.once:
      return countedOnce(decision) ?? 'Allowed'
    case PERMISSION.forTask:
      return 'Allowed for the task'
    case PERMISSION.always:
      return 'Always allowed'
    case PERMISSION.no:
      return 'Not allowed'
    case FULL_ACCESS:
      return 'Full access for the project'
    default:
      // Every other answer to a permission means no, and the agent hears what it says.
      return `Answered ${quoted(answer)}`
  }
}

/** When a decision was made, or when its turn ended without an answer. */
export const decidedAt = (decision: Decision) => decision.answeredAt ?? decision.createdAt

const dayOf = (at: number) => new Date(at).toDateString()

/** Like "Today", "Yesterday", "Dec 3", or "Dec 3, 2025" in another year. */
export function dayLabel(at: number, now = Date.now()): string {
  if (dayOf(at) === dayOf(now)) return 'Today'
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (dayOf(at) === yesterday.toDateString()) return 'Yesterday'
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear()
  return new Date(at).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  })
}

/** The decided ones by day, the newest first, without those that still wait. */
export function byDay(decisions: Decision[], now = Date.now()): { day: string; decisions: Decision[] }[] {
  const days: { day: string; decisions: Decision[] }[] = []
  const newestFirst = decisions
    .filter((decision) => decision.status !== 'waiting')
    .sort((a, b) => decidedAt(b) - decidedAt(a))
  for (const decision of newestFirst) {
    const day = dayLabel(decidedAt(decision), now)
    const last = days.at(-1)
    if (last?.day === day) last.decisions.push(decision)
    else days.push({ day, decisions: [decision] })
  }
  return days
}
