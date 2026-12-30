import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Family, LimitWindow, Tokens } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter, UsageMeter } from '../src/adapters/claude.ts'
import { CodexAdapter, CodexTokens } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  columnOf,
  countUsage,
  covered,
  type UsageAccount,
  type UsageInput,
  type UsageTurn,
  workedMs,
} from '../src/usage.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// Settings › Usage: what agents did, from what the store has kept, and what the CLIs said they used.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NO_TOKENS: Tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }

const login = (id: string, family: Family = 'claude'): UsageAccount => ({ id, label: id, family, kind: 'login' })
const key = (id: string): UsageAccount => ({ id, label: id, family: 'claude', kind: 'key' })

function turn(changes: Partial<UsageTurn> = {}): UsageTurn {
  return {
    ...{ workspaceId: 'task', projectId: 'shop', accountId: 'main', model: 'opus' },
    ...{ createdAt: 0, endedAt: HOUR, waits: [], checks: 0, reviews: [] },
    ...changes,
  }
}

function input(changes: Partial<UsageInput>): UsageInput {
  return {
    ...{ edges: [0, 24 * HOUR], now: 48 * HOUR, only: null },
    accounts: new Map([login('main'), login('work'), login('codex', 'codex'), key('console')].map((a) => [a.id, a])),
    projects: new Map([
      ['shop', { name: 'shop-web', git: true, computer: false }],
      ['docs', { name: 'docs', git: false, computer: false }],
    ]),
    tasks: new Map([
      ['task', 'Coupon codes'],
      ['other', 'Dark mode'],
    ]),
    ...{ turns: [], decider: [], said: [], charged: [] },
    ...changes,
  }
}

test('a turn works for as long as it ran, without waiting for the user, the checks and its reviews', () => {
  const asked = { from: 10 * MINUTE, to: 25 * MINUTE }
  // Two questions at once count once.
  const together = { from: 20 * MINUTE, to: 30 * MINUTE }
  const review = { accountId: 'work', model: 'opus', from: 40 * MINUTE, to: 50 * MINUTE }
  const worked = turn({ waits: [asked, together], checks: 5 * MINUTE, reviews: [review] })
  expect(workedMs(worked, 0)).toBe(HOUR - 20 * MINUTE - 5 * MINUTE - 10 * MINUTE)
  // One that runs works until now, and a question that waits still holds it up.
  const running = turn({ endedAt: null, waits: [{ from: 30 * MINUTE, to: null }] })
  expect(workedMs(running, 40 * MINUTE)).toBe(30 * MINUTE)
  // A review that never answered takes nothing from the turn and counts for nobody.
  expect(workedMs(turn({ reviews: [{ ...review, to: null }] }), 0)).toBe(HOUR)
  expect(covered([{ from: -5, to: 5 }], 0, 10)).toBe(5)
})

test('everything counts in the column in which it began, and nothing outside the edges', () => {
  const edges = [0, 10, 20, 30]
  expect([-1, 0, 9, 10, 29, 30].map((at) => columnOf(edges, at))).toEqual([-1, 0, 0, 1, 2, -1])
  const usage = countUsage(
    input({
      edges: [0, 24 * HOUR, 48 * HOUR],
      turns: [turn({ createdAt: 23 * HOUR, endedAt: 25 * HOUR }), turn({ createdAt: 49 * HOUR, endedAt: 50 * HOUR })],
    }),
  )
  expect(usage.columns.map(({ seconds }) => seconds.claude)).toEqual([7200, undefined])
  expect(usage.total.turns).toBe(1)
})

test('logins are worth what their CLIs estimate, and keys cost what they were charged, once', () => {
  const place = { workspaceId: 'task', projectId: 'shop', model: 'opus', at: HOUR }
  const tokens = { input: 10, cacheRead: 1000, cacheWrite: 50, output: 20 }
  const usage = countUsage(
    input({
      turns: [turn(), turn({ accountId: 'console' }), turn({ accountId: 'codex', model: 'gpt-6.2-sol' })],
      said: [
        { ...place, accountId: 'main', tokens, usd: 2.5 },
        // The CLI of a key says its cost here too, but what the key was charged counts.
        { ...place, accountId: 'console', tokens, usd: 1.25 },
        // A CLI that says no price.
        { ...place, accountId: 'codex', model: 'gpt-6.2-sol', tokens, usd: null },
      ],
      charged: [{ ...place, accountId: 'console', usd: 1.5 }],
    }),
  )
  expect(usage.total.dollars).toEqual({ claude: 2.5, key: 1.5 })
  expect(usage.total.seconds).toEqual({ claude: 3600, key: 3600, codex: 3600 })
  expect(usage.total.tokens).toEqual({ input: 30, cacheRead: 3000, cacheWrite: 150, output: 60 })
  expect(usage.total.turns).toBe(3)
  expect(usage.accounts.map(({ accountId, amount }) => [accountId, amount.dollars])).toEqual([
    ['main', { claude: 2.5 }],
    ['console', { key: 1.5 }],
    ['codex', {}],
  ])
  expect(usage.models.map(({ family, model }) => `${family}:${model}`)).toEqual(['claude:opus', 'codex:gpt-6.2-sol'])
})

