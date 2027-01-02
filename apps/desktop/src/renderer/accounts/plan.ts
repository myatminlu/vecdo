import {
  type Account,
  ago,
  BEFORE_RESET_MS,
  budgetLeft,
  type Chat,
  dollars,
  type Family,
  isPaused,
  isUsedUp,
  type LimitWindow,
  LOW_LEFT,
  leftIsKnown,
  leftNow,
  limitsProblemWords,
  loginChanged,
  type McpServer,
  nextAccounts,
  type Pause,
  pauseBeforeReset,
  pausesAt,
  percentLeft,
  runsOutAt,
  weekResetsAt,
  wholeCents,
} from '@vecdo/protocol'
import { budgetName, budgetRow, clock, keyLeft, moment, nextMonth } from '../composer/limits.ts'
import { countMarks, type MarkCount } from '../parts/task-marks.ts'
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
    if (account.spent <= 0 || account.budget === null) return '—'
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
  /** How the tasks stand that it has now, by the marks of every list: one that only waits is not told as one that works. */
  tasks: MarkCount[]
  signedIn: boolean
  /** What is left now is not known: `left` is what it was the last time, and `resets` how long ago, like "2h ago". */
  unsure?: boolean
  /** Why it is not known, in a sentence. */
  why?: string | null
  /** The user has paused it, so Vecdo never chooses it by itself: "Paused", or from when, like "Pauses Sat 8:45 am". */
  pause?: { words: string; now: boolean }
}

/** The model a line is about: the default model of the account, or its first. */
const modelOf = (account: Account) =>
  account.info?.models.find((m) => m.isDefault)?.id ?? account.info?.models[0]?.id ?? null

/**
 * What is left of the week of an account and when it starts again, for its row in Settings. `null` for a key and
 * while its CLI has not said. A week that has passed is whole again. `old`: how long ago it was said, like "2h ago", where
 * that is too long to be what is left now.
 */
export function weekOf(
  account: Account,
  now = Date.now(),
): { left: number; resets: string; low: boolean; old: string | null } | null {
  if (account.kind === 'key' || !account.info?.signedIn) return null
  const week = account.info.limits.find((window) => window.period === 'week' && window.model === null)
  if (!week) return null
  const over = week.resetsAt !== null && week.resetsAt <= now
  // It has reset, and nobody has asked since: how full it is now, nobody knows.
  if (over && !leftIsKnown(account, null, now)) return null
  const left = over ? 100 : Math.round(Math.max(0, 100 - week.usedPercent))
  const resets = !over && week.resetsAt !== null ? `resets ${clock(week.resetsAt, now)}` : ''
  const { sure, at } = leftNow(account, null, now)
  const old = sure ? null : at === null ? 'not known since' : `${ago(at, now)} ago`
  return { left, resets, low: old === null && left <= LOW_LEFT, old }
}

/** The chats whose agent has this account now: also where it only waits, for the user or for a command of its own. */
const chatsOn = (account: Account, chats: Chat[]) =>
  chats.filter(
    ({ status, lastTurn }) => (status === 'running' || status === 'waiting') && lastTurn?.accountId === account.id,
  )

/** How many tasks have an account now. */
export const workingOn = (account: Account, chats: Chat[]) => chatsOn(account, chats).length

/**
 * Whether the tasks of an account go on with another one by themselves when it is paused: the user lets them, and there
 * is an account that can go on with the model of each, as it is now.
 */
export function goOnWithout(account: Account, accounts: Account[], chats: Chat[], autoSwitch: boolean): boolean {
  const working = chatsOn(account, chats).flatMap(({ lastTurn }) => (lastTurn ? [lastTurn.model] : []))
  const models = working.length > 0 ? working : [modelOf(account) ?? '']
  return autoSwitch && models.every((model) => nextAccounts(accounts, account, model).length > 0)
}

