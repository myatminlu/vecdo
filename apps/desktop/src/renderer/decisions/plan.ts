import { amountIn, type Decision, dollars, FULL_ACCESS, PERMISSION, trashChosen } from '@vecdo/protocol'

// What the Decision Box page shows, without React, so that tests can check it.

/** A part of what Vecdo Bot did, as the card "While you were away" shows it. `to`: `null` for until now. */
export interface LogPart {
  what: 'allowed' | 'answered'
  from: number
  to: number | null
}

/** What each part is called, and the kinds of the log that are in it. */
export const LOG_PARTS: Record<LogPart['what'], { name: string; kinds: string[] }> = {
  // Also what Vecdo could not read first, which the bot let go on once.
  allowed: { name: 'Allowed by Vecdo Bot', kinds: ['allow', 'script'] },
  // Those that Vecdo answered itself stand there too, each with who it was.
  answered: { name: 'Questions answered for you', kinds: ['answer', 'chose'] },
}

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
  return isPermission({ category }) ? 'Allow — counted once' : null
}

/** Whether a decision lets an agent do something, like run a command: no question, sign-in or budget. */
export const isPermission = ({ category }: Pick<Decision, 'category'>): boolean =>
  category !== 'question' && category !== 'signIn' && category !== 'spend'

/** What a decision says of itself once it was set aside for the user, see `Aside`. */
export type OfAside = Pick<Decision, 'category' | 'aside'> & Partial<Pick<Decision, 'also' | 'trash'>>

const ASKED_THEN: ReadonlySet<Decision['category']> = new Set(['spend', 'secret', 'signIn'] as const)

/**
 * Money, a password, a sign-in or files that go to the Trash: the user is asked about it when its task comes to it, so
 * letting the task do it allows nothing yet. As the engine has it (`asksThen` in let-do.ts), but for a tool whose
 * arguments are too long for its card, which only the engine tells.
 */
export const asksThen = ({ category, also = [], trash = null }: Omit<OfAside, 'aside'>): boolean =>
  trash !== null || [category, ...also.map((one) => one.category)].some((one) => ASKED_THEN.has(one))

/** Whether the engine saw something that was set aside end well. Nothing else is told as done. */
export const isWell = ({ ended }: Pick<NonNullable<Decision['aside']>, 'ended'>): boolean => ended === 'well'
const DONE = 'done, as you let it'

/** How one that was set aside stands, for the log and the Decision Box. Empty for every other decision. */
export function asideWords(decision: OfAside): string {
  const { aside } = decision
  // The question that came when the user let its task ask, which they answer like every other.
  if (!aside || (aside.of && aside.state === 'allowed')) return ''
  const asks = asksThen(decision)
  const failed = aside.ended === 'failed'
  const words: Record<typeof aside.state, string> = {
    open: 'waits on your list',
    allowed: asks ? 'you are asked when its task comes to it' : 'you let its task do it, once',
    used: failed
      ? 'it ran and failed'
      : asks
        ? 'you were asked about it'
        : isWell(aside)
          ? DONE
          : 'its task came to it',
    dropped: 'you dropped it',
    same: 'wanted again',
    left: 'left out',
    closed: 'closed, not done',
  }
  return words[aside.state]
}

/** The answers that allow what a permission asks. */
const YES = new Set<string>([
  ...[PERMISSION.once, PERMISSION.forTask, PERMISSION.always, PERMISSION.everything, FULL_ACCESS],
])

/** Whether a permission was allowed, all of it or, for a move to the Trash, some. Every other answer to one means no. */
export const allows = ({ answer, trash }: Pick<Decision, 'answer' | 'trash'>): boolean =>
  answer !== null && (YES.has(answer) || (trash !== null && trashChosen(answer, trash) !== null))

/** Whether an answer to a permission is the user's own words, which the agent hears, and not one of the buttons. */
export const inOwnWords = (decision: Pick<Decision, 'answer' | 'trash'>): boolean =>
  decision.answer !== null && decision.answer !== PERMISSION.no && !allows(decision)

/**
 * What a decided row says on its right, like "Allowed", "Not allowed", "Answered “MMK”", "Allowed up to $2" or "Waits on
 * your list".
 */
export function resultOf(decision: Decision): string {
  if (decision.status !== 'answered') return 'Not answered'
  // Nobody answered here while the user is not asked: how it stands on their list, or that it was told another way.
  const aside = asideWords(decision)
  if (aside) return `${aside.charAt(0).toUpperCase()}${aside.slice(1)}`
  if (decision.bot?.way ?? decision.way) return 'Told another way'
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
    case PERMISSION.everything:
      return 'Everything allowed in the task'
    case PERMISSION.no:
      return 'Not allowed'
    case FULL_ACCESS:
      return 'Full access for the project'
    default:
      // Only some of what would go to the Trash.
      if (allows(decision)) return 'Allowed in part'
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
