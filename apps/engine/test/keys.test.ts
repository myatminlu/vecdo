import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatEvent, Decision } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { KeyProxy, SOMEONE_ELSE } from '../src/key-proxy.ts'
import type { Secrets } from '../src/secrets.ts'
import { addAccount, collect, connect, ended, newChat, temporaryFolder, textOf } from './helpers.ts'

const GOOD = 'sk-ant-api03-good_1-2'

/** A stand-in for the API of Anthropic, which takes the keys of the tests but "sk-ant-wrong", and what it was sent. */
async function fakeApi() {
  const heard: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[] = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => {
      body += chunk
    })
    request.on('end', () => {
      heard.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers, body })
      if (request.headers['x-api-key'] === 'sk-ant-wrong') {
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')
        return
      }
      // A request of the test itself can say that it used a lot, like a command of the agent that uses the key.
      const usage = { input_tokens: body.includes('"big"') ? 200_000 : 10, output_tokens: 1 }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(
        `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-opus-5-5', usage } })}\n\n` +
          `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 3 } })}\n\n` +
          `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return { url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), heard }
}

/** An engine with the stand-in for Claude, whose proxy talks to the stand-in of the API. Secrets are only in memory. */
async function setup() {
  const folder = temporaryFolder()
  const dataDir = join(folder, 'data')
  const kept = new Map<string, string>()
  const secrets: Secrets = {
    save: async (id, secret) => void kept.set(id, secret),
    read: async (id) => kept.get(id) ?? null,
    remove: async (id) => void kept.delete(id),
    saveText: async () => {},
    readText: async () => null,
  }
  const api = await fakeApi()
  // The stand-in of the CLI says what it used at once, so the proxy need not wait for it.
  const keys = new KeyProxy({ upstream: () => api.url, watchLagMs: 0 })
  const command = [process.execPath, fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))]
  const guard = vi.fn((words: string[], _writable?: string[], _closed?: string[], _readable?: string[]) => words)
  const claude = new ClaudeAdapter({
    guard,
    historyDir: join(dataDir, 'history'),
    linkDir: join(dataDir, 'links'),
    command,
  })
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { claude, echo, codex: echo, antigravity: echo }, { secrets, keys })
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
      return { events: all, text: textOf(all), end: all.at(-1)?.event, cost: costOf(all) }
    }
    return { say }
  }
  const spent = async (id: string) =>
    (await client.request('account.list', {})).find((account) => account.id === id)?.spent
  return { dataDir, client, guard, kept, addKey, login, task, spent, spending, asked, api }
}

test.skipIf(process.platform === 'win32')(
  'the key of a turn is never written through a link in the place of the folder of the turn keys',
  async () => {
    const { dataDir, addKey, task } = await setup()
    const account = await addKey(20)
    const { say } = await task()
    // Something in an older guard put a link there, to a folder that it reads.
    const elsewhere = join(dirname(dataDir), 'elsewhere')
    mkdirSync(elsewhere)
    rmSync(join(dataDir, 'turn-keys'), { recursive: true })
    symlinkSync(elsewhere, join(dataDir, 'turn-keys'))
    expect((await say(account.id, 'a')).end).toMatchObject({ type: 'turn.failed', reason: 'auth' })
    expect(readdirSync(elsewhere)).toEqual([])
  },
)

/** What the CLI was allowed to spend, from its last start. */
const maxBudget = (guard: { mock: { lastCall?: [string[], ...unknown[]] | undefined } }) => {
  const words = guard.mock.lastCall?.[0] ?? []
  return words[words.indexOf('--max-budget-usd') + 1]
}

/** The name of the file with the key of the turn, from the helper in the settings of the CLI's last start. */
const settingsKeyName = (words: string[]): string =>
  /turn-keys\/([\w-]+)'$/.exec(JSON.parse(words[words.indexOf('--settings') + 1] ?? '{}').apiKeyHelper ?? '')?.[1] ?? ''

const costOf = (events: ChatEvent[]) =>
  events.reduce((sum, { event }) => sum + (event.type === 'cost' ? event.usd : 0), 0)

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isFile())

test('a key stays in the engine: the agent gets a key of its turn, which only the proxy takes', async () => {
  const { dataDir, client, guard, kept, addKey, task, api } = await setup()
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
  const [words = [], , , readable = []] = guard.mock.lastCall ?? []
  expect(JSON.stringify(words)).not.toContain(GOOD)
  const settings = JSON.parse(words[words.indexOf('--settings') + 1] ?? '')
  expect(settings).toEqual({
    // Vecdo's proxy on this computer, and a repository cannot send it elsewhere.
    env: { ANTHROPIC_BASE_URL: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) },
    // Commits and pull requests are the user's, without the name of Claude Code.
    attribution: { commit: '', pr: '', sessionUrl: false },
    includeCoAuthoredBy: false,
    permissions: { ask: ['Bash', 'PowerShell'] },
    // From a file in a folder of the engine, which in the guard only this turn reads. On Windows in the words, the same
    // in every shell.
    apiKeyHelper:
      process.platform === 'win32'
        ? expect.stringMatching(/^echo vecdo-turn-[\w-]{43}$/)
        : `cat '${join(dataDir, 'turn-keys')}/${settingsKeyName(words)}'`,
  })
  expect(words[words.indexOf('--max-budget-usd') + 1]).toBe('20')

  // The API got the real key, and never the key of the turn, which the CLI sent.
  const asked = api.heard.filter(({ url }) => url.startsWith('/v1/messages'))
  expect(asked.length).toBeGreaterThan(0)
  for (const { headers, url } of asked) {
    expect(headers['x-api-key']).toBe(GOOD)
    expect(headers.host).toBe('api.anthropic.com')
    expect(url).toBe('/v1/messages?beta=true')
    expect(JSON.stringify(headers)).not.toContain('vecdo-turn-')
  }
  const { names, keys } = JSON.parse((await say(account.id, 'environment')).text)
  expect(keys).toBe(false) // no key of Anthropic anywhere in what the agent's commands inherit
  expect(names).not.toContain('ANTHROPIC_API_KEY')
  for (const file of filesIn(dataDir)) expect(readFileSync(file, 'latin1').includes(GOOD), file).toBe(false)
  // The file with the key of the turn is gone with the turn, and the guard of the turn could read only that file there.
  expect(readdirSync(join(dataDir, 'turn-keys'))).toEqual([])
  if (process.platform !== 'win32') expect(readable).toEqual([join(dataDir, 'turn-keys', settingsKeyName(words))])

  // After the turn its key is refused.
  const turnKey = readFileSync(join(dataDir, 'accounts', account.id, 'key-of-turn'), 'utf8')
  expect(turnKey).toMatch(/^vecdo-turn-/)
  const after = await fetch(`${settings.env.ANTHROPIC_BASE_URL}/v1/messages`, {
    method: 'POST',
    headers: { 'x-api-key': turnKey, 'content-type': 'application/json' },
    body: '{}',
  })
  expect(after.status).toBe(401)
  expect(await after.json()).toMatchObject({ error: { type: 'authentication_error' } })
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

test('a task asks before it spends with a key, up to a cap the user can change', async () => {
  const { guard, addKey, task, spending, asked } = await setup()
  spending.answer = 'Spend up to $5'
  const { id } = await addKey(20)
  const { say } = await task()
  expect((await say(id, 'a')).end).toEqual({ type: 'turn.finished' })
  expect(asked).toMatchObject([
    {
      ...{ category: 'spend', title: 'Use the key "Key" for this task, up to $5?' },
      detail:
        'Every message with a key costs money. $20 of $20 is left this month. Answer with another amount to allow that instead.',
      options: [{ label: 'Spend up to $5' }, { label: "Don't spend" }],
    },
  ])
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

test('a task stops at what it may spend and asks again, and does not spend more when the user says no', async () => {
  const { client, addKey, task, spending, asked } = await setup()
  const { id } = await addKey(20)
  const { say } = await task()
  spending.next = ['1', "Don't spend"]
  const { events, end } = await say(id, 'spend 0.4 20')
  expect(end).toEqual({ type: 'turn.stopped', by: 'user' })
  expect(asked.map(({ title }) => title)).toEqual([
    'Use the key "Key" for this task, up to $5?',
    expect.stringMatching(/^This task has spent the \$1 allowed with "Key"\. Spend up to \$5 more\?$/),
  ])
  expect(textOf(events)).not.toContain('step 20')
  expect(events.map(({ event }) => event)).toContainEqual({
    type: 'notice',
    text: 'The task does not spend more with "Key", as you chose.',
  })
  const [{ spent = 0 } = {}] = await client.request('account.list', {})
  expect(spent).toBeGreaterThanOrEqual(1)
  expect(spent).toBeLessThan(2.5) // what was already on the way when it was reached

  // Allowing more lets the same task go on.
  spending.answer = 'Spend up to $5'
  const again = await say(id, 'spend 0.1 2')
  expect(again.end).toEqual({ type: 'turn.finished' })
  expect(asked).toHaveLength(3)
})

test('more than is left this month is not allowed, and a turn stopped while it asks spends nothing', async () => {
  const { client, guard, addKey, task, spending, asked } = await setup()
  spending.answer = '50'
  const { id } = await addKey(3)
  const { say } = await task()
  const first = await say(id, 'a')
  expect(asked[0]?.title).toBe('Use the key "Key" for this task, up to $3?')
  expect(first.events.map(({ event }) => event)).toContainEqual({
    type: 'notice',
    text: 'Only $3 of "Key" is left this month, so the task may spend that.',
  })
  expect(maxBudget(guard)).toBe('3')

  // Stopped while it waits for the answer: the agent never starts, and nothing is allowed.
  spending.answer = null
  guard.mockClear()
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const turn = { id: randomUUID(), chatId: chat.id, accountId: id, model: 'any', text: 'b' }
  await client.request('turn.start', turn)
  await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: 20_000 })
  const [listed] = (await client.request('chat.list', {})).filter((c) => c.id === chat.id)
  expect(listed).toMatchObject({ status: 'waiting', waitingFor: { category: 'spend' } })
  await client.request('turn.stop', { id: turn.id })
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
  expect(guard).not.toHaveBeenCalled()
})

test('when something other than the CLI uses the key of a turn, the turn stops and its key is refused', async () => {
  const { dataDir, guard, addKey, task } = await setup()
  const { id } = await addKey(20)
  const { say } = await task()
  // A turn as usual first: what went through the proxy is what the CLI says it used.
  expect((await say(id, 'steps 3')).end).toEqual({ type: 'turn.finished' })

  const file = join(dataDir, 'accounts', id, 'key-of-turn')
  const before = readFileSync(file, 'utf8')
  const turn = say(id, 'steps after misuse 4')
  await vi.waitFor(() => expect(readFileSync(file, 'utf8')).not.toBe(before), { timeout: 20_000 })
  // What a command of the agent could do with the key of the turn that it found: ask the model through the proxy.
  const turnKey = readFileSync(file, 'utf8')
  const [words = []] = guard.mock.lastCall ?? []
  const { env } = JSON.parse(words[words.indexOf('--settings') + 1] ?? '{}')
  const misuse = () =>
    fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': turnKey, 'content-type': 'application/json' },
      body: JSON.stringify({ big: true }),
    })
  expect((await misuse()).status).toBe(200)
  expect((await misuse()).status).toBe(200)
  writeFileSync(join(dataDir, 'accounts', id, 'misused'), '')
  const { end, events, text } = await turn
  expect(end).toEqual({
    ...{ type: 'turn.failed', reason: 'other' },
    message: 'Vecdo stopped the key "Key" for this turn: something other than its agent used it',
  })
  expect(text).not.toContain('step 4')
  expect(events.map(({ event }) => event)).toContainEqual({ type: 'notice', text: SOMEONE_ELSE })
  expect((await misuse()).status).toBe(401)
}, 60_000)

test('a key of a turn that something else used is also found at the end of a round, when the CLI said so only once', async () => {
  const { dataDir, guard, addKey, task } = await setup()
  const { id } = await addKey(20)
  const { say } = await task()
  const file = join(dataDir, 'accounts', id, 'key-of-turn')
  const turn = say(id, 'steps after misuse 1')
  await vi.waitFor(() => expect(readFileSync(file, 'utf8')).toMatch(/^vecdo-turn-/), { timeout: 20_000 })
  const [words = []] = guard.mock.lastCall ?? []
  const { env } = JSON.parse(words[words.indexOf('--settings') + 1] ?? '{}')
  const misuse = await fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, {
    method: 'POST',
    headers: { 'x-api-key': readFileSync(file, 'utf8'), 'content-type': 'application/json' },
    body: JSON.stringify({ big: true }),
  })
  expect(misuse.status).toBe(200)
  await misuse.text()
  writeFileSync(join(dataDir, 'accounts', id, 'misused'), '')
  // One word of the CLI after a tool, then its result: the result is enough.
  const { end, events } = await turn
  expect(end).toEqual({
    ...{ type: 'turn.failed', reason: 'other' },
    message: 'Vecdo stopped the key "Key" for this turn: something other than its agent used it',
  })
  expect(events.map(({ event }) => event)).toContainEqual({ type: 'notice', text: SOMEONE_ELSE })
}, 60_000)
