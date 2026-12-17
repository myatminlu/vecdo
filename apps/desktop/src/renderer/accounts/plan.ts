import {
  type Account,
  ago,
  type Chat,
  type Family,
  isPaused,
  type LimitWindow,
  LOW_LEFT,
  leftIsKnown,
  leftNow,
  loginChanged,
  type McpServer,
  pausesAt,
  percentLeft,
  runsOutAt,
} from '@vecdo/protocol'
import { budgetRow, clock } from '../composer/limits.ts'
import { missingLogins } from '../settings/plan.ts'

// What the Accounts page shows, without React, so that tests can check it.

/** Usage left: five bars, one for each 20% that is there. */
export const BARS = 5

/** The groups of the page: the logins of each agent, then the API keys. */
export interface Group {
  key: Family | 'keys'
  accounts: Account[]
}

const ORDER: Family[] = ['claude', 'codex', 'antigravity', 'echo']

export function groupsOf(accounts: Account[]): Group[] {
  const groups: Group[] = ORDER.map((family) => ({
    key: family,
    accounts: accounts.filter((a) => a.family === family && a.kind === 'login'),
  }))
  groups.push({ key: 'keys', accounts: accounts.filter((a) => a.kind === 'key') })
  return groups.filter((group) => group.accounts.length > 0)
}

/**
 * Whether what is left is low, and so amber: at most `LOW_LEFT`, or a limit that runs out before it resets at the speed
 * of its use so far, like "12%, runs out 3:30 pm" in the design.
 */
export function isLow(account: Account, model: string | null, now = Date.now()): boolean {
  if (account.kind === 'key') return budgetRow(account, now).low
  const limits = (account.info?.limits ?? []).filter((w) => countsFor(w, model))
  return percentLeft(limits, model, now) <= LOW_LEFT || limits.some((w) => runsOutAt(w, now) !== null)
}

/** Whether a limit counts for a model: one of every model, or one of that model only, like "Week · Fable". */
const countsFor = (window: LimitWindow, model: string | null) =>
  window.model === null || (model?.toLowerCase().includes(window.model.toLowerCase()) ?? false)

/**
 * When what is left of an account for a model comes back, after its percent in the account picker: the reset of the
 * limit that runs out first, the one with the least left, like "9:00 pm" today and "Thu 9:00 am" on another day. Of two
 * as full, the one that resets later, after which both have. For a key, the day its budget starts again. "—" while
 * nothing of it is used, or when the CLI has not said when it resets; `null` for a login that cannot be used now, whose
 * row says why instead.
 */
