import {
  type Account,
  type LimitCheck,
  type LimitWindow,
  runsOutAt,
  type Tokens,
  type UsageAmount,
  type UsageGroup,
} from '@vecdo/protocol'
import { tokens as shortTokens } from '../composer/limits.ts'
import type { FilterOption } from '../parts/filtering.ts'

// What Settings › Usage shows, without React, so that tests can check it.

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** Bottom to top in a bar, in the order of the Accounts page, the keys last. */
export const GROUPS: UsageGroup[] = ['claude', 'codex', 'antigravity', 'echo', 'key']

export const GROUP_NAMES: Record<UsageGroup, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  echo: 'Echo',
  key: 'API keys',
}

/** The colour of an agent, and of the API keys, like their letter tiles. */
export const groupColour = (group: UsageGroup) =>
  group === 'key' ? 'var(--agent-api)' : group === 'echo' ? 'var(--text-quiet)' : `var(--agent-${group})`

/** What the chart and the bars count: the time agents worked, or what it would cost and keys were charged. */
export type Metric = 'time' | 'cost'

/** The days of a month, or the months of a year, in the time of this computer. */
export interface Period {
  view: 'days' | 'months'
  year: number
  /** 0 for January. Only for days. */
  month: number
}

export function periodOf(view: Period['view'], now = Date.now()): Period {
  const today = new Date(now)
  return { view, year: today.getFullYear(), month: today.getMonth() }
}

/** The period before or after, a month or a year. */
export function shifted(period: Period, by: number): Period {
  if (period.view === 'months') return { ...period, year: period.year + by }
  const date = new Date(period.year, period.month + by, 1)
  return { ...period, year: date.getFullYear(), month: date.getMonth() }
}

/** Whether the period is the one of now, after which nothing has happened yet. */
export function isNow(period: Period, now = Date.now()): boolean {
  const today = new Date(now)
  return period.year === today.getFullYear() && (period.view === 'months' || period.month === today.getMonth())
}

/** Where its columns begin, and where the last one ends, at local midnights. */
export function edgesOf(period: Period): number[] {
  if (period.view === 'months')
    return Array.from({ length: 13 }, (_, month) => new Date(period.year, month, 1).getTime())
  const days = new Date(period.year, period.month + 1, 0).getDate()
  return Array.from({ length: days + 1 }, (_, day) => new Date(period.year, period.month, day + 1).getTime())
}

