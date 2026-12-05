import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import type { Secrets } from '../src/secrets.ts'
import { addAccount, collect, connect, ended, newChat, temporaryFolder, textOf } from './helpers.ts'

const GOOD = 'sk-ant-api03-good_1-2'

/** An engine with the stand-in for Claude. Secrets are only in the memory of the test. */
async function setup() {
  const folder = temporaryFolder()
  const dataDir = join(folder, 'data')
  const kept = new Map<string, string>()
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
    command,
  })
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { claude, echo, codex: echo, antigravity: echo }, { secrets })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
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
      return { events: all, text: textOf(all), end: all.at(-1)?.event, cost: costOf(all) }
    }
    return { say }
  }
  const spent = async (id: string) =>
    (await client.request('account.list', {})).find((account) => account.id === id)?.spent
  return { dataDir, client, guard, kept, addKey, login, task, spent }
}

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
    permissions: { ask: ['Bash'] },
    apiKeyHelper: `echo ${GOOD}`,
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

test('all tasks together stop at the budget, and go on after it was raised', async () => {
  const { client, guard, addKey, task, spent } = await setup()
  const { id } = await addKey(2)
  const tasks = [await task(), await task()]
  const results = await Promise.all(tasks.map(({ say }) => say(id, 'spend 0.25 30')))
  for (const { end } of results)
    expect(end).toEqual({
      ...{ type: 'turn.failed', reason: 'limit' },
      message: 'The budget of "Key" for this month is used up ($2)',
    })
  const total = (await spent(id)) ?? 0
  expect(total).toBeGreaterThanOrEqual(2)
  expect(total).toBeLessThan(3.5) // what was already on the way when it was reached

  guard.mockClear()
  expect((await tasks[0]?.say(id, 'more'))?.end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
  expect(guard).not.toHaveBeenCalled() // the agent was not even started
  await client.request('account.change', { id, budget: 10 })
  expect((await tasks[0]?.say(id, 'more'))?.end).toEqual({ type: 'turn.finished' })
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
  expect(events.map(({ event }) => event)).toContainEqual({ type: 'account.switched', from: key, to: plan })
})
