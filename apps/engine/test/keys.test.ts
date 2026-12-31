import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatEvent, Decision } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import type { Secrets } from '../src/secrets.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  isEnd,
  newChat,
  temporaryFolder,
  textOf,
  withoutBudget,
} from './helpers.ts'

const GOOD = 'sk-ant-api03-good_1-2'

/** An engine with the stand-in for Claude. Secrets are only in the memory of the test. */
async function setup({ folder = temporaryFolder(), kept = new Map<string, string>() } = {}) {
  const dataDir = join(folder, 'data')
  const secrets: Secrets = {
    save: async (id, secret) => void kept.set(id, secret),
    remove: async (id) => void kept.delete(id),
    command: (id) => `echo ${kept.get(id)}`,
    saveText: async () => {},
    readText: async () => null,
  }
  const command = [process.execPath, fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))]
  const guard = vi.fn((words: string[]) => words)
  const claude = new ClaudeAdapter({
    guard,
    historyDir: join(dataDir, 'history'),
    linkDir: join(dataDir, 'links'),
    checkDir: join(dataDir, 'cli'),
    tmpDir: join(dataDir, 'claude-tmp'),
    command,
  })
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { claude, echo, codex: echo, antigravity: echo }, { secrets })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  /** What the user answers when a task asks how much it may spend with a key. Up to the whole budget, unless a test says. */
  const spending: { answer: string | null; next: string[] } = { answer: '1000', next: [] }
  const asked: Decision[] = []
  client.onDecision((decision) => {
    if (decision.category !== 'spend' || decision.status !== 'waiting') return
    asked.push(decision)
    const answer = spending.next.shift() ?? spending.answer
    if (answer !== null) void client.request('decision.answer', { id: decision.id, answer })
  })
  const addKey = (budget: number, secret = GOOD, label = 'Key') =>
    client.request('account.add', { id: randomUUID(), family: 'claude', label, key: { secret, budget } })
  const login = (name: string) => {
    mkdirSync(join(folder, name))
    return addAccount(client, 'claude', name, join(folder, name))
  }
  const task = async () => {
    const { chat } = await newChat(client)
    const events = await collect(client, chat.id)
    let turns = 0
    const say = async (accountId: string, text: string) => {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text })
      await ended(events, ++turns)
      const all = events.slice(from)
      // What ended the turn, which is not always its last event: after a limit, how long to wait is said later.
      return { events: all, text: textOf(all), end: all.findLast(isEnd)?.event, cost: costOf(all) }
    }
    return { say }
  }
  const spent = async (id: string) =>
    (await client.request('account.list', {})).find((account) => account.id === id)?.spent
  const close = () => engine.close()
  return { folder, dataDir, client, guard, kept, addKey, login, task, spent, spending, asked, close }
}

/** With a key that has no budget for a month, which only an older Vecdo could have made. */
async function setupWithoutBudget() {
  const before = await setup()
  const { id } = await before.addKey(20)
  await before.close()
  withoutBudget(before.dataDir)
  const now = await setup(before)
  expect(await now.client.request('account.list', {})).toMatchObject([{ id, budget: null }])
  return { ...now, id }
}

/** What the CLI was allowed to spend, from its last start. */
const maxBudget = (guard: { mock: { lastCall?: [string[]] | undefined } }) => {
  const words = guard.mock.lastCall?.[0] ?? []
  return words[words.indexOf('--max-budget-usd') + 1]
}

/** What the log says that went on without a question. */
const passedIn = ({ events }: { events: ChatEvent[] }) =>
  events.flatMap(({ event }) => (event.type === 'passed' ? [event] : []))
const noticesIn = ({ events }: { events: ChatEvent[] }) =>
  events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))

const costOf = (events: ChatEvent[]) =>
  events.reduce((sum, { event }) => sum + (event.type === 'cost' ? event.usd : 0), 0)

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isFile())

