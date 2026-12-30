import type { Account, LimitWindow, Usage } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { leftLabel } from '../src/renderer/composer/choice.ts'
import {
  budgetRow,
  clock,
  contextRow,
  endsWith,
  keyLeft,
  limitRow,
  meter,
  nextMonth,
  otherLogins,
  periodName,
  planOf,
  spentWithKeys,
  thenOf,
  tokens,
} from '../src/renderer/composer/limits.ts'

const MINUTE = 60_000
const now = new Date(2026, 11, 6, 15, 0).getTime()

const window = (extra: Partial<LimitWindow>): LimitWindow => ({
  ...{ period: 'session', model: null, usedPercent: 0, resetsAt: now + 60 * MINUTE, minutes: 300 },
  ...extra,
})

test('a meter has 50 ticks: what is left from the left, then what will be missing, then what is used', () => {
  const ticks = meter(12, 6, true)
  expect(ticks).toHaveLength(50)
  expect(ticks.filter((tick) => tick === 'low')).toHaveLength(6)
  expect(ticks.filter((tick) => tick === 'missing')).toHaveLength(3)
  expect(ticks.slice(0, 7)).toEqual(['low', 'low', 'low', 'low', 'low', 'low', 'missing'])
  expect(meter(100).every((tick) => tick === 'left')).toBe(true)
  expect(meter(0).every((tick) => tick === 'gone')).toBe(true)
  expect(meter(50, 90).filter((tick) => tick === 'missing')).toHaveLength(25)
})

test('a limit that runs out before it resets is low, and says when it runs out and when it resets', () => {
  // 88% used in the first 250 of 300 minutes: at that speed the rest lasts 34 minutes, the reset is in 50.
  const low = limitRow(window({ usedPercent: 88, resetsAt: now + 50 * MINUTE }), now)
  expect(low).toMatchObject({ name: '5 hours', left: '12%', low: true, when: 'Resets 3:50 pm' })
  expect(low.happens).toBe('Runs out 3:34 pm')
  expect(low.ticks.filter((tick) => tick === 'low')).toHaveLength(6)
  expect(low.ticks.filter((tick) => tick === 'missing')).toHaveLength(3)

  const week = limitRow(
    window({ period: 'week', usedPercent: 46, resetsAt: now + 3 * 24 * 60 * MINUTE, minutes: 10_080 }),
    now,
  )
  expect(week).toMatchObject({ name: 'Week', left: '54%', low: false, happens: 'Lasts until it resets' })
  expect(week.when).toBe('Resets Wed 3:00 pm')

  const gone = limitRow(window({ usedPercent: 100 }), now)
  expect(gone).toMatchObject({ left: '0%', low: true, happens: 'Used up' })
  expect(gone.ticks.every((tick) => tick === 'gone')).toBe(true)

  // The CLI did not say how long the period is: nothing is guessed.
  expect(limitRow(window({ usedPercent: 50, minutes: null }), now)).toMatchObject({ happens: '', low: false })
  expect(periodName(window({ period: 'week', model: 'Fable', minutes: null }))).toBe('Week · Fable')
  expect(clock(now + 20 * 24 * 60 * MINUTE, now)).toBe('Dec 26')
})

test('a limit that could not be asked for a while says what it was, not that it is so now', () => {
  const week = window({ period: 'week', usedPercent: 46, resetsAt: now + 3 * 24 * 60 * MINUTE, minutes: 10_080 })
  expect(limitRow(week, now, now - 20 * MINUTE)).toMatchObject({ left: '54%' })
  expect(limitRow(week, now, now - 3 * 60 * MINUTE)).toMatchObject({
    ...{ left: 'Not sure', word: '', low: false, happens: '54% 3h ago', when: '' },
  })
})

test('the context of a conversation', () => {
  expect(contextRow({ usedTokens: 180_000, windowTokens: 1_000_000, at: now })).toMatchObject({
    name: 'Context',
    left: '82%',
    happens: '180k of 1M used',
    when: 'Summarized when full',
  })
  // Before the CLI has said the size: what is used, without a meter.
  expect(contextRow({ usedTokens: 312_371, windowTokens: null, at: now })).toMatchObject({
    ...{ left: '312k', word: 'used', ticks: [] },
    happens: '312k used',
  })
  expect(contextRow(null)).toBeNull()
  expect(tokens(950)).toBe('950')
  expect(tokens(1_500_000)).toBe('1.5M')
})

const keyOf = (budget: number | null, spent: number) => ({ kind: 'key', budget, spent, info: null }) as Account

test('the budget of a key: what is left, what is spent, and when it begins again', () => {
  const key = keyOf(50, 19)
  expect(budgetRow(key, now)).toMatchObject({
    name: 'This month',
    left: '$31',
    low: false,
    happens: '$19 spent so far',
    when: 'Resets 1 January',
  })
  expect(budgetRow(key, now).ticks.filter((tick) => tick === 'left')).toHaveLength(31)
  expect(planOf(key)).toBe('Up to $50 a month')
  // Always with the whole of it, so that nobody has to know the budget to read what is left.
  expect(leftLabel(key, null)).toEqual({ text: '$31 of $50 left', low: false })
  // What is left is rounded down, so that it never looks like more than there is.
  expect(budgetRow(keyOf(20, 7.556), now)).toMatchObject({ left: '$12.44', happens: '$7.56 spent so far' })
  expect(leftLabel(keyOf(2000, 7.556), null).text).toBe('$1,992.44 of $2,000 left')
})

