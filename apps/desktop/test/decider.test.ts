import type { DeciderRun, Decision } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  outcomeOf,
  runOfDecision,
  runOfMessage,
  sureOf,
  titleOf,
  weekLine,
  whoOf,
} from '../src/renderer/decider/plan.ts'

const run = (fields: Partial<DeciderRun> = {}): DeciderRun => ({
  ...{ id: crypto.randomUUID(), chatId: 'chat-1', turnId: 'turn-1', kind: 'question', decisionId: 'decision-1' },
  ...{
    mode: 'on',
    status: 'decided',
    topic: 'approach',
    answer: 'Vitest',
    confidence: 90,
    reason: 'It is the default.',
  },
  ...{ leftToUser: null, trace: null, items: null, council: null, rating: null, wanted: null, why: null },
  ...{ ratedAt: null, userAnswer: null, agreed: null, accountId: 'a', model: 'm', createdAt: 1_000, decidedAt: 2_000 },
  ...fields,
})

test('how sure the Decider is shows in words, since a percentage says less to most people', () => {
  expect([sureOf(95), sureOf(85), sureOf(84), sureOf(70), sureOf(55), sureOf(null)]).toEqual([
    'Sure',
    'Sure',
    'Fairly sure',
    'Fairly sure',
    'Not sure',
    null,
  ])
})

test('the chat finds the answer of the Decider for a question, and for a message it wrote', () => {
  const older = run({ createdAt: 1 })
  const newer = run({ createdAt: 2 })
  expect(runOfDecision([older, newer], 'decision-1')).toBe(newer)
  expect(runOfDecision([older], 'other')).toBeNull()
  const message = run({ kind: 'next', decisionId: null, answer: 'The Decider answers…' })
  expect(runOfMessage([older, message], 'chat-1', 'The Decider answers…')).toBe(message)
  expect(runOfMessage([message], 'chat-2', 'The Decider answers…')).toBeNull()
})

test('a row of the Decider says who thought, about what, and what became of it', () => {
  const decisions = [{ id: 'decision-1', title: 'Which test runner?' } as Decision]
  expect(titleOf(run(), decisions)).toBe('Which test runner?')
  const items = [
    { ask: 'Merge PR #12', answer: 'yes' },
    { ask: 'Admin first', answer: 'yes' },
  ].map((item) => ({
    ...item,
    ...{
      topic: 'merge' as const,
      confidence: 90,
      reason: '',
      evidence: [],
      leftToUser: null,
      user: null,
      agreed: null,
    },
  }))
  expect(titleOf(run({ kind: 'next', items }), decisions)).toBe('Merge PR #12 · Admin first')
  expect(whoOf(run())).toBe('Decider')
  expect(whoOf(run({ council: { second: null, questions: [], checks: [], verdict: null } }))).toBe('Council')
  expect(outcomeOf(run())).toBe('Answered')
  expect(outcomeOf(run({ kind: 'next' }))).toBe('Went on')
  expect(outcomeOf(run({ status: 'advised' }))).toBe('Left to you')
  expect(outcomeOf(run({ status: 'advised', mode: 'learn' }))).toBe('Learns')
  expect(outcomeOf(run({ agreed: true }))).toBe('The same as you')
  expect(outcomeOf(run({ agreed: false, userAnswer: 'Jest' }))).toBe('You: “Jest”')
  expect(outcomeOf(run({ rating: 'up' }))).toBe('You would choose it')
  expect(outcomeOf(run({ rating: 'down', wanted: 'Jest' }))).toBe('You wanted “Jest”')
  expect(outcomeOf(run({ status: 'thinking' }))).toBe('Thinks…')
})

test('the week of the Decider is one line', () => {
  const now = 10 * 24 * 60 * 60_000
  const recent = (fields: Partial<DeciderRun>) => run({ createdAt: now - 1_000, ...fields })
  expect(weekLine([], now)).toBe('Nothing yet this week.')
  expect(
    weekLine(
      [
        recent({}),
        recent({ agreed: true }),
        recent({ status: 'advised', agreed: false }),
        recent({ status: 'advised' }),
        run({ createdAt: 0 }),
      ],
      now,
    ),
  ).toBe('It answered 2 times · the same as you 1 of 2 times · 2 left to you')
  expect(weekLine([recent({})], now)).toBe('It answered once')
})