test('a key is only in the keychain, and the agent gets a command that reads it', async () => {
  const { dataDir, client, guard, kept, addKey, task } = await setup()
  const account = await addKey(20)
  expect(account).toMatchObject({ kind: 'key', budget: 20, spent: 0, label: 'Key', keyHint: '_1-2' })
  expect(kept.get(account.id)).toBe(GOOD)
  expect(JSON.stringify(account)).not.toContain(GOOD)
  expect((await client.request('account.check', { id: account.id })).info).toMatchObject({
    ...{ signedIn: true, limits: [] },
    models: [{ id: 'opus' }, { id: 'haiku' }],
  })
  const { say } = await task()
  expect((await say(account.id, 'a')).text).toBe('a')
  const [words = []] = guard.mock.lastCall ?? []
  expect(JSON.parse(words[words.indexOf('--settings') + 1] ?? '')).toEqual({
    env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, // a repository cannot send it elsewhere
    // Commits and pull requests are the user's, without the name of Claude Code.
    attribution: { commit: '', pr: '', sessionUrl: false },
    includeCoAuthoredBy: false,
    permissions: { ask: ['Bash', 'PowerShell', 'Read', 'Grep', 'Glob', 'NotebookRead'] },
    apiKeyHelper: `echo ${GOOD}`,
    showThinkingSummaries: true,
  })
  expect(words[words.indexOf('--max-budget-usd') + 1]).toBe('20')
  expect((await say(account.id, 'environment')).text).not.toContain('ANTHROPIC')
  for (const file of filesIn(dataDir)) expect(readFileSync(file, 'latin1').includes(GOOD), file).toBe(false)
})

test('wrong keys are refused, and only keys have a budget', async () => {
  const { client, kept, addKey, login } = await setup()
  await expect(addKey(20, 'sk-ant-admin01-x')).rejects.toThrow('This is not an API key for Claude')
  await expect(addKey(20, 'hunter2')).rejects.toThrow('This is not an API key for Claude')
  await expect(addKey(0)).rejects.toMatchObject({ code: 'invalid' })
  const codex = { id: randomUUID(), family: 'codex', label: 'Key', key: { secret: 'sk-x', budget: 1 } } as const
  await expect(client.request('account.add', codex)).rejects.toThrow('Codex cannot use an API key here yet')
  expect(kept.size).toBe(0)
  expect(await client.request('account.list', {})).toEqual([])

  const { id } = await addKey(20)
  expect(await client.request('account.change', { id, budget: 35.5 })).toMatchObject({ budget: 35.5 })
  // Only the end of the new key is shown.
  expect(await client.request('account.change', { id, secret: 'sk-ant-second' })).toMatchObject({ keyHint: 'cond' })
  expect(kept.get(id)).toBe('sk-ant-second')
  await expect(client.request('account.login', { id })).rejects.toThrow('it has no sign-in')
  const other = await login('one')
  await expect(client.request('account.change', { id: other, budget: 5 })).rejects.toThrow('has no budget')
  expect((await client.request('account.list', {})).find((a) => a.id === other)?.keyHint).toBeNull()
})

test('what a turn costs is counted once, also when the conversation goes on', async () => {
  const { addKey, login, task, spent } = await setup()
  const { id } = await addKey(20)
  const { say } = await task()
  expect((await say(id, 'spend 0.5 3')).cost).toBeCloseTo(1.5)
  expect((await say(id, 'spend 0.25 1')).cost).toBeCloseTo(0.25) // the CLI reports 1.75 here
  expect(await spent(id)).toBeCloseTo(1.75)
  // A login uses its plan, and the amount the CLI names for it is never paid.
  const plan = await login('one')
  expect((await say(plan, 'spend 3 1')).cost).toBe(0)
  expect((await say(id, 'spend 0.25 1')).cost).toBeCloseTo(0.25)
  expect(await spent(id)).toBeCloseTo(2)
  expect(await spent(plan)).toBe(0)
})

