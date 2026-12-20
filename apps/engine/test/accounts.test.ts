import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Change } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

/** An engine whose Claude can also use an API key, and a client that watches it. */
async function setup({ delayMs = 0, claude }: { delayMs?: number; claude?: AgentAdapter } = {}) {
  const echo = echoAdapter({ delayMs })
  const folder = temporaryFolder()
  const secrets = memorySecrets()
  const adapters = {
    ...{ echo, codex: echo, antigravity: echo },
    claude: claude ?? { ...echo, keyPattern: /^sk-ant-[\w-]+$/ },
  }
  const engine = await startEngine(join(folder, 'data'), adapters, { secrets })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const changes: Change[] = []
  await client.watchEngine((change) => changes.push(change))
  return { engine, client, changes, secrets, folder }
}

test('an account gets another name, and a client that watches hears it', async () => {
  const { client, changes } = await setup()
  const id = await addAccount(client, 'echo', 'Parrot')
  const renamed = await client.request('account.rename', { id, label: 'Magpie' })
  expect(renamed).toMatchObject({ id, label: 'Magpie', removedAt: null })
  expect(changes.at(-1)).toEqual({ kind: 'account', account: renamed })
  await expect(client.request('account.rename', { id, label: '  ' })).rejects.toMatchObject({ code: 'invalid' })
})

test('an echo account pretends the plan and limits in pretend.json of its folder, for work on the screens', async () => {
  const { client } = await setup()
  // Without a folder of the CLI, the account gets one of its own.
  const account = await client.request('account.add', { id: randomUUID(), family: 'echo', label: 'Parrot' })
  const { id } = account
  if (!account.home) throw new Error('The account has a folder of its own')
  expect((await client.request('account.check', { id })).info).toMatchObject({ plan: null, limits: [] })
  const limits = [{ period: 'session', model: null, usedPercent: 88, resetsAt: 1_900_000_000_000, minutes: 300 }]
  writeFileSync(join(account.home, 'pretend.json'), JSON.stringify({ plan: 'Max', limits }))
  expect((await client.request('account.check', { id })).info).toMatchObject({ plan: 'Max', limits })
  // Anything else in it is left out, and a file that is not right counts as none.
  writeFileSync(join(account.home, 'pretend.json'), '{"plan": 5}')
  expect((await client.request('account.check', { id })).info).toMatchObject({ plan: null, limits: [] })
})

test('a removed account is gone from the list, keeps its name in old chats, and cannot be used', async () => {
  const { client, changes } = await setup()
  const gone = await addAccount(client, 'echo', 'Parrot', temporaryFolder())
  const stays = await addAccount(client, 'echo', 'Magpie', temporaryFolder())
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: gone, model: 'echo', text: 'Hi' })
  await ended(events)
  await client.request('settings.set', { reviewer: { accountId: gone, model: 'echo' } })

  await client.request('account.remove', { id: gone })
  expect(changes.slice(-2)).toEqual([
    { kind: 'removed', what: 'account', id: gone },
    { kind: 'settings', settings: expect.objectContaining({ reviewer: null }) }, // its reviews too
  ])
  expect((await client.request('account.list', {})).map(({ id }) => id)).toEqual([stays])
  const all = await client.request('account.list', { removed: true })
  expect(all.find(({ id }) => id === gone)).toMatchObject({ label: 'Parrot', removedAt: expect.any(Number) })
  expect((await client.request('chat.list', {}))[0]?.lastTurn?.accountId).toBe(gone)

  const again = { id: randomUUID(), chatId: chat.id, accountId: gone, model: 'echo', text: 'Again' }
  await expect(client.request('turn.start', again)).rejects.toThrow('"Parrot" was removed')
  await expect(client.request('account.check', { id: gone })).rejects.toThrow('"Parrot" was removed')
  await expect(client.request('account.rename', { id: gone, label: 'Back' })).rejects.toThrow('"Parrot" was removed')
  await expect(client.request('settings.set', { reviewer: { accountId: gone, model: 'echo' } })).rejects.toThrow(
    '"Parrot" was removed',
  )
  // Removing it twice is the same as once, like every repeated request.
  await client.request('account.remove', { id: gone })
  await client.request('turn.start', { ...again, id: randomUUID(), accountId: stays })
})

test('an account that works on a task is not removed', async () => {
  const { client } = await setup({ delayMs: 60_000 })
  const id = await addAccount(client, 'echo', 'Parrot')
  const { chat } = await newChat(client)
  const turn = { id: randomUUID(), chatId: chat.id, accountId: id, model: 'echo', text: 'Long work' }
  await client.request('turn.start', turn)
  await expect(client.request('account.remove', { id })).rejects.toMatchObject({
    code: 'busy',
    message: 'Parrot works on a task now. Stop it first.',
  })
  await client.request('turn.stop', { id: turn.id })
  await client.request('account.remove', { id })
  expect(await client.request('account.list', {})).toEqual([])
})

