import type { LeftItem, LeftOption, StatusSection } from '@vecdo/protocol'

// What the card of what is left to the user does, without React, so that tests can check it. The owner asked on
// 2026-12-10 for one thing at a time, answered in the card, like a question of an agent. It shows what the Decider
// leaves to the user, and else what the agent left to them in its status, which is mostly optional.

/**
 * What the user answered to each thing of a card, by its place: `null` or missing while it has no answer, `SKIPPED`
 * when they skipped it, which is not sent.
 */
export type Answers = (string | null)[]

/** The answer of a thing that the user skipped. */
export const SKIPPED = ''

/** A thing of a card: what the Decider leaves, or a point of the agent's status, with a link and a sign-in it offers. */
export interface CardItem extends LeftItem {
  /** A link in its words, like a pull request, which opens with a button. */
  url?: string | null
  /** An MCP server that the user only needs to sign in to, which Vecdo can start. */
  signIn?: string | null
}

/**
 * The things of a card and what happens next. `decisionId`: the question that waits for them, `multiple` when it takes
 * more than one of its options.
 */
export interface CardLeft {
  items: CardItem[]
  next: string
  decisionId: string | null
  multiple?: boolean | undefined
}

/** Who left the things to the user: the Decider, or the agent in its status, whose points are optional. */
export type CardSource = 'decider' | 'agent'

/** What happens next with the points of the agent: they are optional. */
export const AGENT_NEXT = 'Optional: answer what you want and skip the rest.'

/** The first link of some words, without what ends a sentence after it. */
export const urlIn = (text: string): string | null =>
  /https?:\/\/[^\s<>"'`]+/.exec(text)?.[0].replace(/[.,;:!?)\]]+$/, '') ?? null

/** The words of a thing without its link, which its button opens, and without a colon that led to it. */
export const withoutUrl = (text: string, url: string | null): string =>
  url
    ? text
        .replace(url, '')
        .replace(/[\s:：-]+$/, '')
        .trim() || text
    : text

/** What the button of a link says: a pull request or an issue of GitHub by its number, else that it opens. */
export function linkLabel(url: string): string {
  const github = /github\.com\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)/.exec(url)
  if (github) return `Open ${github[1] === 'pull' ? 'PR' : 'issue'} #${github[2]}`
  return 'Open link'
}

/**
 * What the agent left to the user in its status, as things of the card: each point with the options it offers and the
 * one the agent recommends, its link, and a sign-in that Vecdo can start.
 */
export function agentLeft(section: StatusSection): CardLeft {
  return {
    items: section.items.map((text, n) => {
      const point = section.points?.[n] ?? null
      const url = urlIn(text)
      const recommended = point?.recommended ?? null
      return {
        ...{ what: withoutUrl(text, url), why: '', leaning: recommended, reason: '', sure: null, point: text },
        options: (point?.options ?? []).map((label) => ({
          ...{ label, means: '' },
          ...(label === recommended ? { leaning: true } : {}),
        })),
        ...{ url, signIn: point?.signIn ?? null },
      }
    }),
    next: AGENT_NEXT,
    decisionId: null,
  }
}

/**
 * The choices of a thing as buttons: its options, and the Decider's own answer as one more when it is none of them, so
 * that it can always be chosen with one click.
 */
export function choicesOf(item: LeftItem): LeftOption[] {
  const named = item.options.some(({ leaning }) => leaning)
  if (item.leaning === null || named) return item.options
  return [...item.options, { label: item.leaning, means: '', leaning: true }]
}

/**
 * The one message that takes the answers to the agent: a line for each answered thing, in the words the agent used for
 * it in its status when there are some, else in the Decider's, with the answer after it, like Reply in the status.
 */
export function answersMessage(left: CardLeft, answers: Answers): string {
  return left.items
    .flatMap((item, n) => {
      const answer = answers[n]?.trim()
      return answer ? [`${(item.point ?? item.what).trim()} — ${answer}`] : []
    })
    .join('\n')
}

/** Whether a thing is still open: neither answered nor skipped. */
export const isOpen = (answers: Answers, n: number) => answers[n] === null || answers[n] === undefined

/** The next thing without an answer after `from`, going round; `null` when every one has an answer or was skipped. */
export function nextOpen(answers: Answers, count: number, from: number): number | null {
  for (let step = 1; step <= count; step++) {
    const n = (((from + step) % count) + count) % count
    if (isOpen(answers, n)) return n
  }
  return null
}

/** How many of the things have an answer, not counting the skipped ones. */
export const answeredCount = (answers: Answers, count: number) =>
  Array.from({ length: count }, (_, n) => answers[n]).filter(Boolean).length

/** How many of the things were skipped. */
export const skippedCount = (answers: Answers, count: number) =>
  Array.from({ length: count }, (_, n) => answers[n]).filter((answer) => answer === SKIPPED).length

/**
 * What the quiet line of a card says once the user has dealt with it: their answer to a question, how many they
 * answered in it, or that they wrote in the chat instead.
 */
export function quietWords(
  count: number,
  answered: number,
  question: string | null,
  {
    skipped = 0,
    byDecider = false,
    dropped = false,
  }: { skipped?: number; byDecider?: boolean; dropped?: boolean } = {},
): string {
  if (question !== null) return `Answered: ${question}`
  if (dropped) return 'No longer asked: its turn ended'
  if (byDecider && answered + skipped === 0) return 'The Decider answered'
  if (answered + skipped === 0)
    return count === 1 ? 'You replied in the chat' : `${count} things · you replied in the chat`
  if (answered === 0) return count === 1 ? 'Skipped' : `All ${count} skipped`
  const parts = [
    answered === count ? (count === 1 ? 'Answered' : `All ${count} answered`) : `${answered} of ${count} answered`,
  ]
  if (skipped > 0) parts.push(`${skipped} skipped`)
  return parts.join(', ')
}

/** Under the things: what happens next, and that the answers go together. */
export const footOf = (left: CardLeft) =>
  left.items.length > 1
    ? `${left.next} Your answers go together, once all ${left.items.length} are answered${left.next === AGENT_NEXT ? ' or skipped' : ''}.`
    : left.next

/** The most dots in a row; past them, a window of them around the one shown, with how many more there are. */
export const MOST_DOTS = 12

/**
 * Which things have a dot: all of them up to `MOST_DOTS`, else as many around the one shown, from `start` to before
 * `end`, so that the row stays as short with 30 things as with 12.
 */
export function dotsOf(count: number, at: number, most = MOST_DOTS): { start: number; end: number } {
  if (count <= most) return { start: 0, end: count }
  const start = Math.min(Math.max(at - Math.floor(most / 2) + 1, 0), count - most)
  return { start, end: start + most }
}

/**
 * Where the answers of a card are: still being given, all given and ready to go, which they do at once unless sending
 * failed or the app closed meanwhile, and then a button sends them, or gone to the agent.
 */
export type CardState = 'answering' | 'ready' | 'sent'

export function cardState(answers: Answers, count: number, sent: boolean): CardState {
  if (sent) return 'sent'
  return nextOpen(answers, count, -1) === null ? 'ready' : 'answering'
}

/**
 * The id of the message that takes some answers: the one they were sent with before when the words are the same, so that
 * the engine keeps them once, else a new one, since other words are another message.
 */
export function messageIdOf(
  kept: { message: string | null; words?: string | null } | null,
  words: string,
  fresh: () => string,
): string {
  return kept?.message && kept.words === words ? kept.message : fresh()
}