/** What the line of an account says of a pause: that it is paused now, or from when. */
function pauseOf(account: Account, now: number): Pick<Line, 'pause'> {
  if (isPaused(account, now)) return { pause: { words: 'Paused', now: true } }
  const from = pausesAt(account, now)
  return from === null ? {} : { pause: { words: `Pauses ${moment(from, now)}`, now: false } }
}

/** What the pause of a line means, for who points at it. `moves`: tasks go on with another account by themselves. */
export function pauseTitle({ pause }: Account, moves: boolean, now = Date.now()): string {
  if (!pause) return ''
  const until = pause.until ? ` Until ${moment(pause.until, now)}.` : ''
  if (pause.from <= now) return `Vecdo does not choose it by itself. You still can.${until}`
  if (pause.stop === false) return `What works on it finishes then, and only you can choose it.${until}`
  return `Its agents stop then, and their tasks ${moves ? 'go on with another account' : 'wait for Continue'}.${until}`
}

/** When the next pause of an account begins or ends. `null` when none will. */
export function nextChange(accounts: Account[], now = Date.now()): number | null {
  const times = accounts.flatMap(({ pause }) => (pause ? [pause.from, pause.until ?? 0] : [])).filter((at) => at > now)
  return times.length > 0 ? Math.min(...times) : null
}

export function lineOf(account: Account, chats: Chat[], now = Date.now()): Line {
  const tasks = countMarks(chatsOn(account, chats))
  if (account.kind === 'key') {
    const { left, low, when } = budgetRow(account, now)
    const none = account.budget === null
    return {
      plan: budgetName(account.budget),
      email: '',
      bars: none ? 0 : Math.ceil(((budgetLeft(account) ?? 0) / (account.budget ?? 1)) * BARS),
      left: none ? 'Asks' : left,
      low,
      resets: none ? 'before it spends' : when.replace('Resets', 'resets'),
      week: '–',
      tasks,
      signedIn: true,
      ...pauseOf(account, now),
    }
  }
  if (!account.info?.signedIn) {
    // One that nobody asked yet may be signed in or not, so it says only that, and can be signed in to all the same.
    const plan = account.info || account.checkedAt !== null ? 'Not signed in' : 'Not checked yet'
    const signedOut = { plan, email: '', bars: 0, left: '', low: true, resets: '', week: '–' }
    return { ...signedOut, tasks, signedIn: false, ...pauseOf(account, now) }
  }
  const model = modelOf(account)
  const limits = account.info.limits
  const { left: known, sure, at } = leftNow(account, model, now)
  const left = known ?? 0
  // The limit that the percent is of says when it resets: of this model, not the fullest of any.
  const tightest = limits
    .filter((w) => countsFor(w, model) && w.resetsAt !== null && w.resetsAt > now)
    .toSorted((a, b) => b.usedPercent - a.usedPercent)[0]
  const week = limits.find((w) => w.period === 'week' && w.model === null)
  const who = {
    plan: account.info.plan ? `${account.info.plan} plan` : '',
    email: account.info.email ?? '',
    ...pauseOf(account, now),
  }
  // Never 100% only because the CLI could not say it, like without the internet, or because a limit reset since.
  if (!sure) {
    const weekKnown = week && (week.resetsAt === null || week.resetsAt > now)
    return {
      ...who,
      ...{ bars: 0, left: known === null ? '–' : `${Math.round(known)}%`, low: false, unsure: true },
      resets: known === null ? 'Not known yet' : at ? `${ago(at, now)} ago` : '',
      why: limitsProblemWords(account, now),
      ...{ week: weekKnown ? `${Math.round(Math.max(0, 100 - week.usedPercent))}%` : '–', tasks, signedIn: true },
    }
  }
  return {
    ...who,
    bars: Math.ceil(left / (100 / BARS)),
    left: `${Math.round(left)}%`,
    low: isLow(account, model, now),
    resets: tightest?.resetsAt ? `resets ${clock(tightest.resetsAt, now)}` : '',
    week: week ? `${Math.round(Math.max(0, 100 - week.usedPercent))}%` : '–',
    tasks,
    signedIn: true,
  }
}

