import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Family } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter, claudeParser } from '../src/adapters/claude.ts'
import { CodexAdapter, codexParser } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, isAlive, newChat, temporaryFolder, textOf } from './helpers.ts'

const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]

/** An engine with stand-ins for both CLIs and two accounts of each. */
async function setup() {
  const folder = temporaryFolder()
  const guard = vi.fn((command: string[], _writable: string[]) => command)
  const engine = await startEngine(join(folder, 'data'), {
    claude: new ClaudeAdapter({ guard, historyDir: join(folder, 'data/history'), command: fake('claude') }),
    codex: new CodexAdapter({ guard, command: fake('codex') }),
    echo: echoAdapter(),
  })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const account = (family: Family, name: string) => {
    const home = join(folder, `${family}-${name}`)
    mkdirSync(home)
    return addAccount(client, family, name, home)
  }
  const { chat, workspace, project } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (accountId: string, text: string) => {
    const from = events.length
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text })
    await ended(events, ++turns)
    return { id, events: events.slice(from), text: textOf(events.slice(from)), end: events.at(-1)?.event }
  }
  return { folder, guard, client, account, chat, workspace, project, events, say }
}

test.each(['claude', 'codex'] as const)('%s: a second account continues the conversation, and back', async (family) => {
  const { account, say } = await setup()
  const [one, two] = [await account(family, 'one'), await account(family, 'two')]
  const first = await say(one, 'a')
  expect(first.text).toBe('a')
  expect(first.events.filter((e) => e.event.type === 'session.started')).toHaveLength(1)
  const second = await say(two, 'b')
  expect(second.text).toBe('a|b')
  expect(second.events.filter((e) => e.event.type === 'session.started')).toHaveLength(0)
  expect((await say(one, 'c')).text).toBe('a|b|c')
})

test('a chat with a conversation does not move to another kind of agent', async () => {
  const { account, say } = await setup()
  await say(await account('claude', 'one'), 'a')
  await expect(say(await account('codex', 'one'), 'b')).rejects.toMatchObject({ code: 'invalid' })
})

test.each(['claude', 'codex'] as const)('%s: a reached limit is reported as such', async (family) => {
  const { account, say } = await setup()
  expect((await say(await account(family, 'one'), 'limit')).end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
})

test.each(['claude', 'codex'] as const)('%s: a turn can be stopped, and the chat goes on', async (family) => {
  const { client, account, chat, events, say } = await setup()
  const accountId = await account(family, 'one')
  await say(accountId, 'a')
  const id = randomUUID()
  await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text: 'wait' })
  await new Promise((resolve) => setTimeout(resolve, 500))
  const before = Date.now()
  expect((await client.request('turn.stop', { id })).status).toBe('stopped')
  expect(Date.now() - before).toBeLessThan(3_000) // it listened, so it was not killed
  await ended(events, 2)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
})

test('an agent that does not react to a stop is killed together with what it started', async () => {
  const { folder, client, account, chat } = await setup()
  const pidFile = join(folder, 'pid')
  const params = { id: randomUUID(), chatId: chat.id, accountId: await account('claude', 'one'), model: 'any' }
  await client.request('turn.start', { ...params, text: `hang ${pidFile}` })
  await vi.waitFor(() => expect(existsSync(pidFile)).toBe(true), { timeout: 5_000 })
  const pid = Number(readFileSync(pidFile, 'utf8'))
  expect(isAlive(pid)).toBe(true)
  expect((await client.request('turn.stop', { id: params.id })).status).toBe('stopped')
  expect(isAlive(pid)).toBe(false)
}, 20_000)

test('agents do not see variables that would change the account', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'costs money')
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'another login')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { account, say } = await setup()
  const names = JSON.parse((await say(await account('claude', 'one'), 'environment')).text)
  expect(names.sort()).toEqual(['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CONFIG_DIR'])
})

test('the guard opens the workspace, the commits of the project and the account, nothing else', async () => {
  const { folder, guard, account, workspace, project, say } = await setup()
  await say(await account('claude', 'one'), 'a')
  await say(await account('claude', 'two'), 'b')
  const [, writable] = guard.mock.lastCall ?? []
  const history = join(folder, 'data/history/claude', workspace.path.replace(/[^a-zA-Z0-9]/g, '-'))
  expect(writable).toEqual([workspace.path, join(project.path, '.git'), history, join(folder, 'claude-two')])
})

test('what the CLI said is kept word for word', async () => {
  const { folder, account, say } = await setup()
  const { id } = await say(await account('claude', 'one'), 'limit')
  const log = readFileSync(join(folder, 'data/logs', `${id}.jsonl`), 'utf8')
  expect(log).toContain('"error":"rate_limit"')
})

test('codex: a question of the agent does not block the turn', async () => {
  const { account, say } = await setup()
  expect((await say(await account('codex', 'one'), 'question')).end).toMatchObject({
    type: 'turn.failed',
    message: 'No answer: Not supported by this client',
  })
})

test.each([
  ['claude', 'max'],
  ['codex', 'plus'],
] as const)('%s: the status of an account comes from the CLI', async (family, plan) => {
  const { client, account, say } = await setup()
  const [inside, outside] = [await account(family, 'one'), await account(family, 'signed-out')]
  const status = (id: string) => client.request('account.status', { id })
  expect(await status(inside)).toEqual({ signedIn: true, email: 'someone@example.com', plan })
  expect(await status(outside)).toEqual({ signedIn: false, email: null, plan: null })
  if (family === 'codex') expect((await say(outside, 'a')).end).toMatchObject({ type: 'turn.failed', reason: 'auth' })
})

