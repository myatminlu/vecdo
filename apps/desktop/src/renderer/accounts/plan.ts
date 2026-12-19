import {
  type Account,
  ago,
  BEFORE_RESET_MS,
  type Chat,
  type Family,
  isPaused,
  type LimitWindow,
  LOW_LEFT,
  leftIsKnown,
  leftNow,
  loginChanged,
  type McpServer,
  type Pause,
  pauseBeforeReset,
  pausesAt,
  percentLeft,
  runsOutAt,
  weekResetsAt,
} from '@vecdo/protocol'
import { budgetRow, clock, moment } from '../composer/limits.ts'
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
  /** The user has paused it, so Vecdo never chooses it by itself: "Paused", or from when, like "Pauses Sat 8:45 am". */
  pause?: { words: string; now: boolean; note: string }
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

/**
 * What the line of an account says of a pause: that it is paused now, or from when, and as a note what happens then to
 * the agents that work on it.
 */
function pauseOf(account: Account, working: number, now: number): Pick<Line, 'pause'> {
  if (isPaused(account, now)) {
    const until = account.pause?.until
    return { pause: { words: 'Paused', now: true, note: until ? `Until ${moment(until, now)}` : '' } }
  }
  const from = pausesAt(account, now)
  if (from === null) return {}
  const agents = working === 0 ? 'its agents' : working === 1 ? 'its agent' : `its ${working} agents`
  const note =
    account.pause?.stop === false
      ? `${agents.replace('its', 'Its')} finish${working === 1 ? 'es' : ''} then`
      : `Stops ${agents} then`
  return { pause: { words: `Pauses ${moment(from, now)}`, now: false, note } }
}

/** When the next pause of an account begins or ends. `null` when none will. */
export function nextChange(accounts: Account[], now = Date.now()): number | null {
  const times = accounts.flatMap(({ pause }) => (pause ? [pause.from, pause.until ?? 0] : [])).filter((at) => at > now)
  return times.length > 0 ? Math.min(...times) : null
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
      ...pauseOf(account, count, now),
    }
  }
  if (!account.info?.signedIn) {
    const signedOut = { plan: 'Not signed in', email: '', bars: 0, left: '', low: true, resets: '', week: '–' }
    return { ...signedOut, working, signedIn: false, ...pauseOf(account, count, now) }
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
    ...pauseOf(account, count, now),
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

/** The plan and the email of a line, like "Ultra plan · me@example.com". */
export const planAndEmail = (line: Line) => [line.plan, line.email].filter(Boolean).join(' · ')

/**
 * The servers that let only certain apps sign in, like Figma, that a new login can sign in to now as well: each login
 * signs in to them by itself, and a new one has not yet. Not those that its CLI cannot use, like Antigravity Figma.
 */
export const signInsToOffer = (servers: McpServer[], accountId: string): McpServer[] =>
  servers.filter(
    ({ status, logins }) => status === 'direct' && missingLogins(logins).some((login) => login.accountId === accountId),
  )

/**
 * What "Pause at a date and time" holds: shortly before the week of the account starts again, now, or another time of
 * this computer, as its two fields have it. `stop`: whether the agents that work on it are stopped then; `null` while
 * the user has not said, which is yes for a time to come and no for now, whose agents finish.
 */
export interface PauseDraft {
  when: 'reset' | 'now' | 'other'
  day: string
  time: string
  stop: boolean | null
}

const two = (value: number) => String(value).padStart(2, '0')

/** A time of this computer as date and time fields have it, like "2026-12-19" and "08:45". */
export function fieldsOf(at: number): Pick<PauseDraft, 'day' | 'time'> {
  const date = new Date(at)
  return {
    day: `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`,
    time: `${two(date.getHours())}:${two(date.getMinutes())}`,
  }
}

/** The time of this computer that the two fields say. `null` while one is empty. */
export function timeOfFields({ day, time }: Pick<PauseDraft, 'day' | 'time'>): number | null {
  const at =
    /^\d{4,}-\d\d-\d\d$/.test(day) && /^\d\d:\d\d/.test(time) ? new Date(`${day}T${time}`).getTime() : Number.NaN
  return Number.isNaN(at) ? null : at
}

/**
 * How the dialog opens: with the pause that is to come already, else shortly before the week starts again when that is
 * known, else with the next full hour.
 */
export function pauseDraft(account: Account, now = Date.now()): PauseDraft {
  const planned = pausesAt(account, now) === null ? null : account.pause
  const before = pauseBeforeReset(account, now)
  const at = planned?.from ?? before?.from ?? new Date(now + 60 * 60_000).setMinutes(0, 0, 0)
  const when = before && (!planned || planned.beforeReset === BEFORE_RESET_MS) ? 'reset' : 'other'
  return { when, ...fieldsOf(at), stop: planned?.stop ?? null }
}

/** The pause that the dialog asks for, or in its words why it cannot. */
export function pauseOfDraft(
  draft: PauseDraft,
  account: Account,
  now = Date.now(),
): { pause: Pause } | { problem: string } {
  const stop = draft.stop ?? draft.when !== 'now'
  if (draft.when === 'now') return { pause: { from: now, until: null, stop } }
  if (draft.when === 'reset') {
    const before = pauseBeforeReset(account, now)
    return before
      ? { pause: { ...before, stop } }
      : { problem: 'This week resets too soon for that. Choose another time.' }
  }
  const from = timeOfFields(draft)
  if (from === null) return { problem: '' }
  if (from <= now) return { problem: 'That time has passed already.' }
  return { pause: { from, until: null, stop } }
}

/** What the dialog says of the reset of the week next to the time, `late` when the chosen time is after it. */
export function resetNote(
  draft: PauseDraft,
  account: Account,
  now = Date.now(),
): { text: string; late: boolean } | null {
  const resets = weekResetsAt(account, now)
  if (resets === null) return null
  const text = `This week resets ${moment(resets, now)}`
  if (draft.when === 'reset') return { text: `${text}, and the pause moves with it`, late: false }
  const from = draft.when === 'now' ? now : timeOfFields(draft)
  return from !== null && from > resets
    ? { text: `${text}, so it is used into the next one`, late: true }
    : { text, late: false }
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
