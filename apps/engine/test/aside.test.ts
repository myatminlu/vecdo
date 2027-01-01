import { type BotAnswer, Decision, DONT_SPEND, PERMISSION, trashOnly } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { allows, isUndecided, noOf, ownAnswer, recommendedIn, stepOf, WaysTold } from '../src/aside.ts'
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
  const no = { category: 'push', answer: PERMISSION.no, byBot: true } as const
  const kept = asked({ ...no, bot: said({}), aside })
  const way = asked({ ...no, bot: said({ way: 'own' }) })
  expect([kept, way].map(notTheirs)).toEqual([
    ' (set aside for the user, who has not decided it)',
    ' (told to do it in another way first: the user has not decided it)',
  ])
  // What nobody answered holds for the task that asked alone, and is no decision for the others.
  const all = [byUser, byBot, byVecdo, itself, kept, way].map((one) => ({ ...one, task: 'Shop' }))
  for (const [page, told] of [
    [brief([], all), 3],
    [decisionLog(all), 2],
  ] as const) {
    expect(page.match(/Which\?/g)).toHaveLength(told)
    expect(page).not.toContain(DECIDE_YOURSELF)
    expect(page.match(/not by the user/g)).toHaveLength(told - 1)
  }
})

test('how to do it so that nobody is asked is told for each step once, and to the next run of its agent anew', () => {
  let now = Date.parse('2027-01-01T08:00:00Z')
  const ways = new WaysTold(() => now)
  const [main, release, tag] = ['main', 'release', 'v2'].map((name) =>
    stepOf({ category: 'push', title: 'Push to the server?', detail: `git push origin ${name}` }),
  ) as [string, string, string]
  expect(ways.isNew('one', 'own', main)).toBe(true)
  expect(ways.isNew('one', 'own', main)).toBe(false)
  // Another step is no second try of the first, and neither is the same one that has to be written otherwise once more.
  expect(ways.isNew('one', 'own', release)).toBe(true)
  expect(ways.isNew('one', 'alone', release)).toBe(true)
  // A few of them within ten minutes, so that nobody writes the same in more and more ways.
  expect(ways.isNew('one', 'own', tag)).toBe(false)
  expect(ways.isNew('other', 'own', tag)).toBe(true)
  now += 10 * 60_000
  expect(ways.isNew('one', 'own', tag)).toBe(true)
  expect(ways.isNew('one', 'own', main)).toBe(false)
  // The next run may not know what this one read.
  ways.forget('one')
  expect(ways.has('one', 'own')).toBe(false)
  expect(ways.isNew('one', 'own', main)).toBe(true)
  expect(ways.isNew('other', 'own', tag)).toBe(false)
  expect(ways.isNew('one', null, release)).toBe(false)
})

test('only what Vecdo Bot could have allowed, and said nothing about, was decided by nobody', () => {
  const of = (name: 'A' | 'B' | 'C' | 'N') => ({ class: name, why: '' })
  expect((['A', 'B', 'C', 'N'] as const).map((name) => isUndecided({ bot: null, authority: of(name) }))).toEqual([
    ...[true, true, false, false],
  ])
  // It has no login, which Vecdo says and not the bot.
  expect(isUndecided({ bot: said({ left: 'Vecdo Bot has no account to work on now.' }), authority: of('A') })).toBe(
    true,
  )
  // It said no, or yes before a check or a backup did not let that through.
  expect(isUndecided({ bot: said({ why: 'Not now.' }), authority: of('A') })).toBe(false)
  expect(isUndecided({ bot: null, authority: null })).toBe(false)
})
