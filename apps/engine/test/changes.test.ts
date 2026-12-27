import { randomUUID } from 'node:crypto'
import { cpSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type AgentEvent, type Change, type Chat, PROTOCOL_VERSION } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { Store } from '../src/store.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
const MIGRATIONS = fileURLToPath(new URL('../drizzle', import.meta.url))

/** An engine, and a client that watches it. `heard` has the changes and decisions in the order they came. */
async function setup(claude: AgentAdapter = echoAdapter({ delayMs: 0 })) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude, codex: echo, antigravity: echo },
    // The MCP server runs without the data guard here, because it only exists on macOS.
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const changes: Change[] = []
  const heard: string[] = []
  client.onDecision((decision) => heard.push(`decision ${decision.status}`))
  await client.watchEngine((change) => {
    changes.push(change)
    heard.push(change.kind === 'chat' ? `chat ${change.chat.status}` : change.kind)
  })
  return { engine, client, changes, heard }
}

const chatsIn = (changes: Change[]): Chat[] => changes.flatMap((c) => (c.kind === 'chat' ? [c.chat] : []))

/** Waits long enough for a slow computer, like the Macs of GitHub. */
const until = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 20_000, interval: 20 })

test('a client that watches the engine hears about every change, without asking again', async () => {
  const { client, changes } = await setup()
  const settings = await client.request('settings.set', { autoSwitch: true })
  const accountId = await addAccount(client, 'echo', 'Parrot')
  const checked = await client.request('account.check', { id: accountId })
  const { project, workspace, chat } = await newChat(client)
  expect(changes).toEqual([
    { kind: 'settings', settings },
    { kind: 'account', account: expect.objectContaining({ id: accountId, label: 'Parrot', info: null }) },
    { kind: 'account', account: checked },
    { kind: 'project', project },
    { kind: 'workspace', workspace },
    // Used just now, for "Recent".
    { kind: 'project', project: { ...project, usedAt: expect.any(Number) } },
    { kind: 'chat', chat },
  ])
  expect(chat).toMatchObject({ status: 'new', waitingFor: null, updatedAt: chat.createdAt })

  changes.length = 0
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: chat.id,
    accountId,
    model: 'echo',
    text: 'Hello there',
  })
  await ended(events)
  await until(() => expect(chatsIn(changes).map(({ status }) => status)).toEqual(['running', 'finished']))
  const [running, finished] = chatsIn(changes)
  expect(running?.lastTurn).toMatchObject({ status: 'running', text: 'Hello there' })
  // A list says the same as the last change.
  expect(await client.request('chat.list', {})).toEqual([finished])
  expect(finished?.updatedAt).toBe(finished?.lastTurn?.endedAt)
})

test('a chat that waits for a decision says what for, and the decision says who asks', async () => {
  const { client, changes, heard } = await setup()
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  heard.length = 0
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo' },
    text: 'ask Which colour? | Teal | Red',
  })
  const waiting = await until(() => {
    const found = chatsIn(changes).find(({ status }) => status === 'waiting')
    if (!found) throw new Error('Not waiting yet')
    return found
  })
  const [decision] = await client.request('decision.list', { status: 'waiting' })
  expect(decision).toMatchObject({ accountId, category: 'question', title: 'Which colour?' })
  expect(waiting.waitingFor).toEqual({ decisionId: decision?.id, title: 'Which colour?', category: 'question' })
  expect(await client.request('chat.list', {})).toMatchObject([{ status: 'waiting', waitingFor: waiting.waitingFor }])

  await client.request('decision.answer', { id: decision?.id ?? '', answer: 'Teal' })
  await until(() => expect(chatsIn(changes).at(-1)?.status).toBe('finished'))
  // A decision comes before the chat that names it. The account is checked again after the turn, at some point.
  expect(heard.filter((kind) => kind !== 'account')).toEqual([
    'chat running',
    'project', // used just now
    'settings', // the last used login
    'decision waiting',
    'chat waiting',
    'decision answered',
    'chat running',
    'chat finished',
  ])
  const done = chatsIn(changes).at(-1)
  expect(done?.waitingFor).toBeNull()
  expect(done?.updatedAt).toBe(done?.lastTurn?.endedAt)
})