test('the key of a removed API key leaves the keychain, and a removed login can be added again', async () => {
  const { client, secrets } = await setup()
  const key = await client.request('account.add', {
    ...{ id: randomUUID(), family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-api03-good', budget: 5 },
  })
  expect(secrets.kept.get(key.id)).toBe('sk-ant-api03-good')
  await client.request('account.remove', { id: key.id })
  expect(secrets.kept.has(key.id)).toBe(false)

  const home = temporaryFolder()
  const first = await addAccount(client, 'claude', 'Work', temporaryFolder())
  const login = await addAccount(client, 'claude', 'Personal', home)
  await client.request('account.remove', { id: login })
  const back = await addAccount(client, 'claude', 'Personal', home)
  expect(back).not.toBe(login)
  expect((await client.request('account.list', {})).map(({ id }) => id)).toEqual([first, back])
})

test('the program the user chooses for an agent is the one that runs', async () => {
  const folder = temporaryFolder()
  // A program that says its version: a script on macOS and Linux, a copy of Node.js on Windows, which runs only .exe.
  const windows = process.platform === 'win32'
  const program = join(folder, windows ? 'my-claude.exe' : 'my-claude')
  const version = windows ? process.versions.node : '9.9.9'
  if (windows) copyFileSync(process.execPath, program)
  else {
    writeFileSync(program, '#!/bin/sh\necho "9.9.9 (Claude Code)"\n')
    chmodSync(program, 0o755)
  }
  const claude = new ClaudeAdapter({
    guard: (command) => command,
    historyDir: join(folder, 'history'),
    linkDir: join(folder, 'links'),
    checkDir: join(folder, 'cli'),
    tmpDir: join(folder, 'claude-tmp'),
  })
  const { client } = await setup({ claude })
  const settings = await client.request('settings.set', { cliPaths: { claude: program } })
  expect(settings.cliPaths).toEqual({ claude: program })
  const agents = await client.request('agent.list', {})
  expect(agents.find(({ family }) => family === 'claude')).toMatchObject({ path: program, version })
  // It is no real Claude Code, so asking it about a login fails.
  const id = await addAccount(client, 'claude', 'Work', temporaryFolder())
  await expect(client.request('account.check', { id })).rejects.toThrow('Work could not be checked')

  await expect(client.request('settings.set', { cliPaths: { claude: 'my-claude' } })).rejects.toThrow(
    'Give the whole path of the program for claude',
  )
  await expect(client.request('settings.set', { cliPaths: { claude: join(folder, 'none') } })).rejects.toThrow(
    `There is no program at ${join(folder, 'none')}`,
  )
})

test('the adapters hear about the chosen programs at the start and whenever they change', async () => {
  const useCli = vi.fn()
  const { client } = await setup({ claude: { ...echoAdapter(), useCli } })
  const program = join(temporaryFolder(), 'claude')
  writeFileSync(program, '#!/bin/sh\n')
  chmodSync(program, 0o755)
  await client.request('settings.set', { cliPaths: { claude: program } })
  await client.request('settings.set', { cliPaths: {} }) // find it again
  expect(useCli.mock.calls).toEqual([[null], [program], [null]])
})

test('the login, model and effort of the last message are kept for each agent, a key is not', async () => {
  const { client } = await setup()
  client.onDecision(({ id, status, category }) => {
    if (status === 'waiting' && category === 'spend')
      void client.request('decision.answer', { id, answer: 'Spend up to $5' })
  })
  const login = await addAccount(client, 'echo', 'Parrot', temporaryFolder())
  const key = await client.request('account.add', {
    ...{ id: randomUUID(), family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-api03-good', budget: 5 },
  })
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const say = async (accountId: string, effort: 'low' | null) => {
    await client.request('turn.start', {
      id: randomUUID(),
      chatId: chat.id,
      accountId,
      model: 'echo',
      effort,
      text: 'Hi',
    })
    await ended(events, events.filter(({ event }) => event.type === 'turn.started').length)
  }
  await say(login, 'low')
  await say(key.id, null)
  const { lastUsed } = await client.request('settings.get', {})
  expect(lastUsed).toEqual({ echo: { accountId: login, model: 'echo', effort: 'low', at: expect.any(Number) } })
})

test('a paused account finishes its work, and only the user starts something on it, by hand', async () => {
  const { client, changes } = await setup({ delayMs: 60_000 })
  const id = await addAccount(client, 'echo', 'Parrot')
  const { chat } = await newChat(client)
  const say = (chatId: string, text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId, accountId: id, model: 'echo', text })
  await say(chat.id, 'Long work')
  const paused = await client.request('account.pause', { id, pause: { from: Date.now(), until: null } })
  expect(changes.at(-1)).toEqual({ kind: 'account', account: paused })
  // What works goes on, and still hears the user.
  await say(chat.id, 'One more thing')
  expect((await client.request('chat.list', {}))[0]?.status).toBe('running')
  const { chat: other } = await newChat(client)
  await say(other.id, 'New work')
  // Its limits are still asked, so that the user sees when it is whole again.
  await client.request('account.check', { id })
  expect((await client.request('account.list', {}))[0]?.pause).toMatchObject({ stop: false })
  const { pause } = await client.request('account.pause', { id, pause: null })
  expect(pause).toBeNull()
  const now = Date.now()
  const backwards = { id, pause: { from: now + 60_000, until: now + 30_000 } }
  await expect(client.request('account.pause', backwards)).rejects.toMatchObject({ code: 'invalid' })
  // A time that has passed is said to be one, and not taken as now.
  const passed = { id, pause: { from: now - 60 * 60_000, until: null } }
  await expect(client.request('account.pause', passed)).rejects.toMatchObject({
    code: 'invalid',
    message: 'That time has passed already. Pause it now, or at a time still to come.',
  })
})
