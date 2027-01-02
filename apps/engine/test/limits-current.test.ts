import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type Account,
  type AccountInfo,
  carefulLeft,
  type LimitsProblem,
  type LimitWindow,
  leftNow,
  leftWithAge,
  limitsProblemWords,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter, limitsIn, UsageMeter, UsageRefusal } from '../src/adapters/claude.ts'
import { codexLimitsIn } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { limitsProblemOf } from '../src/adapters/failures.ts'
import { startEngine } from '../src/engine.ts'
import { LimitWatch } from '../src/limit-watch.ts'
import { Store, withKnownLimits } from '../src/store.ts'
import { closedFor } from '../src/vecdo-bot-rules.ts'
import { addAccount, collect, connect, ended, newChat, temporaryFolder } from './helpers.ts'

// What an account has left is the figure of now, or says how old it is and why: 429 of Anthropic for the question how much
// is left made Vecdo show the same figure for an hour and more, without a word (2026-12-30 to 2027-01-01).

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.parse('2027-01-01T10:00:00Z')

const week = (usedPercent: number, more: Partial<LimitWindow> = {}): LimitWindow => ({
  ...{ period: 'week', model: null, usedPercent, resetsAt: NOW + 2 * DAY, minutes: 10_080 },
  ...more,
})
const info = (limits: LimitWindow[], limitsAt: number | null, more: Partial<AccountInfo> = {}): AccountInfo => ({
  ...{ signedIn: true, email: 'me@example.com', plan: 'Ultra', models: [], limits, limitsAt },
  ...more,
})
const login = (of: AccountInfo): Account =>
  ({
    id: 'a',
    family: 'claude',
    kind: 'login',
    label: 'One',
    email: null,
    removedAt: null,
    checkedAt: NOW,
    info: of,
  }) as Account
const busy: LimitsProblem = { why: 'busy', since: NOW, retryAt: NOW + 5 * MINUTE }

/** An engine with the pretended CLI of Claude and an account of which 73% is used. */
async function setup() {
  const folder = temporaryFolder()
  const home = join(folder, 'claude-73')
  mkdirSync(home)
  const dataDir = join(folder, 'data')
  const claude = new ClaudeAdapter({
    guard: (words) => words,
    historyDir: join(dataDir, 'history'),
    linkDir: join(dataDir, 'links'),
    checkDir: join(dataDir, 'cli'),
    tmpDir: join(dataDir, 'claude-tmp'),
    command: [process.execPath, fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))],
  })
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, codex: echo, antigravity: echo, claude })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const id = await addAccount(client, 'claude', 'One', home)
  const asked = () =>
    existsSync(join(home, 'usage-asked')) ? readFileSync(join(home, 'usage-asked'), 'utf8').length : 0
  return { client, home, id, asked, check: () => client.request('account.check', { id }) }
}

test('a check that works while Anthropic refuses to say what is left keeps the figure with its time, says why, and asks no more until it may', async () => {
  const { home, asked, check } = await setup()
  const before = await check()
  expect(before.info).toMatchObject({ limits: [{ usedPercent: 73 }] })
  expect(before.info?.limitsProblem).toBeUndefined()
  const times = asked()

  writeFileSync(join(home, 'usage-busy'), '')
  const refused = await check()
  expect(refused.checkedAt).toBeGreaterThanOrEqual(before.checkedAt ?? 0)
  expect(refused.info).toMatchObject({ limitsAt: before.info?.limitsAt, limits: [{ usedPercent: 73 }] })
  const problem = refused.info?.limitsProblem
  expect(problem?.why).toBe('busy')
  expect((problem?.retryAt ?? 0) - (problem?.since ?? 0)).toBe(5 * MINUTE)
  expect(asked()).toBe(times + 1)

  // Whoever wants to know it meanwhile, also by hand: the login is checked, and Anthropic is left alone.
  const again = await check()
  expect(again.info).toMatchObject({ signedIn: true, limitsProblem: problem })
  expect(again.info?.models.length).toBeGreaterThan(0)
  expect(asked()).toBe(times + 1)

  // Its time is over, and it answers again.
  rmSync(join(home, 'usage-busy'))
  const clock = vi.spyOn(Date, 'now').mockReturnValue((problem?.retryAt ?? 0) + 1)
  onTestFinished(() => clock.mockRestore())
  const after = await check()
  expect(asked()).toBe(times + 2)
  expect(after.info?.limitsAt).toBe((problem?.retryAt ?? 0) + 1)
  expect(after.info?.limitsProblem).toBeUndefined()
}, 60_000)