test('the account that goes on at a limit is in the chat, and asks as itself', async () => {
  const limited: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      return {
        stop() {},
        events: (async function* (): AsyncGenerator<AgentEvent> {
          if (input.account.label === 'First') {
            yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
            return
          }
          const answer = await input.ask({ title: 'Go on?', detail: null, options: [], multiple: false })
          yield { type: 'text.delta', text: answer }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  const { client, changes } = await setup(limited)
  await client.request('settings.set', { autoSwitch: true })
  const first = await addAccount(client, 'claude', 'First', temporaryFolder())
  const second = await addAccount(client, 'claude', 'Second', temporaryFolder())
  const { chat } = await newChat(client)
  changes.length = 0
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: first, model: 'echo', text: 'Go' })
  const asked = await until(async () => {
    const [decision] = await client.request('decision.list', { status: 'waiting' })
    if (!decision) throw new Error('Nothing asked yet')
    return decision
  })
  expect(asked.accountId).toBe(second)
  expect(chatsIn(changes).at(-1)).toMatchObject({ status: 'waiting', lastTurn: { accountId: second } })
  await client.request('decision.answer', { id: asked.id, answer: 'Yes' })
  await until(() => expect(chatsIn(changes).at(-1)?.status).toBe('finished'))
  expect(chatsIn(changes).map(({ status, lastTurn }) => `${status} ${lastTurn?.accountId === first ? 1 : 2}`)).toEqual([
    'running 1',
    'running 2', // the switch
    'waiting 2',
    'running 2',
    'finished 2',
  ])
})

test('servers with tools are heard about when they are added, connect and are removed', async () => {
  const { client, changes } = await setup()
  const server = await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: NOTES })
  expect(server.status).toBe('connected')
  const servers = changes.flatMap((c) => (c.kind === 'mcp' ? [c.server] : []))
  expect(servers.map(({ status }) => status)).toEqual(['waiting', 'connected'])
  expect(servers.at(-1)).toEqual(server)
  await client.request('mcp.remove', { id: server.id })
  await until(() => expect(changes.at(-1)).toEqual({ kind: 'removed', what: 'mcp', id: server.id }))
})

test('only clients that ask for changes get them', async () => {
  const { engine, client, changes } = await setup()
  const raw = new WebSocket(engine.url)
  onTestFinished(() => raw.close())
  const types: string[] = []
  raw.addEventListener('message', (message) => types.push(JSON.parse(String(message.data)).type))
  await new Promise((resolve) => raw.addEventListener('open', resolve, { once: true }))
  raw.send(JSON.stringify({ id: 1, method: 'hello', params: { protocol: PROTOCOL_VERSION, token: engine.token } }))
  await until(() => expect(types).toEqual(['result']))
  await client.request('settings.set', { review: false })
  await until(() => expect(changes).toHaveLength(1))
  // Messages come in order, so a change for this client would have come before this answer.
  raw.send(JSON.stringify({ id: 2, method: 'settings.get', params: {} }))
  await until(() => expect(types).toEqual(['result', 'result']))
})

test('decisions of older versions get the account that their turn ended with', () => {
  const folder = temporaryFolder()
  const older = join(folder, 'migrations')
  for (const name of readdirSync(MIGRATIONS).filter((name) => !name.endsWith('_decision_account'))) {
    cpSync(join(MIGRATIONS, name), join(older, name), { recursive: true })
  }
  const file = join(folder, 'data.db')
  const sqlite = new Database(file)
  migrate(drizzle({ client: sqlite }), { migrationsFolder: older })
  const [account, project, workspace, chat, turn, decision] = Array.from({ length: 6 }, () => randomUUID())
  sqlite.exec(`
    INSERT INTO account (id, family, label, created_at) VALUES ('${account}', 'claude', 'Old', 1);
    INSERT INTO project (id, name, path, created_at) VALUES ('${project}', 'shop', '/shop', 1);
    INSERT INTO workspace (id, project_id, name, branch, path, created_at)
      VALUES ('${workspace}', '${project}', 'old', 'vecdo/old', '/old', 1);
    INSERT INTO chat (id, workspace_id, title, created_at) VALUES ('${chat}', '${workspace}', 'Old', 1);
    INSERT INTO turn (id, chat_id, account_id, model, text, status, created_at)
      VALUES ('${turn}', '${chat}', '${account}', 'm', 'Push it', 'finished', 1);
    INSERT INTO decision (id, chat_id, turn_id, category, title, options, multiple, status, created_at)
      VALUES ('${decision}', '${chat}', '${turn}', 'push', 'Push?', '[]', 0, 'dropped', 1);
  `)
  sqlite.close()
  const store = new Store(file)
  onTestFinished(() => store.close())
  expect(store.listDecisions({})).toMatchObject([{ id: decision, accountId: account }])
})

