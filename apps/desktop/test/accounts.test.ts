import type { Account, Chat, Family, LimitWindow, McpLogin, McpServer } from '@vecdo/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import {
  checkedText,
  goOnWithout,
  groupsOf,
  isLow,
  lineOf,
  nextChange,
  pauseDraft,
  pauseOfDraft,
  pauseTitle,
  planAndEmail,
  resetOf,
  resetWords,
  sharedLogins,
  signInsToOffer,
  tasksWords,
  timeOfFields,
  weekOf,
  workingOn,
} from '../src/renderer/accounts/plan.ts'

afterEach(() => vi.restoreAllMocks())

const MINUTE = 60_000
const now = new Date(2026, 11, 6, 15, 0).getTime()

const model = (id: string) => ({ id, name: id, isDefault: id === 'opus', efforts: [], defaultEffort: null })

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

test('a line says what is left now and this week, when it resets, and how the tasks stand that it has', () => {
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
    tasks: [
      { is: 'works', of: 1 },
      { is: 'needs', of: 1 },
    ],
    signedIn: true,
  })
  const client = login('Client', 'claude', [])
  expect(lineOf(client, [], now)).toMatchObject({
    bars: 5,
    left: '100%',
    low: false,
    resets: '',
    week: '–',
    tasks: [],
  })
  expect(lineOf(login('Out', 'claude', [], { info: null }), [chat('x', 'running')], now)).toMatchObject({
    plan: 'Not signed in',
    signedIn: false,
    tasks: [],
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
    tasks: [{ is: 'works', of: 1 }],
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
    ...{ left: 54, low: false, old: null },
    resets: 'resets Wed 3:00 pm',
  })
  // Said hours ago, it is what was left then and no alarm.
  expect(weekOf(said([week(95)], 120), now)).toMatchObject({ left: 5, low: false, old: '2h ago' })
  expect(weekOf(login('Busy', 'claude', [week(95)]), now)).toMatchObject({ left: 5, low: true })
  const passed: LimitWindow = { ...week(100), resetsAt: now - MINUTE }
  expect(weekOf(login('New week', 'claude', [passed]), now)).toMatchObject({ left: 100, low: false, resets: '' })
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
    left: '–',
    resets: 'Not known yet',
    bars: 0,
    unsure: true,
  })
  // Two hours without the internet.
  expect(lineOf(said([week(66)], 120), [], now)).toMatchObject({
    left: '34%',
    resets: '2h ago',
    unsure: true,
    week: '34%',
  })
  // It has reset a minute ago, and nobody has asked since.
  const passed = said([session(66, -1), week(20)], 5)
  expect(lineOf(passed, [], now)).toMatchObject({ left: '34%', resets: '5m ago', unsure: true, week: '80%' })
  expect(lineOf(said([week(66)], 5), [], now).unsure).toBeUndefined()
  expect(checkedText([said([week(66)], 0)], now)).toBe('Checked just now')
  expect(checkedText([said([week(66)], 0), said([], null)], now)).toBe('Saya could not be checked')
  expect(checkedText([said([week(66)], 3)], now)).toBe('Saya could not be checked')
  expect(checkedText([], now)).toBe('')
  // The provider wants to be left alone until then: why, and when something new may come.
  const busy = said([week(73)], 42)
  if (busy.info) busy.info.limitsProblem = { why: 'busy', since: now, retryAt: now + 5 * MINUTE }
  expect(lineOf(busy, [], now)).toMatchObject({ left: '27%', resets: '42m ago', low: false })
  expect(lineOf(busy, [], now).why).toMatch(/^Anthropic was asked too often how much is left\. Vecdo asks again at /)
  expect(checkedText([busy], now)).toMatch(/^Saya could not be checked · again \d/)
  // An agent heard it a moment ago, though the check before could not.
  const heard = said([{ ...week(76), at: now - MINUTE }], 42)
  expect(lineOf(heard, [], now).unsure).toBeUndefined()
  expect(checkedText([{ ...heard, checkedAt: now - 2 * MINUTE }], now)).toBe('Checked 1m ago')
})