test('by project with its tasks, the most first, and only one account when asked', () => {
  const review = { accountId: 'work', model: 'fable', from: 10 * MINUTE, to: 20 * MINUTE }
  const work = [
    turn({ reviews: [review] }),
    turn({ workspaceId: 'other', endedAt: 2 * HOUR }),
    turn({ workspaceId: 'gone', projectId: 'docs', accountId: 'work', endedAt: 3 * HOUR }),
  ]
  const decider = [{ workspaceId: 'task', projectId: 'shop', accountId: 'work', model: 'opus', from: 0, to: MINUTE }]
  const usage = countUsage(input({ turns: work, decider }))
  expect(usage.projects.map(({ name, git, amount }) => [name, git, amount.seconds])).toEqual([
    ['shop-web', true, { claude: 3 * 3600 + 60 }],
    ['docs', false, { claude: 3 * 3600 }],
  ])
  const [shop] = usage.projects
  expect(shop?.tasks.map(({ title, accountIds }) => [title, accountIds])).toEqual([
    ['Dark mode', ['main']],
    // The reviewer and the Decider worked on it too, less than the account of the turn.
    ['Coupon codes', ['main', 'work']],
  ])
  expect(usage.projects[1]?.tasks[0]?.title).toBe('A task') // a task that was deleted
  expect(usage.reviews).toEqual({ count: 1, seconds: 600 })
  expect(usage.decider).toEqual({ count: 1, seconds: 60 })
  const own = countUsage(input({ turns: work, decider, only: 'work' }))
  expect(own.total.seconds).toEqual({ claude: 600 + 3 * 3600 + 60 })
  expect(own.total.turns).toBe(1)
  expect(own.accounts.map(({ accountId }) => accountId)).toEqual(['work'])
})

test('only what was done in some of the columns, like in two days of a month', () => {
  const days = [0, 24 * HOUR, 48 * HOUR, 72 * HOUR]
  const review = { accountId: 'work', model: 'fable', from: 25 * HOUR, to: 26 * HOUR }
  const turns = [
    turn({ endedAt: 2 * HOUR }),
    turn({ createdAt: 24 * HOUR, endedAt: 29 * HOUR, reviews: [review], workspaceId: 'other' }),
    turn({ createdAt: 50 * HOUR, endedAt: 53 * HOUR, projectId: 'docs', accountId: 'codex' }),
  ]
  const all = countUsage(input({ edges: days, turns }))
  const two = countUsage(input({ edges: days, turns, columns: [0, 2] }))
  // The columns keep their places, and the one that is not wanted is empty.
  expect(two.columns).toEqual([all.columns[0], expect.objectContaining({ seconds: {}, turns: 0 }), all.columns[2]])
  expect(two.total).toMatchObject({ seconds: { claude: 2 * 3600, codex: 3 * 3600 }, turns: 2 })
  expect(two.projects.map(({ name, tasks }) => [name, tasks.map(({ title }) => title)])).toEqual([
    ['docs', ['Coupon codes']],
    ['shop-web', ['Coupon codes']],
  ])
  expect(two.accounts.map(({ accountId }) => accountId)).toEqual(['codex', 'main'])
  // A review counts with its turn, in the column in which that began.
  expect([two.reviews.count, countUsage(input({ edges: days, turns, columns: [1] })).reviews.count]).toEqual([0, 1])
  expect(countUsage(input({ edges: days, turns, columns: [0, 1, 2] }))).toEqual(all)
})

test('claude: each answer says its tokens, and what was added to the cost of the conversation', () => {
  const result = (total: number) =>
    JSON.stringify({
      type: 'result',
      total_cost_usd: total,
      usage: { input_tokens: 3, cache_read_input_tokens: 500, cache_creation_input_tokens: 60, output_tokens: 90 },
    })
  const before = (total: number) =>
    JSON.stringify({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'cost', response: { session: { total_cost_usd: total } } },
    })
  const tokens = { input: 3, cacheRead: 500, cacheWrite: 60, output: 90 }
  // A conversation that goes on: from what it had cost before, which the CLI says when asked.
  const going = new UsageMeter(false)
  expect(going.read(before(4))).toEqual([])
  expect(going.read(before(9))).toEqual([]) // only the first answer is the start
  expect(going.read(result(4.5))).toEqual([{ type: 'usage', tokens, usd: 0.5 }])
  expect(going.read(result(4.75))[0]).toMatchObject({ usd: 0.25 })
  // A new one has cost nothing before.
  expect(new UsageMeter(true).read(result(1.5))[0]).toMatchObject({ usd: 1.5 })
  // Without its start the cost is not known, but the tokens are.
  expect(new UsageMeter(false).read(result(80))).toEqual([{ type: 'usage', tokens, usd: null }])
  expect(new UsageMeter(true).read('{"type":"assistant"}')).toEqual([])
})