test('a chat gets another title, and watching clients hear it', async () => {
  const { client, changes } = await setup()
  const { chat, workspace } = await newChat(client)
  changes.length = 0
  const renamed = await client.request('chat.rename', { id: chat.id, title: '  Upgrade Next.js ' })
  expect(renamed).toMatchObject({ id: chat.id, title: 'Upgrade Next.js', status: 'new' })
  const task = { ...workspace, name: 'Upgrade Next.js' }
  await until(() =>
    expect(changes).toEqual([
      { kind: 'workspace', workspace: task },
      { kind: 'chat', chat: renamed },
    ]),
  )
  expect(await client.request('chat.list', {})).toEqual([renamed])
  // The task is called so too, for the board and the questions, and keeps its branch and folder. Another chat names itself.
  expect(await client.request('workspace.list', {})).toEqual([task])
  const second = { id: randomUUID(), workspaceId: workspace.id, title: 'Second' }
  await client.request('chat.create', second)
  await client.request('chat.rename', { id: second.id, title: 'Its review' })
  expect(await client.request('workspace.list', {})).toEqual([task])
  await expect(client.request('chat.rename', { id: chat.id, title: '  ' })).rejects.toMatchObject({ code: 'invalid' })
  await expect(client.request('chat.rename', { id: randomUUID(), title: 'Nothing' })).rejects.toMatchObject({
    code: 'not_found',
  })
})

test('what the user has seen of a chat goes up to its newest event and never back, and watching clients hear it', async () => {
  const { client, changes } = await setup()
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  expect(chat).toMatchObject({ lastSeq: 0, readSeq: 0 })
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: chat.id,
    accountId,
    model: 'echo',
    text: 'Hello there',
  })
  await ended(events)
  const [done] = await client.request('chat.list', {})
  const last = done?.lastSeq ?? 0
  expect(last).toBeGreaterThan(2)
  expect(done?.readSeq).toBe(0)

  changes.length = 0
  const seen = await client.request('chat.read', { id: chat.id, seq: 2 })
  expect(seen).toMatchObject({ readSeq: 2, lastSeq: last })
  // The account is checked again after the turn too, which may come meanwhile.
  await until(() => expect(chatsIn(changes)).toEqual([seen]))
  // The same again, or less, changes nothing and tells nobody.
  expect(await client.request('chat.read', { id: chat.id, seq: 2 })).toEqual(seen)
  expect(await client.request('chat.read', { id: chat.id, seq: 1 })).toEqual(seen)
  // Never past the newest event.
  const all = await client.request('chat.read', { id: chat.id, seq: last + 10 })
  expect(all).toMatchObject({ readSeq: last, lastSeq: last })
  await until(() => expect(chatsIn(changes)).toEqual([seen, all]))
  expect(await client.request('chat.list', {})).toEqual([all])
  await expect(client.request('chat.read', { id: randomUUID(), seq: 1 })).rejects.toMatchObject({ code: 'not_found' })
})

