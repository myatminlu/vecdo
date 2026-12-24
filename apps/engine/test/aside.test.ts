import { type BotAnswer, Decision, DONT_SPEND, PERMISSION, trashOnly } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { allows, noOf, ownAnswer, recommendedIn } from '../src/aside.ts'
import { answeredFor, CHECKS_STOP, checksStillFail, DECIDE_YOURSELF } from '../src/instructions.ts'
import { brief, decisionLog, notTheirs } from '../src/reports.ts'

// What Vecdo answers itself while the user handed over everything and is not asked, and how others read it. The most
// important here: none of it is ever a yes, and nobody reads it as a word of the user.

const option = (label: string) => ({
  label,
  description: null,
  ...(/Recommended/.test(label) && { recommended: true }),
})
const asked = (part: Partial<Decision>): Decision =>
  Decision.parse({
    ...{ id: crypto.randomUUID(), chatId: crypto.randomUUID(), turnId: crypto.randomUUID() },
    ...{ accountId: crypto.randomUUID(), category: 'question', title: 'Which?', detail: null, options: [] },
    ...{ multiple: false, status: 'answered', answer: null, createdAt: 0, answeredAt: 0 },
    ...{ byVecdo: false, byDecider: false, deciding: false },
    ...part,
  })
const said = (part: Partial<BotAnswer>): BotAnswer => ({
  ...{ did: 'answered', answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null },
  ...{ at: 0, ...part },
})
const labels = (...names: string[]) => names.map(option)

test('the no of every kind of permission allows nothing, and every other option does', () => {
  const once = labels(PERMISSION.once, PERMISSION.no)
  const kinds = [
    asked({ category: 'push', options: labels(PERMISSION.once, PERMISSION.always, PERMISSION.no) }),
    asked({ category: 'spend', options: labels('$5', '$20', DONT_SPEND) }),
    asked({ category: 'signIn', options: labels('Sign in to Figma', 'Go on without Figma') }),
    asked({ category: 'data', options: once, trash: [{ path: '/a', bytes: 1 }] }),
    // Whoever reads one without options says no as well.
    asked({ category: 'signIn' }),
    asked({ category: 'deploy' }),
  ]
  expect(kinds.map(noOf)).toEqual([
    PERMISSION.no,
    DONT_SPEND,
    'Go on without Figma',
    ...[PERMISSION.no, PERMISSION.no, PERMISSION.no],
  ])
  for (const kind of kinds) {
    expect(allows(kind, noOf(kind))).toBe(false)
    for (const { label } of kind.options) if (label !== noOf(kind)) expect(allows(kind, label)).toBe(true)
  }
  const [, spend, , trash] = kinds as [Decision, Decision, Decision, Decision]
  expect(allows(spend, '3 dollars, not more')).toBe(true)
  expect(allows(trash, trashOnly(['/a']))).toBe(true)
  // Words of the user that are no option mean no, as the agent hears them.
  expect(allows(asked({ category: 'push', options: once }), 'Not before Monday')).toBe(false)
})

test('a question is answered with what its agent recommends only where that is one clear answer', () => {
  const recommends = (multiple: boolean, ...names: string[]) => recommendedIn({ options: labels(...names), multiple })
  expect(recommends(false, 'A', 'B (Recommended)')).toBe('B (Recommended)')
  expect(recommends(false, 'A', 'B')).toBeNull()
  expect(recommends(false, 'A (Recommended)', 'B (Recommended)')).toBeNull()
  expect(recommends(true, 'A (Recommended)', 'B (Recommended)', 'C')).toBe('A (Recommended), B (Recommended)')
  expect(recommends(true, 'A', 'B')).toBeNull()
  expect(ownAnswer(asked({ options: labels('A', 'B (Recommended)') }))).toBe('B (Recommended)')
  expect(ownAnswer(asked({ options: labels('A', 'B') }))).toBe(DECIDE_YOURSELF)
  // Trying again would ask the same again, without an end.
  const checks = asked({ title: checksStillFail(5, 'test'), options: labels('Try again (Recommended)', CHECKS_STOP) })
  expect(ownAnswer(checks)).toBe(CHECKS_STOP)
})

test('what answered a question is told as it was, and never as a word of the user', () => {
  const blue = { answer: 'Blue' }
  const byUser = asked(blue)
  const byBot = asked({ ...blue, byBot: true, bot: said({ ...blue, why: 'You like blue.' }) })
  const byVecdo = asked({ ...blue, byBot: true, bot: said({ ...blue, left: 'Vecdo Bot left it to you.' }) })
  const itself = asked({ ...byVecdo, answer: DECIDE_YOURSELF })
  const others = [byBot, byVecdo, itself, asked({ ...blue, byVecdo: true }), asked({ ...blue, byDecider: true })]
  const words = others.map((one) => answeredFor(one, one.answer ?? ''))
  expect(words).toEqual([
    expect.stringMatching(/^Vecdo Bot, which leads this task for the user, .+: Blue\nIt is no permission/),
    expect.stringMatching(/^Nobody answered, .+ the option you recommended: Blue\nIt is no permission/),
    DECIDE_YOURSELF,
    expect.stringMatching(/^Nobody answered in time, .+: Blue$/),
    expect.stringMatching(/^The Decider answered for the user, .+: Blue$/),
  ])
  for (const text of words) expect(text).not.toContain('The user answered')
  expect(answeredFor(byUser, 'Blue')).toBeNull()

  // The same in the notes that every later task reads, which leave out what nobody decided.
  expect([byUser, byBot, byVecdo, itself].map(notTheirs)).toEqual([
    '',
    ' (answered by Vecdo Bot, not by the user, who may still decide otherwise)',
    ' (answered by Vecdo, with what its agent recommended, not by the user, who may still decide otherwise)',
    '',
  ])
  const aside = { state: 'open', at: 0, times: 1 } as const
  const kept = asked({ category: 'push', answer: PERMISSION.no, byBot: true, bot: said({}), aside })
  expect(notTheirs(kept)).toBe(' (set aside for the user, who has not decided it)')
  const all = [byUser, byBot, byVecdo, itself, kept].map((one) => ({ ...one, task: 'Shop' }))
  for (const page of [decisionLog(all), brief([], all)]) {
    expect(page.match(/Which\?/g)).toHaveLength(3)
    expect(page).not.toContain(DECIDE_YOURSELF)
    expect(page.match(/not by the user/g)).toHaveLength(2)
  }
})
