import type { Account, LimitCheck, LimitWindow, UsageAmount } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  addedUp,
  amountOf,
  chargedOf,
  columnLabels,
  columnOptions,
  columnTitle,
  dollarsApart,
  dollarsText,
  edgesOf,
  estimateOf,
  groupDollars,
  hoursText,
  isNow,
  labelShows,
  lineOf,
  lineWindow,
  nowIndex,
  perDay,
  periodOf,
  periodTitle,
  shifted,
  sinceText,
  ticksFor,
  timeText,
  timeTicks,
} from '../src/renderer/settings/usage.ts'

// Settings › Usage: the days and months of the chart in the time of this computer, and the words and lines it shows.

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** Wednesday 9 December 2026, 8:10 pm, here. */
const NOW = new Date(2026, 11, 9, 20, 10).getTime()

const amount = (changes: Partial<UsageAmount> = {}): UsageAmount => ({
  ...{ seconds: {}, dollars: {}, turns: 0 },
  tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  ...changes,
})

test('the days of a month and the months of a year begin at midnight here', () => {
  const december = periodOf('days', NOW)
  const edges = edgesOf(december)
  expect(edges).toHaveLength(32)
  expect(edges[0]).toBe(new Date(2026, 11, 1).getTime())
  expect(edges.at(-1)).toBe(new Date(2027, 0, 1).getTime())
  expect(periodTitle(december)).toBe('December 2026')
  expect(columnTitle(december, 7)).toBe('Tuesday 8 December')
  expect(nowIndex(december, NOW)).toBe(8)
  // The first day, every seventh and today have their number under the bar.
  const shown = columnLabels(december).filter((_, index) => labelShows(december, index, NOW))
  expect(shown).toEqual(['1', '7', '9', '14', '21', '28'])
  const year = periodOf('months', NOW)
  expect(edgesOf(year)).toHaveLength(13)
  expect(columnLabels(year)).toEqual([
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ])
  expect(columnTitle(year, 10)).toBe('November 2026')
})

test('back and forth by a month or a year, never past now', () => {
  const december = periodOf('days', NOW)
  expect(isNow(december, NOW)).toBe(true)
  const november = shifted(december, -1)
  expect([november.year, november.month, isNow(november, NOW)]).toEqual([2026, 10, false])
  expect(shifted(shifted(december, 1), 0)).toMatchObject({ year: 2027, month: 0 })
  expect(shifted(periodOf('months', NOW), -1)).toMatchObject({ year: 2025 })
  expect(nowIndex(november, NOW)).toBe(-1)
})

test('time, dollars and what a row says', () => {
  expect([0, 30, 2520, 138_240].map(hoursText)).toEqual(['0 h', '1 min', '42 min', '38.4 h'])
  expect([0, 0.004, 1.5, 49.25, 70, 612.4, 1234].map(dollarsText)).toEqual([
    '$0',
    '$0',
    '$1.50',
    '$49.25',
    '$70',
    '$612',
    '$1,234',
  ])
  // A week began days ago, so its day says which one.
  expect(sinceText(new Date(2026, 11, 3, 13, 0).getTime(), NOW)).toBe('Thu, Dec 3, 1:00 pm')
  expect(sinceText(new Date(2026, 11, 9, 8, 0).getTime(), NOW)).toBe('8:00 am')
  const row = amount({ seconds: { claude: 36_000, key: 3600 }, dollars: { claude: 180, key: 12.4 }, turns: 27 })
  // What subscriptions would cost and what keys were charged are never added up.
  expect(timeText(row)).toBe('11.0 h · 27 turns')
  expect([estimateOf(row), chargedOf(row)]).toEqual([180, 12.4])
  expect(dollarsApart(row)).toBe('≈ $180 subscriptions · $12.40 API keys')
  expect(dollarsApart(amount({ dollars: { key: 3 } }))).toBe('$3 API keys')
  expect([groupDollars('codex', 2.5), groupDollars('key', 2.5)]).toEqual(['≈ $2.50', '$2.50'])
  expect(timeText(amount({ seconds: { antigravity: 600 }, turns: 1 }))).toBe('10 min · 1 turn')
  expect(amountOf(row, 'time', 'claude')).toBe(36_000)
  expect(amountOf(row, 'cost')).toBeCloseTo(192.4)
})