/**
 * What is left of an API key, for a row to tick or pick it: always the amounts, also at the end of its budget. `why`:
 * nothing starts on it by itself now.
 */
export function keyState(
  account: Account,
  now = Date.now(),
): { text: string; low: boolean; closed: boolean; why: string | null } {
  if (account.budget === null) return { text: 'No monthly budget', low: false, closed: true, why: null }
  const why = isUsedUp(account) ? `Used up until ${nextMonth(now)}` : isPaused(account, now) ? 'Paused' : null
  return { text: `${keyLeft(account)} this month`, low: budgetRow(account, now).low, closed: why !== null, why }
}

/** For the mark beside the amounts of a key: until when its budget is used up, and what became of its tasks. */
export const usedUpWords = (now = Date.now()): string =>
  `Used up until ${nextMonth(now)}. What worked with it stopped at a safe point, and nothing is lost.`

/** What a key begins with, in US dollars a month, until the user types something else. */
export const FIRST_BUDGET = 20
/** The most that the engine takes. */
const MOST_BUDGET = 100_000

/**
 * The budget that the user typed, in US dollars: also like "$20", "1,000", "7,50" or with Burmese digits. `null`: it says
 * no amount that a budget can be.
 */
export function typedBudget(typed: string): number | null {
  const plain = typed
    .replace(/[၀-၉]/g, (digit) => String(digit.charCodeAt(0) - 0x1040))
    .replace(/[\s$]/g, '')
    .replace(/,(?=\d{3}(\D|$))/g, '')
    .replace(',', '.')
  if (!/^\d+(\.\d*)?$/.test(plain)) return null
  const usd = Math.floor(Number(plain) * 100 + 1e-6) / 100
  return usd > 0 && usd <= MOST_BUDGET ? usd : null
}

/** What a new budget means now, under the field of it. `null` while it says no amount. */
export function budgetMeans({ spent }: Pick<Account, 'spent'>, budget: number | null): string | null {
  if (budget === null) return null
  const left = budgetLeft({ budget, spent })
  return left
    ? `${dollars(wholeCents(left))} is left for this month then, and nobody is asked for it.`
    : `${dollars(wholeCents(spent))} is spent this month already, so its tasks stop at a safe point.`
}

/**
 * The end of the budget of a key, under words that say already that it is used up: how much was spent and when the budget
 * starts again. `more`, for the title: the new month begins with the whole budget, but what had stopped waits for the user
 * then too, or goes on with a login.
 */
export const budgetEnded = (
  { budget, spent }: Pick<Account, 'budget' | 'spent'>,
  now = Date.now(),
): { text: string; more: string } => ({
  text: `${dollars(wholeCents(spent))} of ${dollars(budget ?? 0)} spent · starts again on ${nextMonth(now)}`,
  more: 'It stopped at a safe point, and nothing is lost. It does not go on with this key by itself, also not in the new month.',
})

/**
 * What the tasks of Vecdo Bot may cost at most in this month while they may take a ticked key by themselves: all that is
 * left of the budgets of these. `null`: no ticked key has anything left.
 */
