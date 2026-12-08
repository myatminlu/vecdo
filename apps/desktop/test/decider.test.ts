import { type Account, DECIDER_DEFAULTS, type DeciderRun, type Decision } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  agentLabel,
  outcomeOf,
  runOfDecision,
  runOfMessage,
  secondLabel,
  suggestOn,
  sureOf,
  thinkerLabel,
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
  // Without answers of its own, the line still starts like a sentence.
  expect(weekLine([recent({ status: 'advised', agreed: true }), recent({ status: 'advised' })], now)).toBe(
    'The same as you 1 of 1 time · 2 left to you',
  )
})

test('while it learns and answers like the user nearly always, the Decision Box suggests to turn it on', () => {
  const learned = (agreed: boolean) => run({ mode: 'learn', status: 'advised', agreed })
  const runs = [...Array.from({ length: 19 }, () => learned(true)), learned(false)]
  expect(suggestOn(runs, 'learn')).toEqual({ agreed: 19, total: 20 })
  expect(suggestOn(runs, 'on')).toBeNull()
  expect(suggestOn(runs.slice(1), 'learn')).toBeNull() // not enough to tell
  expect(suggestOn([...runs, learned(false), learned(false)], 'learn')).toBeNull() // 19 of 22
})

test('who thinks and who gives the second opinion say the agent, or what happens without a choice', () => {
  const codex = {
    ...{ id: 'codex-1', family: 'codex', label: 'Work', kind: 'login' },
    info: { models: [{ id: 'gpt-6.2', name: 'GPT-6.2' }] },
  } as Account
  const accounts = [codex]
  expect(thinkerLabel(DECIDER_DEFAULTS, accounts)).toBe('The agent that asked')
  expect(secondLabel(DECIDER_DEFAULTS, accounts)).toBe('The one who thinks')
  expect(secondLabel({ ...DECIDER_DEFAULTS, otherAgents: true }, accounts)).toBe('Another family, with the most left')
  const chosen = { accountId: 'codex-1', model: 'gpt-6.2' }
  expect(thinkerLabel({ ...DECIDER_DEFAULTS, thinker: chosen }, accounts)).toBe('Codex Work, GPT-6.2')
  expect(secondLabel({ ...DECIDER_DEFAULTS, second: chosen, otherAgents: true }, accounts)).toBe('Codex Work, GPT-6.2')
  expect(agentLabel({ accountId: 'codex-1', model: 'gpt-7' }, accounts)).toBe('Codex Work, gpt-7')
  expect(agentLabel({ accountId: 'gone', model: 'gpt-6.2' }, accounts)).toBe('An account that was removed')
})