export function resetOf(account: Account, model: string | null, now = Date.now()): string | null {
  if (account.kind === 'key') {
    if (account.spent <= 0) return '—'
    const next = new Date(now)
    next.setMonth(next.getMonth() + 1, 1)
    return next.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  }
  if (!account.info?.signedIn || loginChanged(account)) return null
  const first = account.info.limits
    .filter((w) => countsFor(w, model) && (w.resetsAt === null || w.resetsAt > now))
    .toSorted((a, b) => b.usedPercent - a.usedPercent || (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0]
  if (!first || first.usedPercent <= 0 || first.resetsAt === null) return '—'
  return clock(first.resetsAt, now)
}

/** Account line: one account with what is left now, this week, and how many tasks it works on. */
export interface Line {
  /** Like "Max plan", "Up to $50 a month" or "Not signed in". */
  plan: string
  /** The email of the login, like "me@example.com", so that two accounts that are the same login are seen. */
  email: string
  /** How many of the five bars are there. */
  bars: number
  /** Like "12%" or "$31". */
  left: string
  low: boolean
  /** Like "resets 4:10 pm" or "resets 1 January". */
  resets: string
  /** Like "54%", or "–" when there is no weekly limit. */
  week: string
  /** Like "2 tasks" or "None". */
  working: string
  signedIn: boolean
  /** What is left is not known now: `left` says so, and `resets` what it was the last time, like "34% 2h ago". */
  unsure?: boolean
  /** The user has paused it, and nothing new starts on it. Until when, like "Until Jan 4", `''` until they resume it. */
  paused?: string
  /** When a pause starts that the user has set for later, like "Pauses Thu 9:00 am". */
  pauses?: string
}

/** The model a line is about: the default model of the account, or its first. */
const modelOf = (account: Account) =>
  account.info?.models.find((m) => m.isDefault)?.id ?? account.info?.models[0]?.id ?? null

/**
 * What is left of the week of an account and when it starts again, for its row in Settings. `null` for a key and
 * while its CLI has not said. A week that has passed is whole again.
 */
export function weekOf(account: Account, now = Date.now()): { left: number; resets: string; low: boolean } | null {
  if (account.kind === 'key' || !account.info?.signedIn) return null
  const week = account.info.limits.find((window) => window.period === 'week' && window.model === null)
  if (!week) return null
  const over = week.resetsAt !== null && week.resetsAt <= now
  // It has reset, and nobody has asked since: how full it is now, nobody knows.
  if (over && !leftIsKnown(account, null, now)) return null
  const left = over ? 100 : Math.round(Math.max(0, 100 - week.usedPercent))
  const resets = !over && week.resetsAt !== null ? `resets ${clock(week.resetsAt, now)}` : ''
  return { left, resets, low: left <= LOW_LEFT }
}

/** An account works on the chats that run or wait for the user with its id in their last turn. */
export const workingOn = (account: Account, chats: Chat[]) =>
  chats.filter(
    ({ status, lastTurn }) => (status === 'running' || status === 'waiting') && lastTurn?.accountId === account.id,
  ).length

/** What the line of an account says of a pause: that it is paused now, or from when. */
function pauseOf(account: Account, now: number): Pick<Line, 'paused' | 'pauses'> {
  if (isPaused(account, now)) return { paused: account.pause?.until ? `Until ${clock(account.pause.until, now)}` : '' }
  const from = pausesAt(account, now)
  return from === null ? {} : { pauses: `Pauses ${clock(from, now)}` }
}

export function lineOf(account: Account, chats: Chat[], now = Date.now()): Line {
  const count = workingOn(account, chats)
  const working = count === 0 ? 'None' : count === 1 ? '1 task' : `${count} tasks`
  if (account.kind === 'key') {
    const budget = budgetRow(account, now)
    const percent = account.budget ? (Math.max(0, account.budget - account.spent) / account.budget) * 100 : 0
    return {
      plan: `Up to $${account.budget ?? 0} a month`,
      email: '',
      bars: Math.ceil(percent / (100 / BARS)),
      left: budget.left,
      low: budget.low,
      resets: budget.when.replace('Resets', 'resets'),
      week: '–',
      working,
      signedIn: true,
      ...pauseOf(account, now),
    }
  }
  if (!account.info?.signedIn) {
    const signedOut = { plan: 'Not signed in', email: '', bars: 0, left: '', low: true, resets: '', week: '–' }
    return { ...signedOut, working, signedIn: false }
  }
  const model = modelOf(account)
  const limits = account.info.limits
  const { left: known, sure, at } = leftNow(account, model, now)
  const left = known ?? 0
  // The limit with the least left says when it resets.
  const tightest = limits
    .filter((w) => w.resetsAt !== null && w.resetsAt > now)
    .toSorted((a, b) => b.usedPercent - a.usedPercent)[0]
  const week = limits.find((w) => w.period === 'week' && w.model === null)
  const who = {
    plan: account.info.plan ? `${account.info.plan} plan` : '',
    email: account.info.email ?? '',
    ...pauseOf(account, now),
  }
  // Never 100% only because the CLI could not say it, like without the internet, or because a limit reset since.
  if (!sure) {
    const was = known === null ? 'Not checked yet' : `${Math.round(known)}%${at ? ` ${ago(at, now)} ago` : ''}`
    const weekKnown = week && (week.resetsAt === null || week.resetsAt > now)
    return {
      ...who,
      ...{ bars: 0, left: 'Not sure', low: false, resets: was, unsure: true },
      ...{ week: weekKnown ? `${Math.round(Math.max(0, 100 - week.usedPercent))}%` : '–', working, signedIn: true },
    }
  }
  return {
    ...who,
    bars: Math.ceil(left / (100 / BARS)),
    left: `${Math.round(left)}%`,
    low: isLow(account, model, now),
    resets: tightest?.resetsAt ? `resets ${clock(tightest.resetsAt, now)}` : '',
    week: week ? `${Math.round(Math.max(0, 100 - week.usedPercent))}%` : '–',
    working,
    signedIn: true,
  }
}

/**
 * The logins that share the folder of the terminal's CLI, which change whenever the terminal signs in with another
 * login. Antigravity has one login for the whole computer, so it is not among them.
 */
export const sharedLogins = (accounts: Account[]) =>
  accounts.filter(
    (account) =>
      account.kind === 'login' &&
      account.home === null &&
      account.removedAt === null &&
      account.family !== 'antigravity',
  )

/** Whether an account shares the login of the terminal's CLI, which the terminal can change. */
export const isShared = (account: Account) => sharedLogins([account]).length === 1

/** The pause that is to come, the plan and the email of a line, like "Ultra plan · me@example.com". */
export const planAndEmail = (line: Line) => [line.pauses, line.plan, line.email].filter(Boolean).join(' · ')

/**
 * The servers that let only certain apps sign in, like Figma, that a new login can sign in to now as well: each login
 * signs in to them by itself, and a new one has not yet. Not those that its CLI cannot use, like Antigravity Figma.
 */
export const signInsToOffer = (servers: McpServer[], accountId: string): McpServer[] =>
  servers.filter(
    ({ status, logins }) => status === 'direct' && missingLogins(logins).some((login) => login.accountId === accountId),
  )

/** When a day that the user picked starts, like "2026-12-23" from a date field. `null` without one, or for a past one. */
export function dayStart(value: string, now = Date.now()): number | null {
  const [year, month, day] = value.split('-').map(Number)
  if (!year || !month || !day) return null
  const at = new Date(year, month - 1, day).getTime()
  return at > now ? at : null
}

/** What the header says of the last check: when the oldest answer is from, and which accounts could not be asked. */
export function checkedText(accounts: Account[], now = Date.now()): string {
  const logins = accounts.filter((account) => account.kind === 'login' && account.info?.signedIn)
  if (logins.length === 0) return ''
  // Also one whose last check brought no limits, while those of before are still good enough to show.
  const unsaid = ({ info, checkedAt }: Account) => (checkedAt ?? 0) - (info?.limitsAt ?? checkedAt ?? 0) > 5_000
  const unsure = logins.filter((account) => unsaid(account) || !leftNow(account, modelOf(account), now).sure)
  if (unsure.length > 0)
    return unsure.length === 1
      ? `${unsure[0]?.label} could not be checked`
      : `${unsure.length} accounts could not be checked`
  const oldest = Math.min(...logins.map(({ info, checkedAt }) => info?.limitsAt ?? checkedAt ?? 0))
  return now - oldest < 60_000 ? 'Checked just now' : `Checked ${ago(oldest, now)} ago`
}