test('an agent that works renews what is left from the answers that it gets, and a message in its conversation asks Anthropic nothing', async () => {
  const { client, home, id, asked, check } = await setup()
  await check()
  writeFileSync(join(home, 'usage-busy'), '')
  const old = await check()
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const say = async (text: string, turns: number) => {
    await client.request('turn.start', { id: crypto.randomUUID(), chatId: chat.id, accountId: id, model: 'opus', text })
    await ended(events, turns)
  }
  const times = asked()
  await say('heard 76.4', 1)
  const now = async () => (await client.request('account.list', {})).find((one) => one.id === id) as Account
  const heard = await now()
  expect(heard.info?.limits).toMatchObject([{ usedPercent: 76.4 }])
  expect(heard.info?.limitsAt).toBe(old.info?.limitsAt)
  expect(leftNow(heard, 'opus')).toMatchObject({ sure: true, at: heard.info?.limits[0]?.at })
  await say('heard 77', 2)
  expect((await now()).info?.limits).toMatchObject([{ usedPercent: 77 }])
  // Neither the cost of the conversation before nor the end of a turn asked for it.
  expect(asked()).toBe(times)
}, 60_000)

test('what Claude Code passes on of an answer are the week and the five hours, never a limit of one model', () => {
  const resetsAt = 1_799_057_546
  const line = (unifiedWindows: unknown) =>
    JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows } })
  // As 2.1.358 said it to a pretended Anthropic on 2027-01-01.
  const said = {
    five_hour: { utilization: 0.11, resetsAt, status: 'allowed' },
    seven_day: { utilization: 0.733, resetsAt, status: 'allowed' },
    seven_day_overage_included: { utilization: 0.66, resetsAt, status: 'allowed' },
  }
  expect(limitsIn(line(said))).toEqual([
    { period: 'session', usedPercent: 11, resetsAt: resetsAt * 1_000 },
    { period: 'week', usedPercent: 73.3, resetsAt: resetsAt * 1_000 },
  ])
  // An older CLI, and what is no number.
  for (const none of [
    undefined,
    null,
    {},
    { seven_day: { utilization: '73', resetsAt } },
    { seven_day: { utilization: 1 } },
  ])
    expect(limitsIn(line(none))).toEqual([])
})

test('the cost of a conversation is read from the words of Claude Code, also above a thousand dollars', () => {
  const answer = (text: string) =>
    JSON.stringify({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'cost', response: { text } },
    })
  const result = JSON.stringify({ type: 'result', total_cost_usd: 1_234.66, usage: {} })
  const meter = new UsageMeter(false)
  meter.read(answer('Estimated cost:        $1,234.56\nTotal duration (API):  0s'))
  expect(meter.read(result)).toMatchObject([{ usd: expect.closeTo(0.1, 5) }])
  // Words that it does not know say nothing, and never that it cost all of it.
  const other = new UsageMeter(false)
  other.read(answer('It was cheap'))
  expect(other.read(result)).toMatchObject([{ usd: null }])
})

test('codex: the limits that it says while it works, but not those of another limit of its own', () => {
  const primary = { usedPercent: 41, windowDurationMins: 300, resetsAt: 1_799_057_546 }
  const update = (rateLimits: unknown) => ({ method: 'account/rateLimits/updated', params: { rateLimits } })
  const said = [{ period: 'session', usedPercent: 41, resetsAt: 1_799_057_546_000 }]
  expect(codexLimitsIn(update({ limitId: 'codex', primary, secondary: null }))).toEqual(said)
  expect(codexLimitsIn(update({ limitId: 'codex_other', primary }))).toEqual([])
  expect(codexLimitsIn(update({ limitId: 'codex', primary: { usedPercent: 41 } }))).toEqual([])
  expect(codexLimitsIn({ method: 'turn/completed', params: {} })).toEqual([])
})

test('why Claude Code has no limits is read from what it says for finding mistakes, and only that', () => {
  const at = '2027-01-01T10:11:26.797Z'
  const of = (lines: string[], late = false) => {
    const refusal = new UsageRefusal()
    // In pieces, as they come.
    const all = lines.map((line) => `${line}\n`).join('')
    refusal.read(all.slice(0, 30))
    refusal.read(all.slice(30))
    return { ...refusal.problem(late, NOW), words: refusal.words }
  }
  const failed = (why: string) => `${at} [ERROR] Failed to load usage data: ${why}`
  expect(
    of([
      `${at} [DEBUG] fetchUtilization: 429 remembered for this bearer; not asking again for 1200s`,
      failed('Request failed with status code 429'),
      'Something for people',
    ]),
  ).toEqual({ why: 'busy', since: NOW, retryAt: NOW + 20 * MINUTE, words: 'Something for people\n' })
  // Without how long: five minutes. Never longer than an hour.
  expect(of([failed('Request failed with status code 429')]).retryAt).toBe(NOW + 5 * MINUTE)
  const day = `${at} [DEBUG] fetchUtilization: 429 remembered for this bearer; not asking again for 86400s`
  expect(of([day]).retryAt).toBe(NOW + HOUR)
  expect(of([failed('Request failed with status code 401')])).toMatchObject({ why: 'signIn', retryAt: null })
  expect(of([`${at} [ERROR] "AxiosError: [url=/api/oauth/usage,status=500,body=x] AxiosError"`]).why).toBe('provider')
  expect(of([failed('getaddrinfo ENOTFOUND api.anthropic.com')]).why).toBe('offline')
  expect(of([], true).why).toBe('slow')
  // The status of another question says nothing of this one.
  expect(of([`${at} [ERROR] Failed to fetch org fast mode status: Request failed with status code 429`]).why).toBe(
    'unknown',
  )
  expect(limitsProblemOf({ text: 'something odd' }, NOW)).toEqual({ why: 'unknown', since: NOW, retryAt: null })
})