test('codex: the tokens of the requests of a run, each once, without what came from the cache', () => {
  const update = (last: object, total: object) => ({
    method: 'thread/tokenUsage/updated',
    params: { tokenUsage: { last, total } },
  })
  const counts = new CodexTokens()
  expect(counts.any).toBe(false)
  // The conversation had used 5000 before, of which this run's first request is the last part.
  const first = { inputTokens: 900, cachedInputTokens: 800, outputTokens: 100 }
  counts.read(update(first, { inputTokens: 5000, cachedInputTokens: 4000, outputTokens: 500 }))
  counts.read(update(first, { inputTokens: 5000, cachedInputTokens: 4000, outputTokens: 500 })) // said twice
  const second = { inputTokens: 1000, cachedInputTokens: 900, outputTokens: 50 }
  counts.read(update(second, { inputTokens: 6000, cachedInputTokens: 4900, outputTokens: 550 }))
  counts.read({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 'many' } } } })
  expect(counts.used).toEqual({ input: 200, cacheRead: 1700, cacheWrite: 0, output: 150 })
  expect(counts.any).toBe(true)
})

/** An engine with the stand-ins for Claude Code and Codex. */
async function setup() {
  const folder = temporaryFolder()
  const guard = (command: string[]) => command
  const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]
  const engine = await startEngine(
    join(folder, 'data'),
    {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(folder, 'data/history'), linkDir: join(folder, 'data/links') },
        checkDir: join(folder, 'data/cli'),
        tmpDir: join(folder, 'data/claude-tmp'),
        command: fake('claude'),
      }),
      codex: new CodexAdapter({ guard, command: fake('codex') }),
      antigravity: echoAdapter(),
      echo: echoAdapter({ delayMs: 0 }),
    },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const account = (family: Family, name: string) => {
    const home = join(folder, `${family}-${name}`)
    mkdirSync(home)
    return addAccount(client, family, name, home)
  }
  const { chat, workspace, project } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (accountId: string, text: string) => {
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'opus', text })
    await ended(events, ++turns)
  }
  const usage = (accountId?: string) =>
    client.request('usage.get', { edges: [0, Date.now() + HOUR], ...(accountId ? { accountId } : {}) })
  return { client, folder, account, say, usage, workspace, project }
}

test('what a login of Claude Code used is kept for each turn, also when its conversation goes on', async () => {
  const { account, say, usage, workspace, project } = await setup()
  const main = await account('claude', 'main')
  await say(main, 'spend 0.5 2')
  // The next turn goes on with the conversation, whose cost the CLI counts from its beginning.
  await say(main, 'spend 0.25 1')
  const { total, projects, accounts } = await usage()
  expect(total.turns).toBe(2)
  expect(total.dollars.claude).toBeCloseTo(1.25)
  expect(total.dollars.key).toBeUndefined()
  expect(total.tokens).toEqual({ input: 4, cacheRead: 600, cacheWrite: 80, output: 14 })
  expect(projects.map(({ projectId, tasks }) => [projectId, tasks.map(({ workspaceId }) => workspaceId)])).toEqual([
    [project.id, [workspace.id]],
  ])
  expect(accounts.map(({ accountId, label }) => [accountId, label])).toEqual([[main, 'main']])
})

test('codex: what a run used, from its requests and from what Codex estimates the conversation cost', async () => {
  const { account, say, usage } = await setup()
  const codex = await account('codex', 'plus')
  await say(codex, 'use 1000 0.3')
  await say(codex, 'use 500 0.2')
  const { total } = await usage()
  expect(total.dollars.codex).toBeCloseTo(0.5)
  expect(total.tokens).toEqual({ input: 1300, cacheRead: 200, cacheWrite: 0, output: 40 })
})

test('a check of the limits is kept when it says something new, and only for the login of the account', async () => {
  const { client, folder, account } = await setup()
  const id = await account('echo', 'pretend')
  const pretend = (limits: LimitWindow[]) =>
    writeFileSync(join(folder, 'echo-pretend', 'pretend.json'), JSON.stringify({ plan: 'Max', limits }))
  const week = (usedPercent: number): LimitWindow => ({
    ...{ period: 'week', model: null, usedPercent },
    ...{ resetsAt: Date.now() + 3 * 24 * HOUR, minutes: 7 * 24 * 60 },
  })
  const fixed = week(10)
  pretend([fixed])
  await client.request('account.check', { id })
  await client.request('account.check', { id })
  pretend([{ ...fixed, usedPercent: 25 }])
  await client.request('account.check', { id })
  const history = await client.request('limits.history', { accountId: id })
  expect(history.map(({ period, usedPercent }) => [period, usedPercent])).toEqual([
    ['week', 10],
    ['week', 25],
  ])
  await vi.waitFor(async () => expect(await client.request('limits.history', { accountId: id })).toHaveLength(2))
})

test('the edges are asked for in order', async () => {
  const { client } = await setup()
  await expect(client.request('usage.get', { edges: [10, 5] })).rejects.toThrow()
  expect((await client.request('usage.get', { edges: [0, 1, 2] })).columns).toEqual([
    { seconds: {}, dollars: {}, turns: 0, tokens: NO_TOKENS },
    { seconds: {}, dollars: {}, turns: 0, tokens: NO_TOKENS },
  ])
})
