import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  ago,
  budgetLeft,
  type Chat,
  dollars,
  isUsedUp,
  LIMITS_FRESH_MS,
  type LimitWindow,
  leftOfBudget,
  loginsByLeft,
  nextAccount,
  percentLeft,
  runsOutAt,
  type Settings,
  wholeCents,
} from '@vecdo/protocol'

// What Menu / Limits shows, without React, so that tests can check it.

/** Limit / Meter: 50 lines, each one 2%. */
export const TICKS = 50

/**
 * Limit / Tick: `left` and `low` are still there, `missing` will not last until the reset at the speed of the use so far,
 * `gone` is used. What is left starts on the left side, so it always matches the number.
 */
export type Tick = 'left' | 'low' | 'missing' | 'gone'

export function meter(left: number, missing = 0, low = false): Tick[] {
  const there = Math.max(0, Math.min(TICKS, Math.round(left / 2)))
  const short = Math.max(0, Math.min(TICKS - there, Math.round(missing / 2)))
  return Array.from({ length: TICKS }, (_, index): Tick => {
    if (index < there) return low ? 'low' : 'left'
    return index < there + short ? 'missing' : 'gone'
  })
}

/** Limit / Row: a limit of an account, the budget of a key, or the context of a conversation. */
export interface Row {
  name: string
  /** Like "54%" or "$31". */
  left: string
  /** What `left` says: "left", or "used" when the whole is not known, like a context window whose size the CLI has not said yet. */
  word?: 'left' | 'used' | ''
  /** It runs out before it resets: amber. */
  low: boolean
  ticks: Tick[]
  /** Under the meter on the left, like "Runs out 3:30 pm". */
  happens: string
  /** Under the meter on the right, like "Resets Tue 8:00 am". */
  when: string
}

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const time = (at: number) =>
  new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()