test('an account that nobody has asked yet is not called signed out, and can be signed in to', () => {
  const unasked = { ...login('New', 'claude', []), info: null, checkedAt: null }
  expect(lineOf(unasked, [], now)).toMatchObject({ plan: 'Not checked yet', signedIn: false })
  expect(lineOf({ ...unasked, checkedAt: now }, [], now)).toMatchObject({ plan: 'Not signed in', signedIn: false })
})

test('the percent of a line and the time of its reset are of the same limit', () => {
  // The week of a model that the line is not about is nearly used up, and resets at another time.
  const other: LimitWindow = { ...week(95), model: 'Nothing that it has', resetsAt: now + 50 * MINUTE }
  const line = lineOf(said([week(40), other], 0), [], now)
  expect(line).toMatchObject({ left: '60%', resets: lineOf(said([week(40)], 0), [], now).resets })
})

test('what an API key shows is the same, whatever became of the limits of the accounts', () => {
  const key = login('Key', 'claude', [], { kind: 'key', budget: 200, spent: 3.97 })
  const info = key.info && { ...key.info, limitsProblem: { why: 'busy' as const, since: now, retryAt: now + MINUTE } }
  const line = lineOf(key, [], now)
  expect(line).toMatchObject({ left: '$196.03' })
  expect(line.unsure).toBeUndefined()
  expect(lineOf({ ...key, info }, [], now)).toEqual(line)
})

test('a line says beside the name that its account is paused or from when, and still what is left', () => {
  const account = said([session(80), week(20)], 0)
  const free = lineOf(account, [], now)
  expect(free.pause).toBeUndefined()
  const paused = lineOf({ ...account, pause: { from: now - 1, until: null } }, [], now)
  expect(paused).toEqual({ ...free, pause: { words: 'Paused', now: true } })
  expect(paused).toMatchObject({ left: '20%', week: '80%' })
  const from = new Date(2026, 11, 9, 8, 45).getTime()
  expect(lineOf({ ...account, pause: { from, until: null, stop: true } }, [], now)).toEqual({
    ...free,
    pause: { words: 'Pauses Wed 8:45 am', now: false },
  })
  // When the page has to look at the time again.
  const pausing = { ...account, pause: { from, until: from + MINUTE } }
  expect(nextChange([account, pausing, { ...account, pause: { from: from + 1, until: null } }], now)).toBe(from)
  expect(nextChange([pausing], from)).toBe(from + MINUTE)
  expect(nextChange([account, pausing], from + MINUTE)).toBeNull()
  // A login that is signed out says it too: it can be resumed, and signed in to again.
  const out = { ...account, info: null, pause: { from: now - 1, until: null } }
  expect(lineOf(out, [], now)).toMatchObject({ signedIn: false, pause: { words: 'Paused' } })
})

test('who points at a pause reads what it means, and what becomes of the tasks', () => {
  const account = said([week(20)], 0)
  const title = (pause: Account['pause'], moves = true) => pauseTitle({ ...account, pause: pause ?? null }, moves, now)
  const from = now + MINUTE
  expect(title(null)).toBe('')
  expect(title({ from: now - 1, until: null })).toBe('Vecdo does not choose it by itself. You still can.')
  expect(title({ from: now - 1, until: now + 60 * MINUTE })).toContain('You still can. Until 4:00 pm.')
  expect(title({ from, until: null, stop: true })).toBe(
    'Its agents stop then, and their tasks go on with another account.',
  )
  expect(title({ from, until: null, stop: true }, false)).toBe(
    'Its agents stop then, and their tasks wait for Continue.',
  )
  expect(title({ from, until: null, stop: false })).toBe('What works on it finishes then, and only you can choose it.')
})

test('the tasks of an account go on without it only where another login can do their work', () => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const account = said([week(20)], 0)
  const other = login('YEC', 'claude', [week(50)])
  const work = { status: 'running', lastTurn: { accountId: account.id, model: 'opus' } } as unknown as Chat
  expect(goOnWithout(account, [account, other], [work], true)).toBe(true)
  expect(goOnWithout(account, [account, other], [], true)).toBe(true)
  // The switch of accounts is off, or no other login has something left, can be used, is of this agent or has the model.
  expect(goOnWithout(account, [account, other], [work], false)).toBe(false)
  const paused = { ...other, pause: { from: now - 1, until: null } }
  for (const none of [[], [login('YEC', 'claude', [week(100)])], [paused], [login('Work', 'codex', [])]])
    expect(goOnWithout(account, [account, ...none], [work], true)).toBe(false)
  const fable = { status: 'waiting', lastTurn: { accountId: account.id, model: 'fable' } } as unknown as Chat
  const both = { ...account, info: account.info && { ...account.info, models: ['opus', 'fable'].map(model) } }
  expect(goOnWithout(both, [both, other], [work, fable], true)).toBe(false)
})

