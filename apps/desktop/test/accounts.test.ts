import type { Account, Chat, Family, LimitWindow, McpLogin, McpServer } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  checkedText,
  groupsOf,
  isLow,
  lineOf,
  nextChange,
  pauseDraft,
  pauseOfDraft,
  planAndEmail,
  resetNote,
  resetOf,
  sharedLogins,
  signInsToOffer,
  timeOfFields,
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

test('a line says beside the name that its account is paused or from when, and still what is left', () => {
  const account = said([session(80), week(20)], 0)
  const free = lineOf(account, [], now)
  expect(free.pause).toBeUndefined()
  const paused = lineOf({ ...account, pause: { from: now - 1, until: null } }, [], now)
  expect(paused).toEqual({ ...free, pause: { words: 'Paused', now: true, note: '' } })
  expect(paused).toMatchObject({ left: '20%', week: '80%' })
  expect(lineOf({ ...account, pause: { from: now - 1, until: now + 60 * MINUTE } }, [], now).pause?.note).toBe(
    'Until 4:00 pm',
  )

  const from = new Date(2026, 11, 9, 8, 45).getTime()
  const later = (stop: boolean | undefined, working: number) =>
    lineOf(
      { ...account, pause: { from, until: null, stop } },
      Array.from({ length: working }, () => chat(account.id, 'running')),
      now,
    )
  expect(later(true, 0)).toEqual({
    ...free,
    pause: { words: 'Pauses Wed 8:45 am', now: false, note: 'Stops its agents then' },
  })
  expect(later(undefined, 1).pause?.note).toBe('Stops its agent then')
  expect(later(true, 3).pause?.note).toBe('Stops its 3 agents then')
  expect(later(false, 3).pause?.note).toBe('Its 3 agents finish then')
  // When the page has to look at the time again.
  const pausing = { ...account, pause: { from, until: from + MINUTE } }
  expect(nextChange([account, pausing, { ...account, pause: { from: from + 1, until: null } }], now)).toBe(from)
  expect(nextChange([pausing], from)).toBe(from + MINUTE)
  expect(nextChange([account, pausing], from + MINUTE)).toBeNull()
  // A login that is signed out says it too: it can be resumed, and signed in to again.
  const out = { ...account, info: null, pause: { from: now - 1, until: null } }
  expect(lineOf(out, [], now)).toMatchObject({ signedIn: false, pause: { words: 'Paused' } })
})

test('a pause is chosen shortly before the week resets, now, or at another time of this computer', () => {
  const account = said([session(40), week(66)], 0)
  const resets = now + 3 * 24 * 60 * MINUTE
  const before = resets - 15 * MINUTE
  const draft = pauseDraft(account, now)
  expect(draft).toEqual({ when: 'reset', day: '2026-12-09', time: '14:45', stop: null })
  expect(pauseOfDraft(draft, account, now)).toEqual({
    pause: { from: before, until: null, beforeReset: 15 * MINUTE, stop: true },
  })
  expect(resetNote(draft, account, now)).toEqual({
    text: 'This week resets Wed 3:00 pm, and the pause moves with it',
    late: false,
  })
  // What works on it finishes when it is paused now, unless the user wants it stopped.
  expect(pauseOfDraft({ ...draft, when: 'now' }, account, now)).toEqual({
    pause: { from: now, until: null, stop: false },
  })
  expect(pauseOfDraft({ ...draft, when: 'now', stop: true }, account, now)).toMatchObject({ pause: { stop: true } })

  const other = { ...draft, when: 'other' as const }
  expect(pauseOfDraft({ ...other, time: '16:00' }, account, now)).toEqual({
    pause: { from: new Date(2026, 11, 9, 16, 0).getTime(), until: null, stop: true },
  })
  expect(resetNote({ ...other, time: '16:00' }, account, now)).toMatchObject({ late: true })
  expect(resetNote({ ...other, time: '14:00' }, account, now)).toMatchObject({ late: false })
  expect(pauseOfDraft({ ...other, day: '2026-12-06', time: '14:59' }, account, now)).toEqual({
    problem: 'That time has passed already.',
  })
  expect(pauseOfDraft({ ...other, day: '' }, account, now)).toEqual({ problem: '' })
  expect(timeOfFields({ day: '2026-12-09', time: '' })).toBeNull()

  // Without a known reset there is only another time, and the dialog opens with the next full hour.
  const unknown = login('Key', 'claude', [])
  expect(pauseDraft(unknown, now)).toEqual({ when: 'other', day: '2026-12-06', time: '16:00', stop: null })
  expect(resetNote(pauseDraft(unknown, now), unknown, now)).toBeNull()
  expect(pauseOfDraft(draft, unknown, now)).toHaveProperty('problem')
  // A pause that is to come opens as it was chosen.
  const planned = { ...account, pause: { from: now + 30 * MINUTE, until: null, stop: false } }
  expect(pauseDraft(planned, now)).toEqual({ when: 'other', day: '2026-12-06', time: '15:30', stop: false })
  const moving = { ...account, pause: { from: before, until: null, beforeReset: 15 * MINUTE, stop: true } }
  expect(pauseDraft(moving, now)).toMatchObject({ when: 'reset', stop: true })
})