test('a key is amber from the moment at which Vecdo tells the user of its budget, when 80% of it is spent', () => {
  expect(budgetRow(keyOf(20, 15.99), now).low).toBe(false)
  expect(budgetRow(keyOf(20, 16), now)).toMatchObject({ left: '$4', low: true })
  expect(leftLabel(keyOf(20, 15.99), null)).toEqual({ text: '$4.01 of $20 left', low: false })
  expect(leftLabel(keyOf(20, 18), null)).toEqual({ text: '$2 of $20 left', low: true })
  expect(leftLabel(keyOf(5, 4.4), null)).toEqual({ text: '$0.60 of $5 left', low: true })
})

test('a budget that is used up says so, also where an agent stopped before the last of it', () => {
  expect(budgetRow(keyOf(20, 20.004), now)).toMatchObject({ left: '$0', low: true, happens: 'Used up at $20' })
  // One more step could have cost more than the rest, so the engine said that it is used up (`budgetTold`).
  const stopped = { ...keyOf(20, 19.1), budgetTold: { part: 100, at: now, month: now, budget: 20 } } as Account
  expect(budgetRow(stopped, now)).toMatchObject({ left: '$0.90', low: true, happens: 'Used up at $19.10' })
  expect(leftLabel(stopped, null)).toEqual({ text: '$0.90 of $20 left', low: true })
  // Once the user has raised it, the engine has told nothing of the new one yet.
  const raised = { ...stopped, budget: 60, budgetTold: null }
  expect(budgetRow(raised, now)).toMatchObject({ left: '$40.90', low: false, happens: '$19.10 spent so far' })
})

test('a key without a budget has no meter, and says that it asks', () => {
  const none = keyOf(null, 3.2)
  expect(budgetRow(none, now)).toEqual({
    ...{ name: 'This month', left: 'No budget', word: '', low: false, ticks: [] },
    ...{ happens: '$3.20 spent so far', when: 'Asks before it spends' },
  })
  expect(planOf(none)).toBe('No monthly budget')
  expect(leftLabel(none, null)).toEqual({ text: 'Asks first', low: false })
  expect(keyLeft(none)).toBe('No budget')
})

test('what happens at the end of an account that no other one follows', () => {
  expect(endsWith({ kind: 'login', budget: null, spent: 0, budgetTold: null })).toBe('Then Vecdo asks you')
  expect(endsWith(keyOf(20, 0))).toBe('Then its tasks stop at a safe point')
  expect(endsWith(keyOf(20, 20))).toBe('Its tasks stopped at a safe point')
  expect(endsWith(keyOf(null, 0))).toBe('It asks before a task spends, and after each $5')
  // The month of a key begins again on its first day, also from the last one of a long month and at the end of a year.
  expect(nextMonth(new Date(2026, 0, 31, 23, 59).getTime())).toBe('1 February')
  expect(nextMonth(new Date(2026, 11, 31, 23, 59).getTime())).toBe('1 January')
})

test('what a task has spent with keys in this month is asked of the engine, and never guessed', async () => {
  const asked: unknown[] = []
  const amount = (key: number) => ({ dollars: { login: 7, key } })
  const tasks = [
    { workspaceId: 'task-1', amount: amount(3.2) },
    { workspaceId: 'task-2', amount: amount(9) },
  ]
  const usage = { projects: [{ tasks: [tasks[1]] }, { tasks: [tasks[0]] }] } as unknown as Usage
  const client = (answer: () => Usage) =>
    ({
      request: async (...params: unknown[]) => {
        asked.push(params)
        return answer()
      },
    }) as unknown as Parameters<typeof spentWithKeys>[0]
  expect(
    await spentWithKeys(
      client(() => usage),
      'task-1',
      now,
    ),
  ).toBe(3.2)
  expect(asked).toEqual([['usage.get', { edges: [new Date(2026, 11, 1).getTime(), now + 1] }]])
  // A task that has spent nothing yet is not in it.
  expect(
    await spentWithKeys(
      client(() => usage),
      'task-3',
      now,
    ),
  ).toBe(0)
  const older = client(() => {
    throw new Error('Unknown method')
  })
  expect(await spentWithKeys(older, 'task-1', now)).toBeNull()
})

const login = (label: string, left: number, extra: Partial<Account> = {}): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label, home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
  info: {
    ...{ signedIn: true, email: null, plan: 'Max' },
    models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: [], defaultEffort: null }],
    limits: [{ period: 'week', model: null, usedPercent: 100 - left, resetsAt: null, minutes: null }],
  },
  ...extra,
})

test('at a limit the task goes on with the login of the same agent with the most left, only when that is turned on', () => {
  const [work, personal, client, empty] = [
    login('Work', 0),
    login('Personal', 79),
    login('Client', 100),
    login('Empty', 0),
  ]
  const key = login('Main', 100, { kind: 'key', budget: 50 })
  const accounts = [work, personal, client, empty, key]
  expect(thenOf(accounts, work, 'opus', { autoSwitch: true })).toBe(client)
  expect(thenOf(accounts, work, 'opus', { autoSwitch: false })).toBeNull()
  // At the end of the budget of a key too, because a login costs nothing. Never the other way round.
  expect(thenOf(accounts, key, 'opus', { autoSwitch: true })).toBe(client)
  expect(thenOf(accounts, key, 'opus', { autoSwitch: false })).toBeNull()
  expect(thenOf([work, empty, key], work, 'opus', { autoSwitch: true })).toBeNull()
  // "Send it with another account": never a key, never one that has nothing left either.
  expect(otherLogins(accounts, work, 'opus').map(({ label }) => label)).toEqual(['Client', 'Personal'])
  expect(planOf(work)).toBe('Max plan')
})
