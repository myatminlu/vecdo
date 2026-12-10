import { expect, test } from 'vitest'
import { problemsIn, type TurnEvent, TurnReviews } from '../src/index.ts'

// What became of the problems that the reviews of a turn found, which the end of the turn shows, as the owner decided on
// 2026-12-10 (A).

const FOUND = '- login.ts:1 lets everyone in\n- the README says otherwise'
const start: TurnEvent = { type: 'turn.started', accountId: crypto.randomUUID(), model: 'opus', text: 'Go' }
const review = (ok: boolean, how: { fixes?: true; merge?: true } = {}): TurnEvent[] => [
  { type: 'review.started', accountId: crypto.randomUUID(), model: 'opus', ...how },
  { type: 'review.finished', ok, findings: ok ? '' : FOUND, ...(how.merge ? { merge: true } : {}) },
]
const outcome = (events: TurnEvent[]) => {
  const reviews = new TurnReviews()
  for (const event of events) reviews.add(event)
  return reviews.outcome
}

test('the review of a pull request before a merge of the Decider is none of the turn’s', () => {
  const merge = (ok: boolean) => review(ok, { merge: true })
  const fixes = (ok: boolean) => review(ok, { fixes: true })
  // While the turn waits for an answer, before its own review: what it found the agent fixes, and the turn's own review
  // decides.
  expect(outcome([start, ...merge(false), ...review(false), ...fixes(true)])).toEqual({ review: 'fixed' })
  expect(outcome([start, ...merge(false), ...review(true)])).toBeNull()
  // While a fix waits for an answer: the review of the fixes still belongs to the first review.
  expect(outcome([start, ...review(false), ...merge(false), ...fixes(true)])).toEqual({ review: 'fixed' })
  expect(outcome([start, ...review(false), ...merge(true), ...fixes(false)])).toEqual({ review: 'open', left: FOUND })
  // One that could not run ends without its answer, and the next review of the turn is still the turn's.
  const unfinished = merge(false)[0] as TurnEvent
  expect(outcome([start, unfinished, ...review(false), ...fixes(true)])).toEqual({ review: 'fixed' })
  // One of a merge decided after the turn before, which runs while the turn's own review runs: each keeps its answer.
  const [own, ownEnd] = review(false) as [TurnEvent, TurnEvent]
  const [other, otherEnd] = merge(true) as [TurnEvent, TurnEvent]
  expect(outcome([start, own, other, ownEnd, otherEnd])).toEqual({ review: 'found' })
  expect(outcome([start, own, other, ownEnd, otherEnd, ...fixes(true)])).toEqual({ review: 'fixed' })
  // Whatever it found, also after the turn.
  expect(outcome([start, ...review(true), ...merge(false)])).toBeNull()
})

test('the problems of a review are counted by the lines of their list, and there is at least one', () => {
  expect(problemsIn(FOUND)).toBe(2)
  expect(problemsIn('1. The tests fail\n2) The build fails\nas the log says')).toBe(2)
  expect(problemsIn('The tests fail.')).toBe(1)
})

test('a change whose review gave no answer is not reviewed, after problems found or left and before problems fixed', () => {
  const fixes = (ok: boolean) => review(ok, { fixes: true })
  // Like at a limit, or when the user allowed no more money: started, and no answer.
  const unanswered = review(true)[0] as TurnEvent
  const fixesUnanswered = fixes(true)[0] as TurnEvent
  expect(outcome([start, unanswered])).toEqual({ review: 'skipped' })
  // What the user wrote meanwhile, reviewed alone.
  expect(outcome([start, unanswered, ...review(true)])).toEqual({ review: 'skipped' })
  expect(outcome([start, ...review(false), ...fixes(true), unanswered])).toEqual({ review: 'skipped' })
  // Problems that nobody looked at again, or that are left, say more.
  expect(outcome([start, ...review(false), fixesUnanswered])).toEqual({ review: 'found' })
  expect(outcome([start, ...review(false), unanswered])).toEqual({ review: 'found' })
  expect(outcome([start, ...review(false), ...fixes(false), ...fixes(false), unanswered])).toEqual({
    review: 'open',
    left: FOUND,
  })
  // The review of a merge without an answer is none of the turn's.
  expect(outcome([start, review(true, { merge: true })[0] as TurnEvent])).toBeNull()
  expect(outcome([start, ...review(true)])).toBeNull()
  expect(outcome([start])).toBeNull()
})

test('problems that the review of the fixes was not shown are left to the user, whatever it found', () => {
  const unseen = '- login.ts:9 logs the password'
  const fixes = (ok: boolean): TurnEvent[] => [
    { type: 'review.started', accountId: crypto.randomUUID(), model: 'opus', fixes: true },
    { type: 'review.finished', ok, findings: ok ? '' : FOUND, unseen },
  ]
  expect(outcome([start, ...review(false), ...fixes(true)])).toEqual({ review: 'open', left: unseen })
  expect(outcome([start, ...review(false), ...fixes(false)])).toEqual({ review: 'open', left: `${FOUND}\n${unseen}` })
})
