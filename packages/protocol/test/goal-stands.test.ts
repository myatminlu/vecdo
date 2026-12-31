import { expect, test } from 'vitest'
import {
  GoalNow,
  type GoalStands,
  goalCounts,
  goalProgress,
  goalStandsLine,
  goalWords,
  onDay,
  opensWords,
  STANDS_NAMES,
  StandsIs,
  type StandsOpens,
  type StepIs,
  standsCounts,
  standsInOrder,
  stepStandsLine,
} from '../src/index.ts'

// The words with which every client says how a goal of Vecdo Bot stands. What they are about is in goal-stands.test.ts of
// the engine.

/** Thursday, half past nine in the morning. */
const NOW = new Date(2026, 11, 31, 9, 30).getTime()
const TASK = { kind: 'task', workspaceId: '6f1c1d7e-6f5b-4d6c-9d53-0f8f2a4a7f10' } as const
const PULL = { kind: 'pull', number: 12, url: 'https://github.com/me/shop/pull/12' } as const

const stands = (is: StandsIs, what: string, more: Partial<GoalStands> = {}): GoalStands => ({
  ...{ is, what, detail: null, at: NOW, until: null, opens: null },
  ...{ step: 'The header', works: null, also: null, next: null },
  ...more,
})
const line = (...of: Parameters<typeof stands>) => goalStandsLine(stands(...of), NOW)
const at = (day: number, hour = 0, minute = 0) => new Date(2027, 0, day, hour, minute).getTime()

test('the line says who has to do something first, then what it is about', () => {
  const says: [string, Parameters<typeof stands>][] = [
    ['Needs you: merge #12', ['needs', 'Merge #12', { opens: PULL }]],
    ['Needs you: answer “Which runner?”', ['needs', 'Answer', { detail: 'Which runner?', opens: TASK }]],
    [
      'Needs you: “The header” · paused by Vecdo, until you let it go on',
      ['needs', 'Paused by Vecdo, until you let it go on', { opens: TASK }],
    ],
    ['Needs you: “The header” · as Vecdo Bot wrote', ['needs', 'Waits for you', { by: 'bot', opens: TASK }]],
    [
      'Needs you: give Vecdo Bot an account to work on',
      ['needs', 'Give Vecdo Bot an account to work on', { step: null, opens: { kind: 'settings' } }],
    ],
    ['Needs a look: “The header” · failed: “It broke”', ['look', 'Failed', { detail: 'It broke' }]],
    ['Needs a look: nothing goes on here', ['look', 'Nothing goes on here', { step: null }]],
    ['Works on “The header”', ['works', 'Works on it', { works: { step: 'The header', of: 1 } }]],
    ['Works on “The page” and 2 more', ['works', 'Works on it', { works: { step: 'The page', of: 3 } }]],
    // That nothing moves is never left out, nor said as if it went on.
    [
      'Works on “The page” · nothing moved in it for a while',
      ['works', 'Nothing moved in it for a while', { works: { step: 'The page', of: 1, still: true } }],
    ],
    ['Next: “The header”', ['next', 'Not started']],
    ['Next: “The header” · #12 was merged', ['next', '#12 was merged']],
    ['“The header” waits for #12', ['waits', 'Waits for #12']],
    ['“The header” waits for #12 · as Vecdo Bot wrote', ['waits', 'Waits for #12', { by: 'bot' }]],
    ['“The header” waits · Vecdo asks GitHub about it', ['waits', 'Vecdo asks GitHub about it']],
    ['“The header” waits · checks run on #12', ['waits', 'Checks run on #12']],
    [
      'You paused everything, until you resume it',
      ['paused', 'You paused everything, until you resume it', { step: null }],
    ],
    ['Paused: “The header” · by you, until you resume it', ['paused', 'Paused by you, until you resume it']],
    [
      'Paused: “The header” · you stopped it, until you go on with it',
      ['paused', 'You stopped it, until you go on with it'],
    ],
    ['Put off by you · as Vecdo Bot wrote', ['off', 'Put off by you', { by: 'bot' }]],
  ]
  for (const [words, of] of says) expect(line(...of)).toEqual({ line: words, rest: null })
})

test('a time is the one of the user, a day has none, and one that is over says so', () => {
  const later = (until: number | null, more: Partial<GoalStands> = {}) =>
    line('later', 'As planned', { until, ...more }).line
  const goesOn = (when: string) => `“The header” goes on by itself ${when} · as planned`
  expect(later(NOW + 5 * 60_000)).toBe(goesOn('at 9:35 am'))
  expect(later(at(1, 15, 40))).toBe(goesOn('tomorrow at 3:40 pm'))
  expect(later(at(4, 8))).toBe(goesOn('on Monday at 8:00 am'))
  expect(later(at(20, 8))).toBe(goesOn('on Jan 20 at 8:00 am'))
  expect([later(NOW - 1), later(null)]).toEqual([goesOn('in a moment'), goesOn('in a moment')])
  const day = (until: number) => later(until, { day: true, by: 'bot', what: 'Waits until then' })
  const waits = (when: string) => `“The header” waits until ${when} · as Vecdo Bot wrote`
  expect(day(new Date(2026, 11, 31).getTime())).toBe(waits('today'))
  expect([day(at(1)), day(at(4)), day(at(20))]).toEqual([waits('tomorrow'), waits('Monday'), waits('Jan 20')])
  expect([onDay(NOW, NOW), onDay(at(1), NOW), onDay(at(20), NOW)]).toEqual(['today', 'tomorrow', 'on Jan 20'])
  expect(stepStandsLine(stands('later', 'As planned', { until: at(1, 15, 40) }), NOW)).toBe(
    'Goes on by itself tomorrow at 3:40 pm · as planned',
  )
})