/** Like "4:10 pm" today, "Tue 8:00 am" in the next days, else "Dec 12". */
export function clock(at: number, now = Date.now()): string {
  const date = new Date(at)
  if (date.toDateString() === new Date(now).toDateString()) return time(at)
  if (at - now < 6 * DAY) return `${date.toLocaleDateString('en-US', { weekday: 'short' })} ${time(at)}`
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** A time to act on, like "4:10 pm", "Sat 8:45 am" or "Dec 26, 8:45 am": always with the hour, unlike `clock`. */
export const moment = (at: number, now = Date.now()): string =>
  at - now < 6 * DAY ? clock(at, now) : `${clock(at, now)}, ${time(at)}`

/** The name of a period, like "5 hours", "Week" or "Week · Fable" for one that counts only that model. */
export function periodName({ period, minutes, model }: LimitWindow): string {
  const hours = minutes && minutes < 24 * 60 ? `${minutes / 60} hours` : null
  const name = { session: hours ?? 'Session', week: 'Week', month: 'Month', other: hours ?? 'Limit' }[period]
  return model ? `${name} · ${model}` : name
}

/** In the place of what is left, while nobody knows it: what it was stands below, with its age. */
export const NOT_SURE = 'Not sure'

/**
 * One limit of an account as Limit / Row draws it. `at`: when the CLI said it. After a reset that nobody has asked about
 * since, or when it could not be asked for a while, like without the internet, it only says what it was.
 */
export function limitRow(window: LimitWindow, now = Date.now(), at: number | null = null): Row {
  const left = Math.max(0, 100 - window.usedPercent)
  const reset = window.resetsAt !== null && window.resetsAt <= now
  if (at !== null && ((reset && at < (window.resetsAt ?? 0)) || now - at > LIMITS_FRESH_MS)) {
    const was = `${Math.round(left)}% ${ago(at, now)} ago`
    return { name: periodName(window), left: NOT_SURE, word: '', low: false, ticks: meter(0), happens: was, when: '' }
  }
  const out = runsOutAt(window, now)
  const known = window.resetsAt !== null && window.minutes !== null && window.resetsAt > now
  let missing = 0
  // A limit that is used up only shows what is gone, like "Used up" of the design.
  if (left > 0 && out !== null && window.resetsAt !== null && window.minutes !== null) {
    // At the speed of its use since the period began, what it would still need until the reset.
    const passed = now - (window.resetsAt - window.minutes * MINUTE)
    if (passed > 0) missing = Math.max(0, (window.usedPercent / passed) * (window.resetsAt - now) - left)
  }
  const low = left <= 0 || out !== null
  return {
    name: periodName(window),
    left: `${Math.round(left)}%`,
    low,
    ticks: meter(left, missing, low),
    happens:
      left <= 0 ? 'Used up' : out !== null ? `Runs out ${clock(out, now)}` : known ? 'Lasts until it resets' : '',
    when: window.resetsAt !== null && window.resetsAt > now ? `Resets ${clock(window.resetsAt, now)}` : '',
  }
}

/** Like "180k" or "1M". */
export function tokens(count: number): string {
  if (count < 1_000) return String(count)
  if (count < 1_000_000) return `${Math.round(count / 1_000)}k`
  const millions = count / 1_000_000
  return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`
}

/**
 * The context window of a conversation, `null` while the CLI has not said how full it is. Without its size, only what is
 * used, without a meter.
 */
export function contextRow(context: Chat['context']): Row | null {
  if (!context) return null
  if (!context.windowTokens) {
    const used = tokens(context.usedTokens)
    return { name: 'Context', left: used, word: 'used', low: false, ticks: [], happens: `${used} used`, when: '' }
  }
  const left = Math.max(0, 100 - (context.usedTokens / context.windowTokens) * 100)
  return {
    name: 'Context',
    left: `${Math.round(left)}%`,
    low: false,
    ticks: meter(left),
    happens: `${tokens(context.usedTokens)} of ${tokens(context.windowTokens)} used`,
    when: 'Summarized when full',
  }
}

/** When the budgets of all keys start again, like "1 January". */
export function nextMonth(now = Date.now()): string {
  const next = new Date(now)
  next.setMonth(next.getMonth() + 1, 1)
  return `${next.getDate()} ${next.toLocaleDateString('en-US', { month: 'long' })}`
}

/** A key turns amber where Vecdo tells the user of its budget, once 80% of it is spent, so that both say the same. */
export const LOW_BUDGET = 20

/**
 * What a key may still spend in this calendar month. An agent stops before the last of it is spent, where one more step
 * could cost more than that, so a budget that is used up can have something left (`isUsedUp`).
 */
export function budgetRow(account: Account, now = Date.now()): Row {
  const { budget, spent } = account
  const [name, was] = ['This month', dollars(Math.round(spent * 100) / 100)]
  if (budget === null) {
    const none = { left: 'No budget', word: '' as const, low: false, ticks: [], when: 'Asks before it spends' }
    return { name, ...none, happens: `${was} spent so far` }
  }
  const left = budgetLeft(account) ?? 0
  const percent = (left / budget) * 100
  const used = isUsedUp(account)
  const low = used || percent <= LOW_BUDGET
  return {
    ...{ name, left: dollars(wholeCents(left)), low, ticks: meter(percent, 0, low) },
    happens: used ? `Used up at ${was}` : `${was} spent so far`,
    when: `Resets ${nextMonth(now)}`,
  }
}

/**
 * What is left of the budget of a key, always with the whole of it and never as a percent, like "$0.35 of $20 left":
 * wherever a key stands, the user sees that it is money, and how far it goes.
 */
export function keyLeft(account: Pick<Account, 'budget' | 'spent'>): string {
  const left = leftOfBudget(account)
  return left === null ? 'No budget' : `${left} left`
}

/** What the heading of an account says on the right: its plan, or the budget of a key. */
export const planOf = ({ kind, budget, info }: Account) =>
  kind === 'key' ? budgetName(budget) : info?.plan ? `${info.plan} plan` : ''

/** The budget of a key, like "Up to $20 a month". */
export const budgetName = (budget: number | null) =>
  budget === null ? 'No monthly budget' : `Up to ${dollars(budget)} a month`

/**
 * Where a task goes when the account is used up: the login of the same agent with the most left, while going on with
 * another account is turned on, also from a key at the end of its budget. `null`: it stops, and the user says how it goes
 * on.
 */
export function thenOf(accounts: Account[], account: Account, model: string, settings: Pick<Settings, 'autoSwitch'>) {
  return settings.autoSwitch ? nextAccount(accounts, account, model) : null
}

/** What happens at the end of an account that no other one follows, or what has happened when it is there already. */
export function endsWith(account: Pick<Account, 'kind' | 'budget' | 'spent' | 'budgetTold'>): string {
  if (account.kind === 'login') return 'Then Vecdo asks you'
  if (account.budget === null) return 'It asks before a task spends, and after each $5'
  return isUsedUp(account) ? 'Its tasks stopped at a safe point' : 'Then its tasks stop at a safe point'
}

/** What a task has spent with API keys in this month. `null`: the engine could not say it. */
export async function spentWithKeys(
  client: Pick<EngineClient, 'request'>,
  workspaceId: string,
  now = Date.now(),
): Promise<number | null> {
  const start = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime()
  const usage = await client.request('usage.get', { edges: [start, now + 1] }).catch(() => null)
  if (!usage) return null
  const task = usage.projects.flatMap(({ tasks }) => tasks).find((one) => one.workspaceId === workspaceId)
  return task?.amount.dollars.key ?? 0
}

/** The other logins of the same agent that have something left, the most first, for "Send it with another account". */
export function otherLogins(accounts: Account[], account: Account, model: string): Account[] {
  return loginsByLeft(accounts, account.family, model).filter(
    (other) => other.id !== account.id && percentLeft(other.info?.limits ?? [], model) > 0,
  )
}