test('all tasks together never pass the budget, and go on after it was raised', async () => {
  const { client, guard, addKey, task, spent, asked } = await setup()
  const { id } = await addKey(2)
  const tasks = [await task(), await task(), await task()]
  const results = await Promise.all(tasks.map(({ say }) => say(id, 'spend 0.25 30')))
  for (const { end } of results)
    expect(end).toEqual({
      ...{ type: 'turn.failed', reason: 'limit' },
      message: expect.stringMatching(/^The budget of "Key" for this month is used up/),
    })
  const total = (await spent(id)) ?? 0
  expect(total).toBeLessThanOrEqual(2)
  expect(total).toBeGreaterThanOrEqual(1.5)
  // While one more step of all of them has no room, one waits for the others and says so.
  expect(results.flatMap(noticesIn)).toContainEqual(
    expect.stringMatching(
      / is held for .* with it now\. The task waits, and goes on by itself as soon as there is room\.$/,
    ),
  )

  guard.mockClear()
  expect((await tasks[0]?.say(id, 'more'))?.end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
  expect(guard).not.toHaveBeenCalled() // the agent was not even started
  await client.request('account.change', { id, budget: 10 })
  expect((await tasks[0]?.say(id, 'more'))?.end).toEqual({ type: 'turn.finished' })
  expect(asked).toEqual([])
})

test('the user hears once that 80% of the budget is spent, and once that it is used up', async () => {
  const { client, addKey, task, spent } = await setup()
  const { id } = await addKey(2)
  const told = async () => (await client.request('account.list', {})).find((account) => account.id === id)?.budgetTold
  const tasks = [await task(), await task()]
  const [one, two] = tasks
  if (!one || !two) throw new Error('No tasks')
  expect(noticesIn(await one.say(id, 'spend 0.1 15'))).toEqual([])
  expect(await told()).toBeNull()
  const most = await one.say(id, 'spend 0.1 2')
  expect(noticesIn(most)).toEqual(['80% of the budget of "Key" for this month is spent: $1.60 of $2.'])
  const first = await told()
  expect(first).toMatchObject({ part: 80, budget: 2 })
  expect(noticesIn(await two.say(id, 'spend 0.01 2'))).toEqual([])
  expect(await told()).toEqual(first)

  // Its last answer used the rest of it up, so the turn has finished, and nothing was cut off.
  const last = await one.say(id, 'spend 0.1 2')
  expect(last.end).toEqual({ type: 'turn.finished' })
  expect(noticesIn(last)).toEqual([])
  expect(await spent(id)).toBeCloseTo(1.92)
  const second = await told()
  expect(second).toMatchObject({ part: 100, budget: 2 })
  expect(second?.at).toBeGreaterThanOrEqual(first?.at ?? 0)
  expect((await one.say(id, 'more')).end).toMatchObject({
    message:
      'The budget of "Key" for this month is used up: $1.92 of $2 is spent, and one more step could cost more than the rest',
  })
  expect(await told()).toEqual(second)

  // Another budget is told anew.
  await client.request('account.change', { id, budget: 2.2 })
  expect(await told()).toBeNull()
  expect(noticesIn(await two.say(id, 'spend 0.01 2'))).toEqual([
    '80% of the budget of "Key" for this month is spent: $1.93 of $2.20.',
  ])
  expect(await told()).toMatchObject({ part: 80, budget: 2.2 })
  // What was written while nothing was left is not lost: the agent gets it with the next message.
  expect((await one.say(id, 'and this')).text).toMatch(/more[\s\S]*and this/)
})

test('a key is not used with a CLI that does not say what it costs', async () => {
  vi.stubEnv('FAKE_NO_COST', '1')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { addKey, task } = await setup()
  const { id } = await addKey(20)
  const { say } = await task()
  const { end, text } = await say(id, 'spend 0.5 20')
  expect(end).toMatchObject({
    type: 'turn.failed',
    message: expect.stringContaining(
      'Claude Code does not say what it costs, so Vecdo cannot keep the budget of "Key".',
    ),
  })
  expect(text).not.toContain('step 5')
})

test('a new month starts with the whole budget', async () => {
  const { addKey, task, spent } = await setup()
  const { id } = await addKey(1)
  const { say } = await task()
  const now = new Date()
  onTestFinished(() => void vi.useRealTimers())
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now.getFullYear(), now.getMonth() - 1, 28))
  expect((await say(id, 'spend 1 1')).end).toEqual({ type: 'turn.finished' })
  expect(await spent(id)).toBeCloseTo(1)
  vi.useRealTimers() // a frozen clock would also stop the waiting of the test
  expect(await spent(id)).toBe(0)
  expect((await say(id, 'a')).end).toEqual({ type: 'turn.finished' })
})

test('a key that is not accepted fails at once', async () => {
  const { addKey, task } = await setup()
  const { id } = await addKey(20, 'sk-ant-wrong', 'Old key')
  const { say } = await task()
  const { end } = await say(id, 'a')
  expect(end).toEqual({ type: 'turn.failed', reason: 'auth', message: 'The API key "Old key" was not accepted' })
})