test('what an agent hears is kept in the history, and never counts when it may be of someone else', () => {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const now = Date.now()
  // A check is noted when it comes, by the clock, so that is the one of the test too: on a slow computer the first one
  // was noted two milliseconds late, after what an agent hears below at `now + 1`.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now - HOUR)
  onTestFinished(() => clock.mockRestore())
  const resetsAt = now + 2 * DAY
  store.addAccount({ id: 'a', family: 'claude', label: 'One', home: null })
  const said = (usedPercent: number, at = resetsAt) => [{ period: 'week' as const, usedPercent, resetsAt: at }]
  const history = () => store.limitHistory('a').map(({ at, usedPercent }) => ({ after: at - now, usedPercent }))
  // Before a check named the limits, nothing is known of whose they are.
  expect(store.sayLimits('a', said(50), now)).toBe(true)
  expect(store.getAccount('a').info).toBeNull()

  store.saveAccountInfo('a', info([week(73, { resetsAt })], now - HOUR))
  expect(store.sayLimits('a', said(76.4), now + 1)).toBe(true)
  expect(store.getAccount('a').info?.limits).toMatchObject([{ usedPercent: 76.4, at: now + 1 }])
  // The same again within seconds tells nobody anything.
  store.sayLimits('a', said(76.4), now + 2)
  expect(store.getAccount('a').info?.limits).toMatchObject([{ at: now + 1 }])
  const kept = [
    { after: -HOUR, usedPercent: 73 },
    { after: 1, usedPercent: 76.4 },
  ]
  expect(history()).toEqual(kept)
  // A check whose answer is older than that takes nothing back, in the history neither.
  clock.mockReturnValue(now + 3)
  store.saveAccountInfo('a', info([week(75, { resetsAt })], now))
  expect(history()).toEqual(kept)
  // It resets at another time, so it may be another login: a check has to look.
  expect(store.sayLimits('a', said(5, resetsAt + DAY), now + 4)).toBe(false)
  expect(store.getAccount('a').info?.limits).toMatchObject([{ usedPercent: 76.4 }])

  store.limitsUnsaid('a', busy)
  store.limitsUnsaid('a', { ...busy, why: 'offline', since: NOW + HOUR })
  expect(store.getAccount('a').info).toMatchObject({
    limitsProblem: { why: 'offline', since: NOW },
    limits: [{ usedPercent: 76.4 }],
  })
})

test('what was in the way stays with the time since when, until a check brings the limits again', () => {
  const before = info([week(73)], NOW - HOUR, { limitsProblem: { ...busy, since: NOW - 40 * MINUTE } })
  const refused = withKnownLimits(info([], null, { limitsProblem: busy }), before, null, NOW)
  expect(refused).toMatchObject({
    limitsAt: NOW - HOUR,
    limitsProblem: { since: NOW - 40 * MINUTE, retryAt: busy.retryAt },
  })
  // Not asked for, as long as it has to be left alone.
  expect(withKnownLimits(info([], null), before, null, NOW).limitsProblem).toEqual(before.limitsProblem)
  expect(withKnownLimits(info([week(76)], NOW), before, null, NOW).limitsProblem).toBeUndefined()
})

test('an answer that Claude Code gives again does not take back what an agent heard since', () => {
  const before = info([week(76, { at: NOW - 20_000 })], NOW - HOUR)
  expect(withKnownLimits(info([week(75)], NOW), before, null, NOW).limits).toEqual(before.limits)
  // Longer ago, or in a new week, the check counts.
  expect(
    withKnownLimits(info([week(75)], NOW), info([week(76, { at: NOW - 2 * MINUTE })], 0), null, NOW).limits,
  ).toEqual([week(75)])
  const fresh = week(1, { resetsAt: NOW + 7 * DAY })
  expect(withKnownLimits(info([fresh], NOW), before, null, NOW).limits).toEqual([fresh])
})

