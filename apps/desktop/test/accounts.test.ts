import type { Account, Chat, Family, LimitWindow, McpLogin, McpServer } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  checkedText,
  dayStart,
  groupsOf,
  isLow,
  lineOf,
  planAndEmail,
  resetOf,
  sharedLogins,
  signInsToOffer,
  weekOf,
  workingOn,
} from '../src/renderer/accounts/plan.ts'

const MINUTE = 60_000
const now = new Date(2026, 11, 6, 15, 0).getTime()

function login(label: string, family: Family, limits: LimitWindow[], extra: Partial<Account> = {}): Account {
  return {
    ...{ id: crypto.randomUUID(), family, label, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
    ...{ createdAt: 0, checkedAt: 0, removedAt: null },
    info: {
      ...{ signedIn: true, email: null, plan: 'Max' },
      models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: [], defaultEffort: null }],
      limits,
    },
    ...extra,
  }
}

const session = (usedPercent: number, resetsIn = 70): LimitWindow => ({
  ...{ period: 'session', model: null, usedPercent, resetsAt: now + resetsIn * MINUTE, minutes: 300 },
})
const week = (usedPercent: number): LimitWindow => ({
  ...{ period: 'week', model: null, usedPercent, resetsAt: now + 3 * 24 * 60 * MINUTE, minutes: 10_080 },
})

const chat = (accountId: string, status: Chat['status']) => ({ status, lastTurn: { accountId } }) as unknown as Chat

test('the page groups the logins by agent, Claude first, and the API keys last', () => {
  const codex = login('Codex Work', 'codex', [])
  const claude = login('Claude Work', 'claude', [])
  const key = login('Main', 'claude', [], { kind: 'key', budget: 50, spent: 19, info: null })
  expect(groupsOf([codex, key, claude]).map(({ key, accounts }) => [key, accounts.map((a) => a.label)])).toEqual([
    ['claude', ['Claude Work']],
    ['codex', ['Codex Work']],
    ['keys', ['Main']],
  ])
  expect(groupsOf([])).toEqual([])
})

test('a line says what is left now and this week, when it resets, and how many tasks the account works on', () => {
  // 88% of five hours used in 230 of 300 minutes, the reset in 70: it runs out before, so it is low at 12%.
  const work = login('Work', 'claude', [session(88), week(46)])
  const chats = [chat(work.id, 'running'), chat(work.id, 'waiting'), chat(work.id, 'finished')]
  expect(lineOf(work, chats, now)).toEqual({
    plan: 'Max plan',
    email: '',
    bars: 1,
    left: '12%',
    low: true,
    resets: 'resets 4:10 pm',
    week: '54%',
    working: '2 tasks',
    signedIn: true,
  })
  const client = login('Client', 'claude', [])
  expect(lineOf(client, [], now)).toMatchObject({
    bars: 5,
    left: '100%',
    low: false,
    resets: '',
    week: '–',
    working: 'None',
  })
  expect(lineOf(login('Out', 'claude', [], { info: null }), [chat('x', 'running')], now)).toMatchObject({
    plan: 'Not signed in',
    signedIn: false,
    working: 'None',
  })
  const key = login('Main', 'claude', [], { kind: 'key', budget: 50, spent: 19, info: null })
  expect(lineOf(key, [chat(key.id, 'running')], now)).toEqual({
    plan: 'Up to $50 a month',
    email: '',
    bars: 4,
    left: '$31',
    low: false,
    resets: 'resets 1 January',
    week: '–',
    working: '1 task',
    signedIn: true,
  })
  expect(workingOn(work, chats)).toBe(2)
})

test('what is left is low at 10% or less, or when it runs out before it resets', () => {
  expect(isLow(login('A', 'claude', [session(95, 5)]), 'opus', now)).toBe(true)
  expect(isLow(login('B', 'claude', [session(50, 30)]), 'opus', now)).toBe(false)
  expect(isLow(login('C', 'claude', [session(88)]), 'opus', now)).toBe(true)
  expect(isLow(login('D', 'claude', [week(20)]), 'opus', now)).toBe(false)
})

test('a line says the email of the login, so that two accounts that are the same login are seen', () => {
  const work = login('Work', 'claude', [])
  const withEmail = { ...work, info: work.info ? { ...work.info, email: 'me@example.com' } : null }
  expect(lineOf(withEmail, [], now)).toMatchObject({ plan: 'Max plan', email: 'me@example.com' })
  expect(planAndEmail(lineOf(withEmail, [], now))).toBe('Max plan · me@example.com')
})

test('the logins that share the folder of the terminal are those Vecdo offers to keep as they are', () => {
  const terminal = login('Terminal', 'claude', [])
  const own = login('Own', 'claude', [], { home: '/vecdo/accounts/own' })
  const antigravity = login('One', 'antigravity', [])
  const key = login('Key', 'claude', [], { kind: 'key', home: '/vecdo/accounts/key' })
  expect(sharedLogins([terminal, own, antigravity, key]).map(({ label }) => label)).toEqual(['Terminal'])
})

test('a row in Settings says what is left of the week and when it starts again, also for a week that has passed', () => {
  expect(weekOf(login('Work', 'claude', [session(88), week(46)]), now)).toEqual({
    ...{ left: 54, low: false },
    resets: 'resets Wed 3:00 pm',
  })
  expect(weekOf(login('Busy', 'claude', [week(95)]), now)).toMatchObject({ left: 5, low: true })
  const passed: LimitWindow = { ...week(100), resetsAt: now - MINUTE }
  expect(weekOf(login('New week', 'claude', [passed]), now)).toEqual({ left: 100, low: false, resets: '' })
  expect(weekOf(login('Only a session', 'claude', [session(10)]), now)).toBeNull()
  expect(weekOf(login('Key', 'claude', [], { kind: 'key', budget: 5, info: null }), now)).toBeNull()
})