test('marking a chat as unread moves readSeq behind lastSeq idempotently, and marking read restores it', async () => {
  const { client, changes } = await setup()
  const accountId = await addAccount(client, 'echo')
  const { chat: empty } = await newChat(client)
  // An empty chat stays readSeq 0 and sends no change event.
  changes.length = 0
  expect(await client.request('chat.unread', { id: empty.id })).toMatchObject({ lastSeq: 0, readSeq: 0 })
  expect(chatsIn(changes)).toEqual([])

  const events = await collect(client, empty.id)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: empty.id,
    accountId,
    model: 'echo',
    text: 'Hello there',
  })
  await ended(events)
  const [done] = await client.request('chat.list', {})
  const last = done?.lastSeq ?? 0
  expect(last).toBeGreaterThan(2)
  const seen = await client.request('chat.read', { id: empty.id, seq: last })
  expect(seen).toMatchObject({ readSeq: last, lastSeq: last })

  changes.length = 0
  const unread = await client.request('chat.unread', { id: empty.id })
  expect(unread).toMatchObject({ readSeq: last - 1, lastSeq: last })
  await until(() => expect(chatsIn(changes)).toEqual([unread]))

  // Calling chat.unread again while already unread changes nothing and notifies nobody.
  changes.length = 0
  expect(await client.request('chat.unread', { id: empty.id })).toEqual(unread)
  expect(chatsIn(changes)).toEqual([])

  // Marking read again restores readSeq === lastSeq and notifies watching clients.
  const readAgain = await client.request('chat.read', { id: empty.id, seq: last })
  expect(readAgain).toMatchObject({ readSeq: last, lastSeq: last })
  await until(() => expect(chatsIn(changes)).toEqual([readAgain]))

  await expect(client.request('chat.unread', { id: randomUUID() })).rejects.toMatchObject({ code: 'not_found' })
})

test('post-turn events emit chat changes so clients keep current lastSeq for read and unread', async () => {
  const { client, changes } = await setup()
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: chat.id,
    accountId,
    model: 'echo',
    text: 'Hello there',
  })
  await ended(events)
  const [done] = await client.request('chat.list', {})
  const last = done?.lastSeq ?? 0
  if (!done?.lastTurn) throw new Error('Expected finished turn')
  await client.request('chat.read', { id: chat.id, seq: last })

  changes.length = 0
  await client.request('turn.undo', { id: done.lastTurn.id })
  await until(() =>
    expect(chatsIn(changes)).toEqual([expect.objectContaining({ id: chat.id, lastSeq: last + 1, readSeq: last })]),
  )

  // Clamping with MAX_SAFE_INTEGER and chat.unread operate against the new post-turn lastSeq.
  const readClamped = await client.request('chat.read', { id: chat.id, seq: Number.MAX_SAFE_INTEGER })
  expect(readClamped).toMatchObject({ id: chat.id, lastSeq: last + 1, readSeq: last + 1 })

  changes.length = 0
  const markedUnread = await client.request('chat.unread', { id: chat.id })
  expect(markedUnread).toMatchObject({ id: chat.id, lastSeq: last + 1, readSeq: last })
  await until(() => expect(chatsIn(changes)).toEqual([markedUnread]))
})

test('the chats of older versions count as seen up to their newest event', () => {
  const folder = temporaryFolder()
  const older = join(folder, 'migrations')
  for (const name of readdirSync(MIGRATIONS).filter((name) => !name.endsWith('_chat-read'))) {
    cpSync(join(MIGRATIONS, name), join(older, name), { recursive: true })
  }
  const file = join(folder, 'data.db')
  const sqlite = new Database(file)
  migrate(drizzle({ client: sqlite }), { migrationsFolder: older })
  const [account, project, workspace, talked, empty, turn] = Array.from({ length: 6 }, () => randomUUID())
  const event = (seq: number) =>
    `INSERT INTO event (chat_id, seq, turn_id, at, event) VALUES ('${talked}', ${seq}, '${turn}', 1, '{"type":"text.delta","text":"Hi"}');`
  sqlite.exec(`
    INSERT INTO account (id, family, label, created_at) VALUES ('${account}', 'claude', 'Old', 1);
    INSERT INTO project (id, name, path, created_at) VALUES ('${project}', 'shop', '/shop', 1);
    INSERT INTO workspace (id, project_id, name, branch, path, created_at)
      VALUES ('${workspace}', '${project}', 'old', 'vecdo/old', '/old', 1);
    INSERT INTO chat (id, workspace_id, title, created_at) VALUES ('${talked}', '${workspace}', 'Old', 1);
    INSERT INTO chat (id, workspace_id, title, created_at) VALUES ('${empty}', '${workspace}', 'New', 2);
    INSERT INTO turn (id, chat_id, account_id, model, text, status, created_at)
      VALUES ('${turn}', '${talked}', '${account}', 'm', 'Hello', 'finished', 1);
    ${event(1)} ${event(2)} ${event(3)}
  `)
  sqlite.close()
  const store = new Store(file)
  onTestFinished(() => store.close())
  expect(store.listChats().map(({ id, lastSeq, readSeq }) => ({ id, lastSeq, readSeq }))).toEqual([
    { id: talked, lastSeq: 3, readSeq: 3 },
    { id: empty, lastSeq: 0, readSeq: 0 },
  ])
})

