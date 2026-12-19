import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]
const DAY = 86_400_000

/** A conversation of Claude Code, the way it keeps it in the folder of a login. */
function claudeChat(home: string, cwd: string, id: string, { title = '', asked = 'Do it', at = Date.now() } = {}) {
  const folder = join(home, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  const lines = [
    ...(title ? [{ type: 'ai-title', aiTitle: title, sessionId: id }] : []),
    { type: 'user', cwd, sessionId: id, isSidechain: false, message: { role: 'user', content: asked } },
    { type: 'assistant', cwd, sessionId: id, message: { content: [{ type: 'text', text: 'the old answer' }] } },
  ]
  const file = join(folder, `${id}.jsonl`)
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  utimesSync(file, at / 1_000, at / 1_000)
  return file
}

/** Threads of Codex, as it lists them, and the file of one that can be continued. */
function codexThreads(home: string, threads: { id: string; cwd: string; name?: string; at: number; more?: object }[]) {
  const list = threads.map(({ id, cwd, name, at, more }) => ({
    ...{ id, cwd, name: name ?? null, preview: `Preview of ${id}\nmore lines`, ephemeral: false, parentThreadId: null },
    ...{ createdAt: Math.floor(at / 1_000) - 60, updatedAt: Math.floor(at / 1_000), path: `${home}/sessions/x` },
    ...more,
  }))
  writeFileSync(join(home, 'threads.json'), JSON.stringify(list))
  for (const { id } of threads) {
    mkdirSync(join(home, 'sessions/2026/01/02'), { recursive: true })
    writeFileSync(join(home, `sessions/2026/01/02/rollout-2026-01-02T03-04-05-${id}.jsonl`), 'the old thread\n')
  }
}

async function setup({ defaultLogins = false } = {}) {
  const folder = temporaryFolder()
  const guard = vi.fn((command: string[], _writable: string[]) => command)
  const echo = echoAdapter({ delayMs: 0 })
  const data = join(folder, 'data')
  const claude = new ClaudeAdapter({
    ...{ guard, historyDir: join(data, 'history'), linkDir: join(data, 'links') },
    checkDir: join(data, 'cli'),
    tmpDir: join(data, 'claude-tmp'),
    command: fake('claude'),
  })
  const engine = await startEngine(
    data,
    { claude, codex: new CodexAdapter({ guard, command: fake('codex') }), antigravity: echo, echo },
    { guard, secrets: memorySecrets(), defaultLogins },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const login = async (family: 'claude' | 'codex', name: string) => {
    const home = join(folder, `${family}-${name}`)
    mkdirSync(home)
    return { id: await addAccount(client, family, name, home), home }
  }
  return { folder, data, client, login }
}

test('claude: the chats of a login, without the agents it started and the commands it adds', async () => {
  const home = temporaryFolder()
  const adapter = new ClaudeAdapter({
    ...{ guard: (words: string[]) => words, historyDir: join(home, 'h'), linkDir: join(home, 'l') },
    checkDir: join(home, 'c'),
    tmpDir: join(home, 't'),
  })
  const folder = join(home, 'projects', '-work')
  mkdirSync(join(folder, 'a', 'subagents'), { recursive: true })
  const write = (name: string, lines: object[]) =>
    writeFileSync(join(folder, name), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  write('a.jsonl', [
    { type: 'user', cwd: '/work', message: { content: '<command-name>/clear</command-name>' } },
    { type: 'user', cwd: '/work', isMeta: true, message: { content: 'Added by the CLI' } },
    { type: 'user', cwd: '/work', message: { content: [{ type: 'text', text: 'The real   question' }] } },
  ])
  write('b.jsonl', [{ type: 'user', cwd: '/work', isSidechain: true, message: { content: 'An agent of it' } }])
  write('c.jsonl', [
    { type: 'summary', summary: 'An older kind of title' },
    { type: 'user', cwd: '/work' },
  ])
  write('d.jsonl', [{ type: 'queue-operation', operation: 'enqueue' }]) // no folder
  write('a/subagents/e.jsonl', [{ type: 'user', cwd: '/work', message: { content: 'deeper' } }])
  const account = {
    ...{ id: randomUUID(), family: 'claude' as const, label: 'x', home, kind: 'login' as const, budget: null },
    ...{ spent: 0, keyHint: null, createdAt: 0, info: null, checkedAt: null, removedAt: null },
  }
  const chats = await adapter.chats(account)
  expect(chats.map(({ sessionId, title, cwd, file }) => [sessionId, title, cwd, file]).sort()).toEqual([
    ['a', 'The real question', '/work', join(folder, 'a.jsonl')],
    ['c', 'An older kind of title', '/work', join(folder, 'c.jsonl')],
  ])
})

test('the CLIs on this computer, and whether their own logins are signed in', async () => {
  const installed = (signedIn: boolean): AgentAdapter => ({
    ...echoAdapter(),
    detect: async () => ({ path: '/opt/bin/cli', version: '1.2.3' }),
    check: async () => ({
      ...{ signedIn, email: signedIn ? 'someone@example.com' : null, plan: signedIn ? 'Max' : null },
      ...{ models: [], limits: [] },
    }),
  })
  const missing: AgentAdapter = { ...echoAdapter(), detect: async () => null }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { claude: installed(true), codex: installed(false), antigravity: missing, echo: echoAdapter() },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  expect(await client.request('agent.list', {})).toEqual([
    {
      ...{ family: 'claude', path: '/opt/bin/cli', version: '1.2.3' },
      defaultLogin: { signedIn: true, email: 'someone@example.com', plan: 'Max' },
    },
    {
      ...{ family: 'codex', path: '/opt/bin/cli', version: '1.2.3' },
      defaultLogin: { signedIn: false, email: null, plan: null },
    },
    { family: 'antigravity', path: null, version: null, defaultLogin: null },
  ])
})

test('repositories are found in the chats of Claude Code and Codex, one per repository with its worktrees', async () => {
  const { client, login, data, folder } = await setup()
  const shop = temporaryRepository()
  const worktree = join(folder, 'shop-feature')
  execFileSync('git', ['-C', shop, 'worktree', 'add', '--quiet', '-b', 'feature', worktree])
  const blog = temporaryRepository()
  const notGit = join(folder, 'notes')
  mkdirSync(join(notGit, 'deeper'), { recursive: true })
  const claude = await login('claude', 'one')
  const codex = await login('codex', 'one')
  const now = Date.now()
  claudeChat(claude.home, shop, 'c1', { title: 'Fix the login', at: now - 2 * DAY })
  claudeChat(claude.home, join(worktree), 'c2', { asked: 'Add the <b>feature</b>\nin two lines', at: now - DAY })
  claudeChat(claude.home, blog, 'c3', { at: now - 10 * DAY })
  claudeChat(claude.home, notGit, 'c4') // not in a repository
  claudeChat(claude.home, join(folder, 'gone'), 'c5') // the repository was deleted
  claudeChat(claude.home, join(data, 'workspaces/shop/task'), 'c6') // a task of Vecdo
  claudeChat(claude.home, join(shop, 'src'), 'agent-c7') // an agent that Claude started
  codexThreads(codex.home, [
    { id: 't1', cwd: join(shop, 'src'), name: 'Speed up the build', at: now - 3 * 3_600_000 },
    { id: 't2', cwd: shop, at: now - 3 * DAY, more: { parentThreadId: 't1' } }, // an agent of Codex
    { id: 't3', cwd: shop, at: now - 3 * DAY, more: { ephemeral: true } },
    { id: 't4', cwd: blog, name: 'From codex exec', at: now - 20 * DAY, more: { source: 'exec' } },
  ])
  const found = await client.request('import.scan', {})
  expect(found).toEqual([
    {
      ...{ name: basename(realpathSync(shop)), path: realpathSync(shop), worktrees: 1 },
      ...{ families: ['claude', 'codex'], chats: 3, lastUsedAt: Math.floor((now - 3 * 3_600_000) / 1_000) * 1_000 },
      projectId: null,
    },
    expect.objectContaining({ path: realpathSync(blog), worktrees: 0, families: ['claude', 'codex'], chats: 2 }),
  ])

  const project = await client.request('project.add', { id: randomUUID(), path: shop })
  // The list is kept for a minute, but the projects are always the newest.
  expect((await client.request('import.scan', {}))[0]?.projectId).toBe(project.id)
  const chats = await client.request('import.chats', { projectId: project.id })
  expect(chats.map(({ family, sessionId, title, accountId }) => [family, sessionId, title, accountId])).toEqual([
    ['codex', 't1', 'Speed up the build', codex.id],
    ['claude', 'c2', 'Add the <b>feature</b> in two lines', claude.id],
    ['claude', 'c1', 'Fix the login', claude.id],
  ])
  expect(chats[1]?.path).toBe(worktree)
})

test('codex: a version that does not know all kinds of threads lists its own choice', async () => {
  const { client, login } = await setup()
  const shop = temporaryRepository()
  const codex = await login('codex', 'one')
  writeFileSync(join(codex.home, 'older-version'), '')
  codexThreads(codex.home, [
    { id: 'interactive', cwd: shop, at: Date.now() },
    { id: 'from-exec', cwd: shop, at: Date.now(), more: { source: 'exec' } },
  ])
  const project = await client.request('project.add', { id: randomUUID(), path: shop })
  const chats = await client.request('import.chats', { projectId: project.id })
  expect(chats.map(({ sessionId }) => sessionId)).toEqual(['interactive'])
})

test('a chat of Claude Code goes on as a task in a folder of its own, and the chat stays where it is', async () => {
  const { client, login } = await setup()
  const shop = temporaryRepository()
  const claude = await login('claude', 'one')
  const old = claudeChat(claude.home, shop, 'old-chat', { title: 'Fix the login' })
  const before = readFileSync(old, 'utf8')
  const project = await client.request('project.add', { id: randomUUID(), path: shop })
  const ids = { chatId: randomUUID(), workspaceId: randomUUID(), projectId: project.id }
  const opened = await client.request('import.open', { ...ids, family: 'claude', sessionId: 'old-chat' })
  expect(opened.chat).toMatchObject({ id: ids.chatId, title: 'Fix the login', lastTurn: null })
  expect(opened.chat.continues).toMatchObject({ family: 'claude', title: 'Fix the login', path: shop })
  expect(opened.workspace).toMatchObject({ id: ids.workspaceId, projectId: project.id, branch: 'vecdo/fix-the-login' })
  // Asking again changes nothing.
  expect(await client.request('import.open', { ...ids, family: 'claude', sessionId: 'old-chat' })).toEqual(opened)

  const events = await collect(client, ids.chatId)
  const turn = { id: randomUUID(), chatId: ids.chatId, accountId: claude.id, model: 'opus', text: 'And now the logout' }
  await client.request('turn.start', turn)
  await ended(events)
  const said = textOf(events)
  expect(said).toContain('the old answer') // it has the conversation
  expect(said).toContain(`(This conversation started in ${shop}. You go on in a separate git worktree, `)
  expect(said).toContain('And now the logout')
  expect(events.find(({ event }) => event.type === 'notice')?.event).toMatchObject({
    text: expect.stringMatching(/^Continues the Claude chat "Fix the login" of \d{4}-\d\d-\d\d, from /),
  })
  expect(readFileSync(old, 'utf8')).toBe(before)
  // The next turn is a turn of this chat like any other. The fake says the whole conversation again.
  await client.request('turn.start', { ...turn, id: randomUUID(), text: 'More' })
  await ended(events, 2)
  const again = textOf(events.slice(events.findLastIndex(({ event }) => event.type === 'turn.started')))
  expect(again.split('This conversation started in')).toHaveLength(2)
  expect(again.endsWith('|More')).toBe(true)
})

test('a thread of Codex goes on as a task', async () => {
  const { client, login } = await setup()
  const shop = temporaryRepository()
  const codex = await login('codex', 'one')
  codexThreads(codex.home, [{ id: 'old-thread', cwd: shop, name: 'Speed up the build', at: Date.now() }])
  const project = await client.request('project.add', { id: randomUUID(), path: shop })
  const ids = { chatId: randomUUID(), workspaceId: randomUUID(), projectId: project.id }
  await client.request('import.open', { ...ids, family: 'codex', sessionId: 'old-thread' })
  const events = await collect(client, ids.chatId)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: ids.chatId,
    accountId: codex.id,
    model: 'm',
    text: 'Go on',
  })
  await ended(events)
  expect(textOf(events)).toMatch(/^the old thread\|\(This conversation started in .*Go on$/s)
})

test('a chat whose login is not an account yet says how to add it', async () => {
  const home = temporaryFolder()
  // The CLIs' own folders are below it. USERPROFILE is the home folder on Windows.
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  const { client } = await setup({ defaultLogins: true })
  const shop = temporaryRepository()
  claudeChat(join(home, '.claude'), shop, 'mine')
  const project = await client.request('project.add', { id: randomUUID(), path: shop })
  const [chat] = await client.request('import.chats', { projectId: project.id })
  expect(chat).toMatchObject({ sessionId: 'mine', accountId: null })
  const ids = { chatId: randomUUID(), workspaceId: randomUUID(), projectId: project.id }
  await expect(client.request('import.open', { ...ids, family: 'claude', sessionId: 'mine' })).rejects.toThrow(
    'First add the login of Claude that has this chat: vecdo accounts add claude "Main" --default',
  )
  await expect(client.request('import.open', { ...ids, family: 'claude', sessionId: 'nothing' })).rejects.toThrow(
    'This chat is not there any more',
  )
})