test('the account picker says when the limit with the least left resets: a time today, a day and a time later', () => {
  // The five hours are fuller than the week, so they run out first, at 4:10 pm today.
  expect(resetOf(login('Work', 'claude', [session(88), week(46)]), 'opus', now)).toBe('4:10 pm')
  // The week is fuller: it resets on Wednesday.
  expect(resetOf(login('Busy', 'claude', [session(10), week(81)]), 'opus', now)).toBe('Wed 3:00 pm')
  // Both used up: the account works again only when the later one has reset.
  expect(resetOf(login('Out', 'claude', [session(100), week(100)]), 'opus', now)).toBe('Wed 3:00 pm')
  // A limit of another model does not count, and one that has passed is whole again.
  const fable: LimitWindow = { ...week(90), model: 'Fable' }
  const passed: LimitWindow = { ...session(100), resetsAt: now - MINUTE }
  expect(resetOf(login('Other model', 'claude', [session(20), fable, passed]), 'opus', now)).toBe('4:10 pm')
  expect(resetOf(login('Other model', 'claude', [session(20), fable]), 'claude-fable-5-2', now)).toBe('Wed 3:00 pm')
  // Nothing used, or no time from the CLI: a dash.
  expect(resetOf(login('Fresh', 'antigravity', [session(0), week(0)]), 'gemini', now)).toBe('—')
  expect(resetOf(login('No time', 'codex', [{ ...session(30), resetsAt: null }]), 'gpt', now)).toBe('—')
  expect(resetOf(login('No limits', 'codex', []), 'gpt', now)).toBe('—')
  // A login that cannot be used says why instead.
  const out = login('Signed out', 'claude', [session(10)])
  expect(resetOf({ ...out, info: out.info && { ...out.info, signedIn: false } }, 'opus', now)).toBeNull()
  const other = login('Someone else', 'claude', [session(10)], { email: 'me@example.com' })
  expect(resetOf({ ...other, info: other.info && { ...other.info, email: 'you@example.com' } }, 'opus', now)).toBeNull()
  // A key starts its budget again on the first of the next month, once some of it is spent.
  const key = login('Key', 'claude', [], { kind: 'key', budget: 20, spent: 4, info: null })
  expect(resetOf(key, 'opus', now)).toBe('Jan 1')
  expect(resetOf({ ...key, spent: 0 }, 'opus', now)).toBe('—')
})

test('a new login is offered the sign-in to servers like Figma, unless its CLI cannot use them or it is signed in', () => {
  const server = (name: string, status: McpServer['status'], logins: McpLogin[]): McpServer => ({
    ...{ id: name, name, command: null, url: `https://${name}.example/mcp`, headers: [], env: [] },
    ...{ trusted: false, folders: [], error: null, createdAt: 0, tools: [], status, logins },
  })
  const login = (accountId: string, state: McpLogin['state']): McpLogin => ({ accountId, state, checkedAt: null })
  const servers = [
    server('figma', 'direct', [login('old', 'signedIn'), login('new', 'unknown'), login('studio', 'unsupported')]),
    server('notes', 'connected', []),
  ]
  expect(signInsToOffer(servers, 'new').map(({ name }) => name)).toEqual(['figma'])
  // Antigravity, which Figma does not let in, and a login that is signed in already, are offered nothing.
  expect(signInsToOffer(servers, 'studio')).toEqual([])
  expect(signInsToOffer(servers, 'old')).toEqual([])
  // An API key is not a login of a server at all.
  expect(signInsToOffer(servers, 'key')).toEqual([])
})

/** A login whose CLI last said its limits this many minutes ago, `null` when it never did. */
const said = (limits: LimitWindow[], minutes: number | null) => {
  const account = login('Saya', 'claude', limits, { checkedAt: now })
  if (account.info) account.info.limitsAt = minutes === null ? null : now - minutes * MINUTE
  return account
}

test('what nobody knows is never 100%: the line says what it was and when', () => {
  expect(lineOf(said([], null), [], now)).toMatchObject({
    left: 'Not sure',
    resets: 'Not checked yet',
    bars: 0,
    unsure: true,
  })
  // Two hours without the internet.
  expect(lineOf(said([week(66)], 120), [], now)).toMatchObject({ left: 'Not sure', resets: '34% 2h ago', week: '34%' })
  // It has reset a minute ago, and nobody has asked since.
  const passed = said([session(66, -1), week(20)], 5)
  expect(lineOf(passed, [], now)).toMatchObject({ left: 'Not sure', resets: '34% 5m ago', week: '80%' })
  expect(lineOf(said([week(66)], 5), [], now).unsure).toBeUndefined()
  expect(checkedText([said([week(66)], 0)], now)).toBe('Checked just now')
  expect(checkedText([said([week(66)], 0), said([], null)], now)).toBe('Saya could not be checked')
  expect(checkedText([said([week(66)], 3)], now)).toBe('Saya could not be checked')
  expect(checkedText([], now)).toBe('')
})

test('a line says that its account is paused, or from when', () => {
  const account = said([week(66)], 1)
  expect(lineOf({ ...account, pause: { from: now - 1, until: null } }, [], now)).toMatchObject({ paused: '' })
  const later = lineOf({ ...account, pause: { from: new Date(2026, 11, 23).getTime(), until: null } }, [], now)
  expect(later.paused).toBeUndefined()
  expect(planAndEmail(later)).toBe('Pauses Dec 23 · Max plan')
  expect(dayStart('2026-12-23', now)).toBe(new Date(2026, 11, 23).getTime())
  expect(dayStart('2026-12-06', now)).toBeNull()
  expect(dayStart('', now)).toBeNull()
})