export function mostWith(keys: readonly Account[], ticked: readonly string[]): string | null {
  const open = keys.filter((key) => ticked.includes(key.id) && !isUsedUp(key))
  const left = open.reduce((sum, key) => sum + (budgetLeft(key) ?? 0), 0)
  return wholeCents(left) > 0 ? dollars(wholeCents(left)) : null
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
 * What the dialog "Pause" holds: shortly before the week of the account starts again, now, or a date and time of this
 * computer, as its two fields have it. `stop`: whether the agents that work on it are stopped then; `null` while the user
 * has not said, which is yes for a time to come and no for now, whose agents finish.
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
 * How the dialog opens: with the pause that is to come already, else shortly before the week starts again, and with
 * "Now" when nobody knows when that is. Its fields have the time to begin with.
 */
export function pauseDraft(account: Account, now = Date.now()): PauseDraft {
  const planned = pausesAt(account, now) === null ? null : account.pause
  const before = pauseBeforeReset(account, now)
  const at = planned?.from ?? before?.from ?? new Date(now + 60 * 60_000).setMinutes(0, 0, 0)
  const follows = planned ? planned.beforeReset === BEFORE_RESET_MS : true
  const when = before && follows ? 'reset' : planned ? 'other' : 'now'
  return { when, ...fieldsOf(at), stop: planned?.stop ?? null }
}

/** Whether the agents are stopped when the pause begins, also while the user has not said. */
export const stopsAgents = ({ when, stop }: PauseDraft) => stop ?? when !== 'now'

/** The pause that the dialog asks for. `null` while it cannot be, and `passed` when that is because its time has passed. */
export function pauseOfDraft(
  draft: PauseDraft,
  account: Account,
  now = Date.now(),
): { pause: Pause | null; passed: boolean } {
  const stop = stopsAgents(draft)
  if (draft.when === 'now') return { pause: { from: now, until: null, stop }, passed: false }
  if (draft.when === 'reset') {
    const before = pauseBeforeReset(account, now)
    return { pause: before && { ...before, stop }, passed: false }
  }
  const from = timeOfFields(draft)
  if (from === null) return { pause: null, passed: false }
  return from > now ? { pause: { from, until: null, stop }, passed: false } : { pause: null, passed: true }
}

/** Under "Before this week resets": what it does, or why it cannot be chosen. */
export function resetWords(account: Account, now = Date.now()): string {
  if (pauseBeforeReset(account, now)) return '15 minutes before, and moves with the reset'
  return weekResetsAt(account, now) === null ? 'Its CLI has not said when that is' : 'It resets in less than 15 minutes'
}

/** Under "Stop its agents": how many tasks work on the account now, and what happens to them. */
export function tasksWords(working: number, stops: boolean, moves: boolean): string {
  if (working === 0) return 'Nothing works on it now.'
  const one = working === 1
  const now = `${working} ${one ? 'task' : 'tasks'} now.`
  if (!stops) return `${now} ${one ? 'It finishes its' : 'They finish their'} work on this one.`
  if (moves) return `${now} ${one ? 'It goes' : 'They go'} on with another account.`
  return `${now} ${one ? 'It stops and waits' : 'They stop and wait'} for Continue.`
}

/** What the header says of the last check: when the oldest answer is from, and which accounts could not be asked. */
export function checkedText(accounts: Account[], now = Date.now()): string {
  const logins = accounts.filter((account) => account.kind === 'login' && account.info?.signedIn)
  if (logins.length === 0) return ''
  // Also one whose last check brought no limits, while those of before are still good enough to show.
  const saidOf = (account: Account) => leftNow(account, modelOf(account), now).at ?? account.checkedAt ?? 0
  const unsaid = (account: Account) => (account.checkedAt ?? 0) - saidOf(account) > 5_000
  const unsure = logins.filter((account) => unsaid(account) || !leftNow(account, modelOf(account), now).sure)
  if (unsure.length > 0) {
    const who = unsure.length === 1 ? unsure[0]?.label : `${unsure.length} accounts`
    const next = Math.min(...unsure.map(({ info }) => info?.limitsProblem?.retryAt ?? Number.POSITIVE_INFINITY))
    // Pressing Refresh before that brings nothing new, so it says when something may.
    return `${who} could not be checked${Number.isFinite(next) && next > now ? ` · again ${clock(next, now)}` : ''}`
  }
  const oldest = Math.min(...logins.map(saidOf))
  return now - oldest < 60_000 ? 'Checked just now' : `Checked ${ago(oldest, now)} ago`
}
