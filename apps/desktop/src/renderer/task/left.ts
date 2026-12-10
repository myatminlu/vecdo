import type { LeftItem, LeftOption, LeftToYou } from '@vecdo/protocol'

// What the card of what is left to the user does, without React, so that tests can check it. The owner asked on
// 2026-12-10 for one thing at a time, answered in the card, like a question of an agent.

/** What the user answered to each thing of a card, by its place: `null` or missing while it has no answer. */
export type Answers = (string | null)[]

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
export function answersMessage(left: LeftToYou, answers: Answers): string {
  return left.items
    .flatMap((item, n) => {
      const answer = answers[n]?.trim()
      return answer ? [`${(item.point ?? item.what).trim()} — ${answer}`] : []
    })
    .join('\n')
}

/** The next thing without an answer after `from`, going round; `null` when every one has an answer. */
export function nextOpen(answers: Answers, count: number, from: number): number | null {
  for (let step = 1; step <= count; step++) {
    const n = (((from + step) % count) + count) % count
    if (!answers[n]) return n
  }
  return null
}

/** How many of the things have an answer. */
export const answeredCount = (answers: Answers, count: number) =>
  Array.from({ length: count }, (_, n) => answers[n]).filter(Boolean).length

/**
 * What the quiet line of a card says once the user has dealt with it: their answer to a question, how many they
 * answered in it, or that they wrote in the chat instead.
 */
export function quietWords(count: number, answered: number, question: string | null): string {
  if (question !== null) return `Answered: ${question}`
  if (answered === 0) return count === 1 ? 'You replied in the chat' : `${count} things · you replied in the chat`
  if (answered < count) return `${answered} of ${count} answered`
  return count === 1 ? 'Answered' : `All ${count} answered`
}

/** Under the things: what happens next, and that the answers go together. */
export const footOf = (left: LeftToYou) =>
  left.items.length > 1
    ? `${left.next} Your answers go together, once all ${left.items.length} are answered.`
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
