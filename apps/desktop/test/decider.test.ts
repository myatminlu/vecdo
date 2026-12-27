import { type Account, DECIDER_DEFAULTS, type DeciderMerge, type DeciderRun, type Decision } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  adviceForDecision,
  adviceOfRun,
  agentLabel,
  ciStoodIn,
  mergeHeadline,
  mergeOutcome,
  mergeReason,
  mergeSure,
  outcomeOf,
  runOfDecision,
  runOfMessage,
  secondLabel,
  stepText,
  suggestOn,
  sureOf,
  thinkerLabel,
  titleOf,
  weekLine,
  whoOf,
} from '../src/renderer/decider/plan.ts'
import { deciderOptions } from '../src/renderer/task/decisions.ts'
import type { Block } from '../src/renderer/task/transcript.ts'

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
  ...{ leftToUser: null, trace: null, items: null, council: null, merge: null, rating: null, wanted: null, why: null },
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
  const later = {
    ask: 'Clean up',
    topic: 'other',
    answer: 'not now',
    confidence: 90,
    reason: '',
    evidence: [],
  } as const
  const answered = { ...later, evidence: [], leftToUser: null, user: null, agreed: null, now: false }
  expect(outcomeOf(run({ kind: 'next', status: 'advised', items: [answered] }))).toBe('Nothing to do now')
  expect(outcomeOf(run({ kind: 'next', status: 'advised', items: [{ ...answered, leftToUser: 'yours.' }] }))).toBe(
    'Left to you',
  )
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

const merge = (fields: Partial<DeciderMerge> = {}): DeciderMerge => ({
  ...{ number: 12, title: 'Login API', url: 'https://github.com/me/shop/pull/12', head: 'login-api', base: 'main' },
  ...{ sha: 'a1b2c3d4e5f6', state: 'checking', why: null, method: null, at: null },
  steps: [
    { kind: 'checks', state: 'ok', text: 'test passes' },
    { kind: 'review', state: 'running', text: 'Claude Work reviews all that it brings into main' },
    { kind: 'github', state: 'waiting', text: '' },
    { kind: 'conflicts', state: 'waiting', text: '' },
    { kind: 'merge', state: 'waiting', text: '' },
  ],
  ...fields,
})

test('a merge that the Decider decided says how it goes, and why it was merged or left to the user', () => {
  expect(mergeHeadline(merge())).toBe('The Decider merges this when everything is green')
  expect(mergeHeadline(merge({ state: 'merged' }))).toBe('Merged by the Decider')
  expect(mergeHeadline(merge({ state: 'fixing' }))).toBe('Not merged yet: the agent fixes something first')
  expect(mergeHeadline(merge({ state: 'left' }))).toBe('The Decider would merge this, but leaves it to you')
  expect(mergeOutcome(merge())).toBeNull()
  expect(mergeOutcome(merge({ state: 'merged' }))).toBeNull()
  expect(mergeOutcome(merge({ state: 'fixing', why: 'The review found problems.' }))).toBe(
    'Not yet: The review found problems.',
  )
  expect(mergeOutcome(merge({ state: 'left', why: 'It conflicts with main.' }))).toBe(
    'It leaves this to you: It conflicts with main.',
  )
  expect(stepText({ kind: 'github', state: 'waiting', text: '' })).toBe('waits')
  expect(stepText({ kind: 'merge', state: 'waiting', text: '' })).toBe('when everything is green')
  expect(stepText({ kind: 'review', state: 'ok', text: 'found nothing' })).toBe('found nothing')
  // When GitHub could not run its CI and the CI here stood in, the card says so.
  expect(ciStoodIn(merge())).toBeNull()
  expect(
    ciStoodIn(
      merge({
        steps: [
          { kind: 'github', state: 'not-run', text: 'could not run: the spending limit' },
          { kind: 'local', state: 'ok', text: 'pnpm check passes on a1b2c3d' },
        ],
      }),
    ),
  ).toBe("GitHub's CI could not run; the CI here passed on a1b2c3d.")
  // The reason and how sure it was come from what it said of the merge.
  const next = run({
    kind: 'next',
    reason: null,
    confidence: null,
    items: [
      {
        ...{ ask: 'Merge PR #12 into main', topic: 'merge', answer: 'yes', confidence: 92 },
        ...{ reason: 'You merge finished work.', evidence: [], leftToUser: null, user: null, agreed: null },
      },
    ],
    merge: merge({ state: 'merged' }),
  })
  expect(mergeReason(next)).toBe('You merge finished work.')
  expect(mergeSure(next)).toBe('Sure')
  expect(mergeReason(run())).toBe('It is the default.')
  expect(outcomeOf(next)).toBe('Merged #12')
  expect(outcomeOf(run({ merge: merge() }))).toBe('Checks #12 before merging…')
  expect(outcomeOf(run({ merge: merge({ state: 'fixing' }) }))).toBe('#12 gets fixed first')
  expect(outcomeOf(run({ status: 'advised', merge: merge({ state: 'left' }) }))).toBe('Left to you')
})