test('a limit never leads to a key, but a used-up key can lead to a login', async () => {
  const { client, addKey, login, task } = await setup()
  await client.request('settings.set', { autoSwitch: true })
  const limited = await login('is-limited')
  const { id: key } = await addKey(0.5)
  const { say } = await task()
  const first = await say(limited, 'a')
  expect(first.end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
  expect(first.events.map(({ event }) => event.type)).not.toContain('account.switched')

  const plan = await login('other')
  const other = await task()
  const { events, end } = await other.say(key, 'spend 0.25 10')
  expect(end).toEqual({ type: 'turn.finished' })
  const said = events.map(({ event }) => event)
  const switched = said.findIndex(({ type }) => type === 'account.switched')
  expect(said.slice(switched - 1, switched + 1)).toEqual([
    {
      type: 'notice',
      text: 'The budget of "Key" for this month is used up: $0.25 of $0.50 is spent, and one more step could cost more than the rest.',
    },
    { type: 'account.switched', from: key, to: plan },
  ])
})

test('a key with a budget asks nobody, however much a task spends of it', async () => {
  const { guard, addKey, task, spent, asked } = await setup()
  const { id } = await addKey(20)
  const { say } = await task()
  const first = await say(id, 'spend 2 4')
  expect(first.end).toEqual({ type: 'turn.finished' })
  expect(await spent(id)).toBeCloseTo(8)
  expect(maxBudget(guard)).toBe('20')
  // The log says once in a month that the task spends with it, and why nobody was asked.
  expect(passedIn(first)).toMatchObject([
    {
      ...{ category: 'spend', title: 'Work with the API key "Key"?', by: 'budget' },
      detail: '$20 of $20 is left for this month, and the agents that work with it end before they pass that.',
    },
  ])
  const second = await say(id, 'a')
  expect(second.end).toEqual({ type: 'turn.finished' })
  expect(passedIn(second)).toEqual([])
  expect(Number(maxBudget(guard))).toBeCloseTo(12)
  // Each task says it for itself.
  expect(passedIn(await (await task()).say(id, 'b'))).toMatchObject([
    { detail: expect.stringMatching(/^\$12 of \$20 /) },
  ])
  expect(asked).toEqual([])
})

test('a key without a budget still asks before a task spends with it, up to a cap the user can change', async () => {
  const { guard, id, task, spending, asked } = await setupWithoutBudget()
  spending.answer = 'Spend up to $5'
  const { say } = await task()
  const first = await say(id, 'a')
  expect(first.end).toEqual({ type: 'turn.finished' })
  expect(asked).toMatchObject([
    {
      ...{ category: 'spend', title: 'Use the API key "Key" for this task, up to $5?' },
      detail:
        'Every message with an API key costs money, and this one has no budget for a month. Set one in Settings › Accounts, and no task asks any more. Answer with another amount to allow that instead.',
      options: [{ label: 'Spend up to $5' }, { label: "Don't spend" }],
    },
  ])
  expect(passedIn(first)).toEqual([])
  expect(maxBudget(guard)).toBe('5')
  // The next message of the task spends what is left of it, without asking.
  expect((await say(id, 'spend 0.5 2')).end).toEqual({ type: 'turn.finished' })
  expect(asked).toHaveLength(1)
  expect(Number(maxBudget(guard))).toBe(5)
  expect((await say(id, 'b')).end).toEqual({ type: 'turn.finished' })
  expect(Number(maxBudget(guard))).toBeCloseTo(4)

  // Another task asks for itself, and an amount of the user's own counts, also in Burmese digits.
  spending.answer = '၂.၅ ဒေါ်လာ ထိ'
  const other = await task()
  expect((await other.say(id, 'c')).end).toEqual({ type: 'turn.finished' })
  expect(asked).toHaveLength(2)
  expect(maxBudget(guard)).toBe('2.5')
})

test('without a budget a task stops at what it may spend and asks again, and spends no more when the user says no', async () => {
  const { client, id, task, spending, asked } = await setupWithoutBudget()
  const { say } = await task()
  spending.next = ['1', "Don't spend"]
  const { events, end } = await say(id, 'spend 0.4 20')
  expect(end).toEqual({ type: 'turn.stopped', by: 'user' })
  expect(asked.map(({ title }) => title)).toEqual([
    'Use the API key "Key" for this task, up to $5?',
    'This task has spent the $1 allowed with the API key "Key". Spend up to $5 more?',
  ])
  expect(textOf(events)).not.toContain('step 20')
  expect(events.map(({ event }) => event)).toContainEqual({
    type: 'notice',
    text: 'The task does not spend more with "Key", as you chose.',
  })
  const [{ spent = 0 } = {}] = await client.request('account.list', {})
  expect(spent).toBeGreaterThanOrEqual(1)
  expect(spent).toBeLessThan(2.5) // what was already on the way when it was reached

  // With a budget nobody is asked any more.
  await client.request('account.change', { id, budget: 20 })
  expect((await say(id, 'spend 0.1 2')).end).toEqual({ type: 'turn.finished' })
  expect(asked).toHaveLength(2)
})

test('a turn stopped while it asks for money spends nothing', async () => {
  const { client, guard, id, spending, asked } = await setupWithoutBudget()
  spending.answer = null
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const turn = { id: randomUUID(), chatId: chat.id, accountId: id, model: 'any', text: 'b' }
  await client.request('turn.start', turn)
  await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: 20_000 })
  const [listed] = (await client.request('chat.list', {})).filter((c) => c.id === chat.id)
  expect(listed).toMatchObject({ status: 'waiting', waitingFor: { category: 'spend' } })
  await client.request('turn.stop', { id: turn.id })
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
  // The agent never started, and nothing is allowed.
  expect(guard).not.toHaveBeenCalled()
})