test('what goes on meanwhile, what else needs somebody and what comes next stand behind it', () => {
  const works = { step: 'The page', of: 1 }
  const rest = (...of: Parameters<typeof stands>) => line(...of).rest
  expect(rest('needs', 'Merge #12', { works, next: 'The footer' })).toBe('Meanwhile “The page” goes on')
  expect(rest('needs', 'Merge #12', { works: { ...works, of: 2 } })).toBe('Meanwhile “The page” and 1 more go on')
  expect([1, 2].map((of) => rest('needs', 'Merge #12', { works: { ...works, of, still: true } }))).toEqual([
    'Meanwhile “The page” works, but nothing moved in it for a while',
    'Meanwhile “The page” and 1 more work, but nothing moved in them for a while',
  ])
  expect(rest('needs', 'Merge #12', { next: 'The footer' })).toBe('Then “The footer”')
  expect(rest('works', 'Works on it', { works, next: 'The footer' })).toBe('Then “The footer”')
  expect(rest('next', 'Not started', { next: 'The footer' })).toBe(null)
  // A failure is never left out beside something else.
  expect(rest('needs', 'Merge #12', { also: { step: 'The tests', of: 1 }, works })).toBe(
    '“The tests” needs a look too · meanwhile “The page” goes on',
  )
  expect(rest('look', 'Failed', { also: { step: 'The tests', of: 2 } })).toBe('“The tests” and 1 more need you too')
  // Of a step in which something works all the same, only a part of it failed.
  expect(rest('works', 'Works on it', { also: { step: 'The tests', of: 1 }, works, next: 'The footer' })).toBe(
    'Something in “The tests” needs a look · then “The footer”',
  )
})

test('what needs the user comes first, then what works, and what was put off comes last', () => {
  const goals = (['off', 'later', 'works', 'needs', 'waits', 'look', 'next', 'paused'] as const).map((is) => ({ is }))
  const order = ['needs', 'look', 'works', 'next', 'later', 'waits', 'paused', 'off']
  expect(standsInOrder(goals, ({ is }) => is).map(({ is }) => is)).toEqual(order)
  // Two that stand the same stay as they are.
  const two = [...goals, { is: 'needs' as const, title: 'The last' }]
  expect(standsInOrder(two, ({ is }) => is).slice(0, 2)).toEqual([{ is: 'needs' }, { is: 'needs', title: 'The last' }])
  expect(standsCounts(two).slice(0, 2)).toEqual([
    { is: 'needs', of: 2 },
    { is: 'look', of: 1 },
  ])
  const far = (...steps: StepIs[]) => {
    const counts = goalCounts(steps.map((is) => ({ now: { is } })))
    return [goalProgress(counts), goalWords(counts)]
  }
  // What nobody tested needs nothing more either, and is never told as if it had been tested.
  expect(far('done', 'untested', 'works', 'open')).toEqual(['2 of 4', '2 of 4 steps done, 1 of them not tested'])
  expect([far('open'), far('done', 'done'), far()]).toEqual([
    ['0 of 1', '0 of 1 step done'],
    ['2 of 2', '2 of 2 steps done'],
    ['0 of 0', 'No steps yet'],
  ])
  expect(Object.keys(STANDS_NAMES)).toEqual(StandsIs.options)
  for (const name of Object.values(STANDS_NAMES)) expect(name).not.toMatch(/stuck/i)
})

test('a client takes what it knows of a newer engine, and shows no button that it cannot open', () => {
  const known = { id: TASK.workspaceId, since: NOW, why: null, stuck: null, reported: false }
  const read = (of: object) =>
    GoalNow.parse({ ...known, stands: { ...stands('waits', 'Waits for #12'), ...of } }).stands
  expect(read({ opens: PULL })?.opens).toEqual(PULL)
  for (const opens of [
    { kind: 'command', line: 'rm -rf /' },
    { kind: 'task', workspaceId: '../x' },
    'https://evil.example',
  ])
    expect(read({ opens })).toMatchObject({ is: 'waits', opens: null })
  // A state that it does not know leaves the goal as an older engine says it, and breaks nothing else.
  expect(read({ is: 'dances' })).toBe(undefined)
  expect(GoalNow.parse(known).stands).toBe(undefined)
  const opens: StandsOpens[] = [TASK, PULL, { kind: 'accounts' }, { kind: 'settings' }, { kind: 'chat' }]
  expect(opens.map(opensWords)).toEqual([
    ...['Open its task', 'Open #12', 'Open accounts', 'Settings › Vecdo Bot', 'Write to Vecdo Bot'],
  ])
})