/** Like "December 2026", or "2026". */
export function periodTitle(period: Period): string {
  if (period.view === 'months') return String(period.year)
  return new Date(period.year, period.month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

/** Under the bars: the days, or "Jan" to "Dec". */
export function columnLabels(period: Period): string[] {
  const edges = edgesOf(period)
  return edges.slice(0, -1).map((at) => {
    const date = new Date(at)
    return period.view === 'months' ? date.toLocaleDateString('en-US', { month: 'short' }) : String(date.getDate())
  })
}

/** Like "Tuesday 8 December", or "November 2026". */
export function columnTitle(period: Period, index: number): string {
  const at = edgesOf(period)[index] ?? 0
  const date = new Date(at)
  if (period.view === 'months') return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const weekday = date.toLocaleDateString('en-US', { weekday: 'long' })
  return `${weekday} ${date.getDate()} ${date.toLocaleDateString('en-US', { month: 'long' })}`
}

/** The column of now, `-1` when the period is another one. */
export function nowIndex(period: Period, now = Date.now()): number {
  const edges = edgesOf(period)
  return edges.findIndex((edge, index) => edge <= now && now < (edges[index + 1] ?? 0))
}

/** The columns whose labels show: the first, then every seventh day, and the one of now. All months. */
export function labelShows(period: Period, index: number, now = Date.now()): boolean {
  return period.view === 'months' || index === 0 || (index + 1) % 7 === 0 || index === nowIndex(period, now)
}

export const sumOf = (record: Partial<Record<UsageGroup, number>>) =>
  Object.values(record).reduce((total, value) => total + (value ?? 0), 0)

export const tokenCount = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output

/** What a metric counts in an amount, for one group or all. */
export function amountOf(amount: UsageAmount, metric: Metric, group?: UsageGroup): number {
  const record = metric === 'time' ? amount.seconds : amount.dollars
  return group ? (record[group] ?? 0) : sumOf(record)
}

/** Several columns as one, like two days that the user picked. */
export function addedUp(columns: readonly UsageAmount[]): UsageAmount {
  const sum = (of: (column: UsageAmount) => number | undefined) =>
    columns.reduce((total, column) => total + (of(column) ?? 0), 0)
  const byGroup = (of: (column: UsageAmount) => UsageAmount['seconds']) =>
    Object.fromEntries(
      GROUPS.map((group) => [group, sum((column) => of(column)[group])] as const).filter(([, value]) => value > 0),
    )
  return {
    seconds: byGroup(({ seconds }) => seconds),
    dollars: byGroup(({ dollars }) => dollars),
    turns: sum(({ turns }) => turns),
    tokens: {
      input: sum(({ tokens }) => tokens.input),
      cacheRead: sum(({ tokens }) => tokens.cacheRead),
      cacheWrite: sum(({ tokens }) => tokens.cacheWrite),
      output: sum(({ tokens }) => tokens.output),
    },
  }
}

/** Whether anything was done in a column, so that it can be picked. */
export const hasWork = (column: UsageAmount) => sumOf(column.seconds) > 0 || sumOf(column.dollars) > 0

/** The days or months that can be picked, by their places: those in which something was done, the newest first. */
export const columnOptions = (period: Period, columns: readonly UsageAmount[]): FilterOption[] =>
  columns
    .flatMap((column, index) =>
      hasWork(column)
        ? [{ id: String(index), name: columnTitle(period, index), detail: hoursText(sumOf(column.seconds)) }]
        : [],
    )
    .toReversed()

/** Like "38.4 h", "42 min" or "0 h". */
export function hoursText(seconds: number): string {
  if (seconds <= 0) return '0 h'
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`
  return `${(seconds / 3600).toFixed(1)} h`
}

/** Like "$612", "$49.25", "$70" or "$0". */
export function dollarsText(usd: number): string {
  if (usd < 0.005) return '$0'
  if (usd >= 100) return `$${Math.round(usd).toLocaleString('en-US')}`
  const cents = Math.round(usd * 100)
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`
}

/** When something began, also days ago, like "Thu, Dec 3, 1:00 pm", or only the time today. */
export function sinceText(at: number, now = Date.now()): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  if (date.toDateString() === new Date(now).toDateString()) return time
  return `${date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`
}

/** Like "43.5M" or "880k". */
export const tokensText = (tokens: Tokens) => shortTokens(tokenCount(tokens))

/**
 * What the work of the subscription logins would cost at API prices, as their CLIs estimate it, apart from what API
 * keys were charged: the two are never added up, as the owner asked, so that one sees what each costs.
 */
export const estimateOf = (amount: UsageAmount) =>
  Object.entries(amount.dollars).reduce((total, [group, usd]) => (group === 'key' ? total : total + (usd ?? 0)), 0)

/** What API keys were charged, as their CLI says. */
export const chargedOf = (amount: UsageAmount) => amount.dollars.key ?? 0

/** A group's dollars in words: an estimate with "≈", what a key was charged without. */
export const groupDollars = (group: UsageGroup, usd: number) =>
  group === 'key' ? dollarsText(usd) : `≈ ${dollarsText(usd)}`

/** The time and the turns of an amount, like "13.6 h · 27 turns". */
export function timeText(amount: UsageAmount): string {
  const turns = amount.turns > 0 ? `${amount.turns} ${amount.turns === 1 ? 'turn' : 'turns'}` : ''
  return [hoursText(sumOf(amount.seconds)), turns].filter(Boolean).join(' · ')
}

/** The dollars of an amount in one line, apart: like "≈ $192 subscriptions · $12.40 API keys". Empty without any. */
export function dollarsApart(amount: UsageAmount): string {
  const estimate = estimateOf(amount)
  const charged = chargedOf(amount)
  return [
    estimate >= 0.005 ? `≈ ${dollarsText(estimate)} subscriptions` : '',
    charged >= 0.005 ? `${dollarsText(charged)} API keys` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Lines across the chart at round numbers, from 0 to above the highest bar: 3 to 5 of them. */
export function ticksFor(highest: number, nice: number[] = [1, 2, 2.5, 5, 10]): number[] {
  if (highest <= 0) return [0, 1]
  const rough = highest / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = (nice.find((each) => each * power >= rough) ?? 10) * power
  const top = Math.ceil(highest / step) * step
  return Array.from({ length: Math.round(top / step) + 1 }, (_, n) => Math.round(n * step * 1e6) / 1e6)
}

/** The lines of the time axis, in seconds, at whole hours, or at whole minutes below an hour. */
export function timeTicks(highest: number): number[] {
  if (highest <= 0) return [0, 3600]
  const unit = highest >= 3600 ? 3600 : 60
  return ticksFor(highest / unit, [1, 2, 5, 10]).map((tick) => tick * unit)
}

/** A tick of the time axis, in hours: "4 h", or minutes below an hour. */
export function timeTick(seconds: number): string {
  if (seconds === 0) return '0 h'
  return seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round((seconds / 3600) * 10) / 10} h`
}

/** A tick of the cost axis. */
export const costTick = (usd: number) => (usd >= 1 || usd === 0 ? `$${Math.round(usd)}` : `$${usd.toFixed(2)}`)

/** Windows that last for days: a week or a month. */
const LONG: LimitWindow['period'][] = ['week', 'month']

/**
 * The limit whose line a login shows: of those that last a week or a month and run now, the one with the least left,
 * the one for all models first. `null` when there is none.
 */
export function lineWindow(account: Account, now = Date.now()): LimitWindow | null {
  const windows = (account.info?.limits ?? []).filter(
    (w) => LONG.includes(w.period) && w.resetsAt !== null && w.minutes !== null && w.resetsAt > now,
  )
  return (
    windows.toSorted(
      (a, b) => b.usedPercent - a.usedPercent || Number(a.model !== null) - Number(b.model !== null),
    )[0] ?? null
  )
}

/** What was left of a limit over time: steps at its checks, from its start until now, and on at its pace until it resets. */
export interface Line {
  start: number
  /** When it resets. */
  end: number
  /** What was left, in percent, from each moment on. The first is its start, the last now. */
  steps: [at: number, left: number][]
  /** At the pace so far, when it runs out before it resets. `null` when it lasts. */
  runsOut: number | null
  /** What would be left when it resets, at the pace so far. */
  leftAtEnd: number
}

export function lineOf(window: LimitWindow, checks: LimitCheck[], now = Date.now()): Line | null {
  if (window.resetsAt === null || window.minutes === null) return null
  const start = window.resetsAt - window.minutes * MINUTE
  const own = checks
    .filter((check) => check.period === window.period && check.model === window.model)
    .filter((check) => check.at >= start && check.at <= now)
    .toSorted((a, b) => a.at - b.at)
  const steps: [number, number][] = [[start, 100]]
  for (const check of own) steps.push([check.at, Math.max(0, 100 - check.usedPercent)])
  const left = Math.max(0, 100 - window.usedPercent)
  steps.push([now, left])
  const out = runsOutAt(window, now)
  const perMs = now > start ? (100 - left) / (now - start) : 0
  const leftAtEnd = Math.max(0, left - perMs * (window.resetsAt - now))
  return { start, end: window.resetsAt, steps, runsOut: out, leftAtEnd }
}

/** How much of a limit goes in a day, at the pace since it began. `null` before a day can be told. */
export function perDay(window: LimitWindow, now = Date.now()): number | null {
  if (window.resetsAt === null || window.minutes === null) return null
  const passed = now - (window.resetsAt - window.minutes * MINUTE)
  if (passed < 60 * MINUTE) return null
  return (window.usedPercent / passed) * DAY
}