test('each limit is as old as it is: an agent renews the week, and not the week of one model', () => {
  const limits = [week(76, { at: NOW - MINUTE }), week(80, { model: 'Fable' })]
  const account = login(info(limits, NOW - HOUR))
  expect(leftNow(account, 'opus', NOW)).toMatchObject({ left: 24, sure: true, at: NOW - MINUTE, careful: 24 })
  expect(leftNow(account, 'fable', NOW)).toMatchObject({ left: 20, sure: false, at: NOW - HOUR })
  expect(leftWithAge(leftNow(account, 'opus', NOW), NOW)).toBe('24% left')
  expect(leftWithAge(leftNow(account, 'fable', NOW), NOW)).toBe('20% left 1h ago, not known since')
})

test('what Vecdo decides by only gets less while a figure is old, and a reset gives it back', () => {
  const at = (ago: number) => carefulLeft(info([week(73)], NOW - ago), 'opus', NOW)
  expect(at(30 * MINUTE)).toBe(27)
  expect(at(HOUR)).toBeLessThan(at(31 * MINUTE))
  expect(at(HOUR)).toBe(22)
  expect(at(DAY)).toBe(0)
  expect(carefulLeft(info([week(73, { resetsAt: NOW - MINUTE })], NOW - DAY), 'opus', NOW)).toBe(100)
  // But what is told of it then is still what it was, never that all is left.
  expect(leftNow(login(info([week(73, { resetsAt: NOW - MINUTE })], NOW - DAY)), 'opus', NOW)).toMatchObject({
    left: 27,
    sure: false,
  })
})

test('an old figure closes an account for Vecdo Bot before what is kept for the user may be gone, and says how old it is', () => {
  const rules = { logins: ['a'], keep: 25 }
  const closed = (ago: number) => closedFor(login(info([week(73)], NOW - ago)), 'opus', rules, NOW)
  expect(closed(10 * MINUTE)).toBeNull()
  expect(closed(HOUR)).toBe(
    'had 27% left 1h ago, not known since, so maybe less than the 25% that are kept for the owner',
  )
  expect(closedFor(login(info([week(73)], NOW - HOUR)), 'opus', { ...rules, keep: 0 }, NOW)).toBeNull()
})

test('of an account that rested nobody asked, so its age alone closes it only once a check brought nothing new', () => {
  const rested = { ...login(info([week(73)], NOW - 12 * HOUR)), checkedAt: NOW - 12 * HOUR }
  const rules = { logins: ['a'], keep: 25 }
  // Still told as old, and never as what is left now.
  expect(leftNow(rested, 'opus', NOW)).toMatchObject({ left: 27, sure: false, careful: 27 })
  expect(closedFor(rested, 'opus', rules, NOW)).toBeNull()
  expect(closedFor({ ...rested, checkedAt: NOW - MINUTE }, 'opus', rules, NOW)).toContain('maybe less than the 25%')
  const refused = info([week(73)], NOW - 12 * HOUR, { limitsProblem: busy })
  expect(closedFor({ ...rested, info: refused }, 'opus', rules, NOW)).toContain('maybe less than the 25%')
})

test('a provider that wants to be left alone is asked again right after that, not before', async () => {
  let now = 0
  const asked: number[] = []
  const problem = { why: 'busy' as const, since: 0, retryAt: 20 * MINUTE }
  const account = { ...login(info([week(73, { resetsAt: 999 * HOUR })], null)), checkedAt: 0 } as Account
  const watch = new LimitWatch(
    () => [account],
    async () => {
      asked.push(now)
      return { ...account, checkedAt: now, info: info([], null, { limitsProblem: problem }) }
    },
    { now: () => now, tickMs: 2 ** 30 },
  )
  onTestFinished(() => watch.close())
  for (; now <= 21 * MINUTE; now += MINUTE / 2) await watch.tick()
  expect(asked).toEqual([MINUTE, 20 * MINUTE, 21 * MINUTE])
})

test('the user reads why what is left is not known, with the time of the next question', () => {
  const words = (problem: LimitsProblem | null) =>
    limitsProblemWords(login(info([], null, { limitsProblem: problem })), NOW)
  expect(words(busy)).toMatch(
    /^Anthropic was asked too often how much is left\. Vecdo asks again at \d{1,2}:\d{2} [ap]m\.$/,
  )
  expect(words({ ...busy, retryAt: NOW - 1 })).toContain('asks again soon')
  expect(words({ why: 'offline', since: NOW, retryAt: null })).toContain('could not be reached')
  expect(words(null)).toBeNull()
})
