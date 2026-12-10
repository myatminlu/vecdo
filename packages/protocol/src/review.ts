import type { TurnEvent } from './index.ts'

/** How many problems a review found: its lines that start like those of a list, and at least one. */
export function problemsIn(findings: string): number {
  return Math.max(1, findings.split('\n').filter((line) => /^\s*([-*•]|\d+[.)])\s/.test(line)).length)
}

/**
 * What became of the problems that the reviews of a turn found, as the owner decided on 2026-12-10 (A):
 * - `fixed`: a review of the fixes found them fixed.
 * - `open`: a review of the last fix still found problems, or problems were too many to pass on to the fix and its
 *   review, and they are `left` to the user.
 * - `found`: nobody looked at the fixes again, because a review of them was skipped or stopped, or the chat is older.
 * - `skipped`: a review of the change started and gave no answer, like at a limit or when the user allowed no more money,
 *   so nobody has looked at the change.
 */
export type ReviewOutcome =
  | { review: 'fixed' }
  | { review: 'open'; left: string }
  | { review: 'found' }
  | { review: 'skipped' }

/**
 * One review of a turn: of its change, or of only the fixes of what the review before found. `ok` is `null` until it
 * ends. `unseen`: what the review of the fixes was not shown.
 */
type Reviewed = { fixes: boolean; ok: boolean | null; findings: string; unseen: string }

/**
 * The reviews of the turn that runs, from its events, and what became of what they found. Each review of the change
 * starts a round of its own, with the reviews of its fixes after it. A turn that takes in what the user wrote meanwhile
 * reviews only what changed after that, so a later round that finds nothing does not fix what an earlier one left. The
 * review of a pull request before a merge of the Decider is none of the turn's, also when it runs while the turn waits
 * for an answer or after it.
 */
export class TurnReviews {
  #rounds: Reviewed[][] = []

  add(event: TurnEvent): void {
    if (event.type === 'turn.started') this.#rounds = []
    else if (event.type === 'review.started' && event.merge !== true) {
      const review = { fixes: event.fixes === true, ok: null, findings: '', unseen: '' }
      const round = this.#rounds.at(-1)
      if (review.fixes && round) round.push(review)
      else this.#rounds.push([review])
    } else if (event.type === 'review.finished' && event.merge !== true) {
      const review = this.#rounds.at(-1)?.at(-1)
      if (review) Object.assign(review, { ok: event.ok, findings: event.findings, unseen: event.unseen ?? '' })
    }
  }

  /**
   * What became of the problems of the turn's reviews, once it has ended: problems left first, then problems that nobody
   * looked at again, then a change that nobody reviewed. `null` when no review ran or none found a problem.
   */
  get outcome(): ReviewOutcome | null {
    const ends = this.#rounds.map(endOf)
    const left = ends.flatMap((end) => (end?.review === 'open' ? [end.left] : []))
    if (left.length > 0) return { review: 'open', left: left.join('\n') }
    for (const review of ['found', 'skipped', 'fixed'] as const)
      if (ends.some((end) => end?.review === review)) return { review }
    return null
  }
}

/** What became of what the first review of a round found. */
function endOf([first, ...fixes]: Reviewed[]): ReviewOutcome | null {
  if (!first || first.ok === true) return null
  if (first.ok === null) return { review: 'skipped' }
  const last = fixes.at(-1)
  if (!last || last.ok === null) return { review: 'found' }
  // What nobody looked at again is not fixed.
  const left = [last.ok ? '' : last.findings, last.unseen].filter((part) => part.trim()).join('\n')
  return last.ok && !left ? { review: 'fixed' } : { review: 'open', left }
}