test('a pause is chosen shortly before the week resets, now, or at a date and time of this computer', () => {
  const account = said([session(40), week(66)], 0)
  const before = now + 3 * 24 * 60 * MINUTE - 15 * MINUTE
  const draft = pauseDraft(account, now)
  expect(draft).toEqual({ when: 'reset', day: '2026-12-09', time: '14:45', stop: null })
  expect(pauseOfDraft(draft, account, now)).toEqual({
    pause: { from: before, until: null, beforeReset: 15 * MINUTE, stop: true },
    passed: false,
  })
  expect(resetWords(account, now)).toBe('15 minutes before, and moves with the reset')
  // What works on it finishes when it is paused now, unless the user wants it stopped.
  expect(pauseOfDraft({ ...draft, when: 'now' }, account, now).pause).toEqual({ from: now, until: null, stop: false })
  expect(pauseOfDraft({ ...draft, when: 'now', stop: true }, account, now).pause).toMatchObject({ stop: true })

  const other = { ...draft, when: 'other' as const }
  expect(pauseOfDraft({ ...other, time: '16:00' }, account, now).pause).toEqual({
    ...{ from: new Date(2026, 11, 9, 16, 0).getTime(), until: null, stop: true },
  })
  // Only a time that has passed is said to have passed, not a field that is empty.
  const passed = { ...other, day: '2026-12-06', time: '14:59' }
  expect(pauseOfDraft(passed, account, now)).toEqual({ pause: null, passed: true })
  expect(pauseOfDraft({ ...other, day: '' }, account, now)).toEqual({ pause: null, passed: false })
  expect(timeOfFields({ day: '2026-12-09', time: '' })).toBeNull()

  // Without a known reset the dialog opens with "Now", and its fields with the next full hour.
  const unknown = login('New', 'claude', [])
  expect(pauseDraft(unknown, now)).toEqual({ when: 'now', day: '2026-12-06', time: '16:00', stop: null })
  expect(resetWords(unknown, now)).toBe('Its CLI has not said when that is')
  expect(pauseOfDraft(draft, unknown, now)).toEqual({ pause: null, passed: false })
  const soon = said([{ ...week(66), resetsAt: now + 10 * MINUTE }], 0)
  expect(pauseDraft(soon, now).when).toBe('now')
  expect(resetWords(soon, now)).toBe('It resets in less than 15 minutes')
  // A pause that is to come opens as it was chosen.
  const planned = { ...account, pause: { from: now + 30 * MINUTE, until: null, stop: false } }
  expect(pauseDraft(planned, now)).toEqual({ when: 'other', day: '2026-12-06', time: '15:30', stop: false })
  const moving = { ...account, pause: { from: before, until: null, beforeReset: 15 * MINUTE, stop: true } }
  expect(pauseDraft(moving, now)).toMatchObject({ when: 'reset', stop: true })
})

test('the dialog says in one line how many tasks work on the account and what becomes of them', () => {
  expect(tasksWords(0, true, true)).toBe('Nothing works on it now.')
  expect(tasksWords(0, false, false)).toBe('Nothing works on it now.')
  expect(tasksWords(1, true, true)).toBe('1 task now. It goes on with another account.')
  expect(tasksWords(2, true, true)).toBe('2 tasks now. They go on with another account.')
  expect(tasksWords(1, true, false)).toBe('1 task now. It stops and waits for Continue.')
  expect(tasksWords(2, true, false)).toBe('2 tasks now. They stop and wait for Continue.')
  expect(tasksWords(1, false, true)).toBe('1 task now. It finishes its work on this one.')
  expect(tasksWords(2, false, false)).toBe('2 tasks now. They finish their work on this one.')
})