test('several days are added up, and those in which something was done can be picked, the newest first', () => {
  const tokens = { input: 1, cacheRead: 2, cacheWrite: 3, output: 4 }
  const first = amount({ seconds: { claude: 3600, codex: 60 }, dollars: { claude: 2 }, turns: 2, tokens })
  const third = amount({ seconds: { claude: 1800 }, dollars: { key: 1.5 }, turns: 1, tokens })
  expect(addedUp([first, third])).toEqual({
    seconds: { claude: 5400, codex: 60 },
    // An estimate and what a key was charged stay apart here too.
    dollars: { claude: 2, key: 1.5 },
    turns: 3,
    tokens: { input: 2, cacheRead: 4, cacheWrite: 6, output: 8 },
  })
  expect(addedUp([first])).toEqual(first)
  expect(addedUp([])).toEqual(amount())
  const december = periodOf('days', NOW)
  expect(columnOptions(december, [first, amount(), third])).toEqual([
    { id: '2', name: 'Thursday 3 December', detail: '30 min' },
    { id: '0', name: 'Tuesday 1 December', detail: '1.0 h' },
  ])
  // A day on which only a key was charged can be picked too.
  expect(columnOptions(periodOf('months', NOW), [amount({ dollars: { key: 3 } })])).toEqual([
    { id: '0', name: 'January 2026', detail: '0 h' },
  ])
})

test('the lines across a chart fall on round numbers above the highest bar', () => {
  expect(timeTicks(12.2 * 3600)).toEqual([0, 18_000, 36_000, 54_000])
  expect(timeTicks(40 * 60)).toEqual([0, 600, 1200, 1800, 2400])
  expect(ticksFor(10.65)).toEqual([0, 5, 10, 15])
  expect(ticksFor(0.42)).toEqual([0, 0.2, 0.4, 0.6])
  expect(ticksFor(0)).toEqual([0, 1])
})

const window = (changes: Partial<LimitWindow> = {}): LimitWindow => ({
  ...{ period: 'week', model: null, usedPercent: 66 },
  ...{ resetsAt: NOW + 17 * HOUR, minutes: 7 * 24 * 60 },
  ...changes,
})

const account = (limits: LimitWindow[]): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label: 'Main', home: null, kind: 'login', budget: null },
  ...{ spent: 0, keyHint: null, createdAt: 0, checkedAt: NOW, removedAt: null },
  info: { signedIn: true, email: null, plan: 'Ultra', models: [], limits },
})

test('the line of a login is of its week or month with the least left, the one for all models first', () => {
  const all = window()
  const fable = window({ model: 'Fable', usedPercent: 66 })
  const session = window({ period: 'session', usedPercent: 99, minutes: 300 })
  expect(lineWindow(account([fable, session, all]), NOW)).toBe(all)
  const claude = window({ model: 'Claude', usedPercent: 100 })
  expect(lineWindow(account([all, claude]), NOW)).toBe(claude)
  // One that has reset already has no line until it is checked again.
  expect(lineWindow(account([window({ resetsAt: NOW - HOUR })]), NOW)).toBeNull()
})

test('what was left: steps at the checks since it began, and on at its pace until it resets', () => {
  const week = window({ usedPercent: 66 })
  const start = (week.resetsAt ?? 0) - 7 * DAY
  const checks: LimitCheck[] = [
    { at: start - DAY, period: 'week', model: null, usedPercent: 90, resetsAt: start, minutes: 10_080 }, // last week
    { at: start + DAY, period: 'week', model: null, usedPercent: 10, resetsAt: week.resetsAt, minutes: 10_080 },
    { at: start + 2 * DAY, period: 'week', model: 'Fable', usedPercent: 5, resetsAt: week.resetsAt, minutes: 10_080 },
    { at: start + 3 * DAY, period: 'week', model: null, usedPercent: 40, resetsAt: week.resetsAt, minutes: 10_080 },
  ]
  const line = lineOf(week, checks, NOW)
  expect(line?.steps).toEqual([
    [start, 100],
    [start + DAY, 90],
    [start + 3 * DAY, 60],
    [NOW, 34],
  ])
  // 66% in a bit more than six days lasts the 17 hours that are left.
  expect(line?.runsOut).toBeNull()
  expect(line?.leftAtEnd).toBeGreaterThan(25)
  expect(perDay(week, NOW)).toBeCloseTo(66 / ((NOW - start) / DAY))
  // At 72% in less than four days, a week runs out before it resets.
  const fast = window({ usedPercent: 72, resetsAt: NOW + 86 * HOUR })
  expect(lineOf(fast, [], NOW)?.runsOut).not.toBeNull()
  expect(perDay(window({ resetsAt: NOW + 7 * DAY - 10 * 60_000 }), NOW)).toBeNull() // it began 10 minutes ago
})