test('what is left of an account is checked again after it has worked', async () => {
  const { client, changes } = await setup()
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  changes.length = 0
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'Hi' })
  await ended(events)
  const checked = await until(() => {
    const found = changes.flatMap((c) => (c.kind === 'account' && c.account.checkedAt !== null ? [c.account] : []))
    if (found.length === 0) throw new Error('Not checked yet')
    return found
  })
  expect(checked[0]).toMatchObject({ id: accountId, info: { signedIn: true } })
})

test('a sign-in is known from a check after it, not from one that started before', async () => {
  let signedIn = false
  const answers: (() => void)[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const slow: AgentAdapter = {
    ...echo,
    async check(account, key) {
      const known = signedIn // what the CLI knows when it is asked
      await new Promise<void>((resolve) => answers.push(resolve))
      return { ...(await echo.check(account, key)), signedIn: known }
    },
    async login() {
      signedIn = true
    },
  }
  const { client } = await setup(slow)
  const id = await addAccount(client, 'claude', 'Slow', temporaryFolder())
  const before = client.request('account.check', { id })
  await until(() => expect(answers).toHaveLength(1))
  const login = client.request('account.login', { id })
  await until(() => expect(signedIn).toBe(true))
  answers[0]?.()
  expect((await before).info?.signedIn).toBe(false)
  // The CLI is asked again only after the first check has ended, so one account is checked once at a time.
  await until(() => expect(answers).toHaveLength(2))
  answers[1]?.()
  expect((await login).info?.signedIn).toBe(true)
})

test('a chat keeps how full its context window is, for a client that comes late, and the size it knows', async () => {
  const counting: AgentAdapter = {
    ...echoAdapter(),
    run: (input) => ({
      stop() {},
      events: (async function* (): AsyncGenerator<AgentEvent> {
        if (input.text.includes('Count')) yield { type: 'context.updated', usedTokens: 1_200, windowTokens: 200_000 }
        yield { type: 'text.delta', text: 'Done.' }
        // Like Claude Code before its result: the size is not said, so the one known stays.
        yield { type: 'context.updated', usedTokens: 1_800, windowTokens: null }
        yield { type: 'turn.finished' }
      })(),
    }),
  }
  const { client, changes } = await setup(counting)
  const accountId = await addAccount(client, 'claude', 'Counter', temporaryFolder())
  const { chat } = await newChat(client)
  expect(chat.context).toBeNull()
  const events = await collect(client, chat.id)
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm', text: 'Count' })
  await ended(events)
  expect(events.filter(({ event }) => event.type === 'context.updated')).toHaveLength(2)
  // A client that watches hears the new numbers at once, also in the middle of a turn.
  const used = () => chatsIn(changes).map(({ context }) => context?.usedTokens ?? null)
  await until(() => expect(used()).toEqual([null, null, 1_200, 1_800, 1_800]))
  const [late] = await client.request('chat.list', {})
  expect(late?.context).toEqual({ usedTokens: 1_800, windowTokens: 200_000, at: expect.any(Number) })

  // A new chat of the same model knows the size before its CLI says it; one of another model does not.
  const sizeIn = async (model: string) => {
    const { chat: next } = await newChat(client)
    const heard = await collect(client, next.id)
    await client.request('turn.start', { id: randomUUID(), chatId: next.id, accountId, model, text: 'Go on' })
    await ended(heard)
    const all = await client.request('chat.list', {})
    return all.find(({ id }) => id === next.id)?.context?.windowTokens
  }
  expect(await sizeIn('m')).toBe(200_000)
  expect(await sizeIn('other')).toBeNull()
})