// The messages below are shortened copies of what the real CLIs sent (claude 2.1.336, codex 0.174.0).

const parseAll = (parse: (line: string) => unknown[], messages: object[]) =>
  messages.flatMap((message) => parse(JSON.stringify(message)))

const assistant = (content: object, error?: string) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { role: 'assistant', content: [content] },
  ...(error ? { error } : {}),
})
const stream = (event: object, parent: string | null = null) => ({
  type: 'stream_event',
  parent_tool_use_id: parent,
  event,
})
const textStart = stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
const textDelta = (text: string, parent: string | null = null) =>
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent)

test('claude: tools, text and the end of a turn', () => {
  const events = parseAll(claudeParser('/work', null), [
    { type: 'system', subtype: 'init', session_id: 's1', model: 'claude-haiku-5-5' },
    { type: 'system', subtype: 'status', status: 'requesting' },
    textStart,
    textDelta('I will '),
    textDelta('look.'),
    assistant({ type: 'text', text: 'I will look.' }),
    assistant({ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/work/src/a.txt', content: 'hi\n' } }),
    { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } },
    assistant({ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls missing', description: 'List' } }),
    {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'Exit code 1' }] },
    },
    textDelta('from an agent that Claude started', 't3'),
    textStart,
    textDelta('Done.'),
    { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Done.' },
  ])
  expect(events).toEqual([
    { type: 'session.started', nativeSessionId: 's1' },
    { type: 'text.delta', text: 'I will ' },
    { type: 'text.delta', text: 'look.' },
    { type: 'tool.started', id: 't1', kind: 'edit', title: 'src/a.txt' },
    { type: 'tool.finished', id: 't1', ok: true },
    { type: 'tool.started', id: 't2', kind: 'command', title: 'ls missing' },
    { type: 'tool.finished', id: 't2', ok: false },
    { type: 'text.delta', text: '\n\nDone.' },
    { type: 'turn.finished' },
  ])
})

test.each([
  ['rate_limit', "You've hit your weekly limit · resets 9am (Asia/Bangkok)", 'limit'],
  ['authentication_failed', 'Not logged in · Please run /login', 'auth'],
  ['model_not_found', "There's an issue with the selected model (claude-nope-9).", 'model_unavailable'],
  ['server_error', 'Overloaded', 'other'],
])('claude: the error %s', (error, message, reason) => {
  const events = parseAll(claudeParser('/work', 's1'), [
    { type: 'system', subtype: 'init', session_id: 's1' },
    assistant({ type: 'text', text: message }, error),
    { type: 'result', subtype: 'success', is_error: true, result: message },
  ])
  expect(events).toEqual([{ type: 'turn.failed', reason, message }])
})

test('claude: lines that are not JSON are skipped', () => {
  expect(claudeParser('/work', null)('[claude-code:unrecognized_model] {"model":')).toEqual([])
})

test('codex: tools, text and the end of a turn', () => {
  const item = (phase: 'started' | 'completed', value: object) => ({ method: `item/${phase}`, params: { item: value } })
  const command = { type: 'commandExecution', id: 'c1', command: "/bin/zsh -lc 'ls missing.txt'" }
  const actions = { commandActions: [{ type: 'listFiles', command: 'ls missing.txt' }] }
  const edit = { type: 'fileChange', id: 'e1', changes: [{ path: '/work/src/a.ts' }, { path: '/work/b.ts' }] }
  const delta = (itemId: string, text: string) => ({
    method: 'item/agentMessage/delta',
    params: { itemId, delta: text },
  })
  const events = [
    { method: 'turn/started', params: { turn: { id: 'turn' } } },
    item('started', { type: 'userMessage', id: 'u1' }),
    item('started', { type: 'agentMessage', id: 'm1', text: '' }),
    delta('m1', 'I’ll run it.'),
    item('completed', { type: 'agentMessage', id: 'm1', text: 'I’ll run it.' }),
    item('started', { ...command, ...actions, status: 'inProgress' }),
    item('completed', { ...command, ...actions, status: 'failed', exitCode: 1 }),
    item('started', { ...edit, status: 'inProgress' }),
    item('completed', { ...edit, status: 'completed' }),
    { method: 'thread/tokenUsage/updated', params: {} },
    item('started', { type: 'agentMessage', id: 'm2', text: '' }),
    delta('m2', 'Done.'),
    { method: 'turn/completed', params: { turn: { status: 'completed', error: null } } },
  ].flatMap(codexParser('/work'))
  expect(events).toEqual([
    { type: 'text.delta', text: 'I’ll run it.' },
    { type: 'tool.started', id: 'c1', kind: 'command', title: 'ls missing.txt' },
    { type: 'tool.finished', id: 'c1', ok: false },
    { type: 'tool.started', id: 'e1', kind: 'edit', title: 'src/a.ts, b.ts' },
    { type: 'tool.finished', id: 'e1', ok: true },
    { type: 'text.delta', text: '\n\nDone.' },
    { type: 'turn.finished' },
  ])
})

test.each([
  ['usageLimitExceeded', 'limit'],
  ['modelNotFound', 'model_unavailable'],
  ['unauthorized', 'auth'],
  [{ httpConnectionFailed: { httpStatusCode: 401 } }, 'auth'],
  [{ httpConnectionFailed: { httpStatusCode: 500 } }, 'other'],
  [null, 'other'],
])('codex: the error %j', (codexErrorInfo, reason) => {
  const turn = { status: 'failed', error: { message: 'It failed', codexErrorInfo } }
  expect(codexParser('/work')({ method: 'turn/completed', params: { turn } })).toEqual([
    { type: 'turn.failed', reason, message: 'It failed' },
  ])
})