test('a merge that nobody was asked about never names the Decider, and says how it is taken back', () => {
  const own = (fields: Partial<DeciderMerge>) => merge({ unasked: true, ...fields })
  expect(mergeHeadline(own({}))).toBe('Vecdo merges this when everything is green')
  expect(mergeHeadline(own({ state: 'fixing' }))).toBe('Not merged yet: the agent fixes something first')
  const left = own({ state: 'left', why: 'It conflicts with main.' })
  expect([mergeHeadline(left), mergeOutcome(left)]).toEqual(['Not merged by Vecdo', 'It conflicts with main.'])
  expect(mergeHeadline(own({ state: 'merged' }))).toBe('Merged by Vecdo, while you were not asked')
  const back = 'To take it back, press Revert on the pull request on GitHub.'
  expect(mergeOutcome(own({ state: 'merged' }))).toBe(back)
  expect(mergeOutcome(own({ state: 'merged', commit: 'c0ffee1234567890' }))).toBe(
    `It is commit c0ffee1234 of main. ${back}`,
  )
})

test('adviceOfRun, adviceForDecision, and deciderOptions extract waiting Question Box advice cleanly', () => {
  expect(adviceOfRun(null)).toBeNull()
  expect(adviceOfRun(run({ mode: 'learn', status: 'advised' }))).toBeNull()
  expect(adviceOfRun(run({ mode: 'on', status: 'decided' }))).toBeNull()
  expect(adviceOfRun(run({ mode: 'on', status: 'thinking' }))).toEqual({
    status: 'thinking',
    answer: null,
    confidence: null,
    reason: null,
    leftToUser: null,
  })

  const advised = run({
    mode: 'on',
    status: 'advised',
    answer: 'Vitest',
    confidence: 88,
    reason: 'Matches existing repo.',
    leftToUser: 'you asked to pick it.',
  })
  expect(adviceOfRun(advised)).toEqual({
    status: 'advised',
    answer: 'Vitest',
    confidence: 88,
    reason: 'Matches existing repo.',
    leftToUser: 'you asked to pick it.',
    council: false,
  })

  // Falls back to transcript LeftToYou block when newer runs pushed the decision run out of data.deciderRuns
  const fallbackBlocks: Block[] = [
    {
      type: 'left',
      key: 'l1',
      id: 'c1',
      turnId: 't1',
      left: {
        items: [
          {
            what: 'Which runner?',
            why: 'yours to pick',
            leaning: 'Vitest',
            reason: 'Faster here.',
            sure: 82,
            options: [
              { label: 'Vitest (Recommended)', means: '', leaning: true },
              { label: 'Jest', means: '' },
            ],
            point: null,
          },
        ],
        next: 'Waiting',
        decisionId: 'old-decision',
      },
      text: '',
      open: true,
      answered: null,
      source: 'decider',
    },
  ]
  const resolved = adviceForDecision([advised], fallbackBlocks, 'old-decision')
  expect(resolved).toEqual({
    status: 'advised',
    answer: 'Vitest',
    confidence: 82,
    reason: 'Faster here.',
    leftToUser: 'yours to pick',
    leaningOptions: ['Vitest (Recommended)'],
  })

  // Option matching handles (Recommended) suffix and multiple selections
  expect(
    deciderOptions(
      {
        options: [
          { label: 'Vitest', description: null },
          { label: 'Jest', description: null },
        ],
        multiple: false,
      },
      resolved,
    ),
  ).toEqual(new Set(['Vitest']))
  expect(
    deciderOptions(
      {
        options: [
          { label: 'Lint (Recommended)', description: null },
          { label: 'Types', description: null },
          { label: 'Tests', description: null },
        ],
        multiple: true,
      },
      { status: 'advised', answer: 'Lint, Tests', confidence: 75, reason: null, leftToUser: null },
    ),
  ).toEqual(new Set(['Lint (Recommended)', 'Tests']))
})
