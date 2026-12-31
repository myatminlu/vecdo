import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { CONVERSATION_LOST } from '../src/adapter.ts'
import { setup } from './adapters-setup.ts'
import { collect, ended, isAlive, newChat, STOPS_WITHIN_MS, temporaryFolder, textOf } from './helpers.ts'

// A conversation goes on: with another account, another agent, after a stop and after a limit. The rest of what the
// adapters do is in adapters.test.ts.

test.each(['claude', 'codex'] as const)('%s: a second account continues the conversation, and back', async (family) => {
  const { account, say } = await setup()
  const [one, two] = [await account(family, 'one'), await account(family, 'two')]
  const first = await say(one, 'a')
  expect(first.text).toBe('a')
  const session = (events: ChatEvent[]) => events.filter(({ event }) => event.type === 'session.started')
  expect(session(first.events)).toHaveLength(1)
  const second = await say(two, 'b')
  expect(second.text).toBe('a|b')
  expect(session(second.events).map((e) => e.event)).toEqual(session(first.events).map((e) => e.event))
  expect((await say(one, 'c')).text).toBe('a|b|c')
})

// The strength of Vecdo, also on Windows, where Antigravity keeps its conversations in its account's own folder: the work
// goes on with its context when the chat moves to another CLI, and each CLI goes on with its own conversation.
test.each([
  ['claude', 'codex', 'darwin'],
  ['codex', 'claude', 'darwin'],
  ['claude', 'antigravity', 'darwin'],
  ['antigravity', 'codex', 'darwin'],
  ['codex', 'antigravity', 'darwin'],
  ['codex', 'antigravity', 'win32'],
  ['antigravity', 'codex', 'win32'],
  ['claude', 'antigravity', 'win32'],
] as const)('a chat moves from %s to %s and back, with Antigravity as on %s', async (first, second, platform) => {
  const { client, account, workspace, say } = await setup({ platform })
  const [here, there] = [await account(first, 'one'), await account(second, 'one')]
  // On Windows Antigravity signs in once in its own folder.
  for (const [family, id] of [
    [first, here],
    [second, there],
  ] as const) {
    if (family === 'antigravity' && platform === 'win32') await client.request('account.login', { id })
  }
  const notices = (events: ChatEvent[]) => events.filter(({ event }) => event.type === 'notice')
  await say(here, 'a')
  const moved = await say(there, 'b')
  // The new one gets no conversation, but is told where it is.
  expect(moved.text).toMatch(/^\(You do not have the earlier conversation of this task\..*conversation\.md.*\|b$/s)
  expect(notices(moved.events)).toHaveLength(1)
  const conversation = readFileSync(join(workspace.path, '.context/task/conversation.md'), 'utf8')
  expect(conversation).toMatch(new RegExp(`## 1\\. .*, ${first} any, finished\n\n\\*\\*User:\\*\\* a\n\na\n`))
  // With its own conversation, only once.
  const again = await say(there, 'c')
  expect(again.text.slice(moved.text.length)).toBe('|c')
  expect(notices(again.events)).toHaveLength(0)

  const back = await say(here, 'd')
  expect(back.text).toMatch(/^a\|\(Another agent has worked on this task after your last turn\. .*"## 1\."[^|]*\|\|d$/)
  expect(notices(back.events)).toHaveLength(0)
  expect((await say(here, 'e')).text).toBe(`${back.text}|e`)
  const last = (await say(there, 'f')).text
  expect(last.slice(again.text.length)).toMatch(/^\|\(Another agent .*"## 3\."[^|]*\|\|f$/)
})

test('a second account of the new agent gets its conversation, not the one of the old agent', async () => {
  const { account, say } = await setup()
  await say(await account('claude', 'one'), 'a')
  const { text } = await say(await account('codex', 'one'), 'b')
  expect((await say(await account('codex', 'two'), 'c')).text).toBe(`${text}|c`)
})

test.each(['claude', 'codex', 'antigravity'] as const)('%s: a reached limit is reported as such', async (family) => {
  const { account, say } = await setup()
  expect((await say(await account(family, 'one'), 'limit')).end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
})

test.each(['claude', 'codex', 'antigravity'] as const)(
  '%s: a turn can be stopped, and the chat goes on',
  async (family) => {
    const { client, account, chat, events, say } = await setup()
    const accountId = await account(family, 'one')
    await say(accountId, 'a')
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text: 'wait' })
    await new Promise((resolve) => setTimeout(resolve, 500))
    const before = Date.now()
    expect((await client.request('turn.stop', { id })).status).toBe('stopped')
    expect(Date.now() - before).toBeLessThan(STOPS_WITHIN_MS) // it listened, so it was not killed
    await ended(events, 2)
    expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
  },
)

/** What was written for a turn that was stopped before any agent had begun with it, as it comes once more. */
const NEVER_BEGAN =
  '(This was written for a turn that was cut off before any agent had begun with it, by the user. So you have not got it yet, and nothing of it is done. Whoever stopped it may not want it any more: do it only when what comes now asks for it.)||wait||(That was it. This comes now:)||'
/** What Vecdo says before each message after a stop, so that the agent takes up nothing by itself. */
const STOPPED =
  '(Vecdo, the app: at … the user had stopped the work here. When this message only asks something, answer it, change nothing, and it stays so. Go on with the work only as far as the message asks for it.)||'
/** And of its last turn, which did nothing but answer after a stop. */
const ONLY_ANSWERED = '(The user had stopped the work here before your last turn, which only answered them.)||'

test.each(['claude', 'codex'] as const)(
  '%s: a stop at any moment of the start works and loses nothing',
  async (family) => {
    const { client, account, chat, events, say } = await setup()
    const accounts = [await account(family, 'one'), await account(family, 'two')] as const
    let all = (await say(accounts[0], 'a')).text
    let turns = 1
    for (const [n, delay] of [0, 50, 100, 150, 200, 300].entries()) {
      // Every time the other account has to take over the conversation first.
      const accountId = accounts[n % 2 ? 0 : 1]
      const turn = { chatId: chat.id, accountId, model: 'any' }
      const id = randomUUID()
      await client.request('turn.start', { ...turn, id, text: 'wait' })
      await new Promise((resolve) => setTimeout(resolve, delay))
      const before = Date.now()
      expect((await client.request('turn.stop', { id })).status, `after ${delay} ms`).toBe('stopped')
      expect(Date.now() - before, `after ${delay} ms`).toBeLessThan(STOPS_WITHIN_MS)
      await ended(events, ++turns)

      const from = events.length
      await client.request('turn.start', { ...turn, id: randomUUID(), text: 'b' })
      await ended(events, ++turns)
      // Stopped before any agent had begun with it, what was written comes once more before what is written next. Then the
      // last that the agent did itself is its answer after the stop before, which it is told.
      const said = textOf(events.slice(from))
      expect(said.startsWith(`${all}|`), `after ${delay} ms`).toBe(true)
      const told = said.slice(all.length + 1).replace(/\bat \d{4}(-\d\d){2} \d\d:\d\d the user/, 'at … the user')
      const again = `${n > 0 ? ONLY_ANSWERED : ''}${NEVER_BEGAN}`
      expect([`${STOPPED}b`, `${again}${STOPPED}b`], `after ${delay} ms`).toContain(told)
      all = said
    }
  },
  60_000,
)

test.each([
  ['claude', 'data/history'],
  ['codex', 'codex-one/sessions'],
  ['antigravity', 'data/antigravity'],
] as const)(
  '%s: when the conversation is gone, the agent reads the notes and the user hears about it',
  async (family, history) => {
    const { folder, account, homeOf, say } = await setup()
    const one = await account(family, 'one')
    await say(one, 'a')
    // On Windows Antigravity keeps them in the account's own folder, beside its login.
    const own = family === 'antigravity' && process.platform === 'win32' ? await homeOf(one) : null
    rmSync(own ? join(own, 'agy', 'conversations') : join(folder, history), { recursive: true })
    const { text, events } = await say(one, 'b')
    expect(text).toMatch(/^\(You do not have the earlier conversation .*brief\.md.*\|b$/s)
    expect(events.map((e) => e.event)).toContainEqual({ type: 'notice', text: expect.stringContaining('not found') })
  },
)

// A conversation of Antigravity that it cannot go on with in the account's folder: from before it kept them there on
// Windows, of an account that was removed since, or one that agy cannot load. The turn goes on with the notes.
test.each(['the old place', 'another account', 'a broken one'] as const)(
  'antigravity on Windows: a conversation from %s goes on as a new one with the notes, and the turn does not fail',
  async (how) => {
    const folder = temporaryFolder()
    let engine = await setup({ platform: how === 'the old place' ? 'darwin' : 'win32', folder })
    const signIn = (id: string) => engine.client.request('account.login', { id })
    let id = await engine.account('antigravity', 'one')
    if (how !== 'the old place') await signIn(id)
    expect((await engine.say(id, 'a')).text).toBe('a')
    if (how === 'the old place') {
      await engine.close()
      const { chat, workspace, project } = engine
      engine = await setup({ platform: 'win32', folder, again: { chat, workspace, project, turns: 1 } })
      await signIn(id)
    } else if (how === 'another account') {
      await engine.client.request('account.remove', { id })
      id = await engine.account('antigravity', 'two')
      await signIn(id)
    } else {
      const conversations = join(folder, 'data', 'accounts', id, 'agy', 'conversations')
      for (const name of readdirSync(conversations)) writeFileSync(join(conversations, name), 'broken')
    }
    const { text, events, end } = await engine.say(id, 'b')
    expect(end).toMatchObject({ type: 'turn.finished' })
    expect(text).toMatch(/^\(You do not have the earlier conversation .*brief\.md.*\|b$/s)
    expect(events.map((e) => e.event)).toContainEqual({ type: 'notice', text: CONVERSATION_LOST })
    // From then on with its own conversation.
    const again = await engine.say(id, 'c')
    expect(again.text).toBe(`${text}|c`)
    expect(again.events.filter(({ event }) => event.type === 'notice')).toEqual([])
  },
)

test('an agent that does not react to a stop is killed together with what it started', async () => {
  const { folder, client, account, chat } = await setup()
  const pidFile = join(folder, 'pid')
  const params = { id: randomUUID(), chatId: chat.id, accountId: await account('claude', 'one'), model: 'any' }
  await client.request('turn.start', { ...params, text: `hang ${pidFile}` })
  // A slow computer takes long to start the agent, and the file is there before the number in it is.
  const started = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0)
  await vi.waitFor(() => expect(started()).toBeGreaterThan(0), { timeout: 30_000 })
  const pid = started()
  expect(isAlive(pid)).toBe(true)
  expect((await client.request('turn.stop', { id: params.id })).status).toBe('stopped')
  // The kill reaches it at once, but a slow computer takes a moment until it is gone.
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: 20_000 })
}, 70_000)

test('a task ends and can be stopped, also while a program that its agent left holds the output of the agent', async () => {
  const { folder, client, account, close } = await setup()
  // The task whose agent breaks off is tried again by itself. That waits here until long after Stop: on a slow Windows,
  // where what an agent left ends with it, the next try had finished before Stop came.
  vi.stubEnv('VECDO_RETRY_MS', '60000')
  onTestFinished(() => void vi.unstubAllEnvs())
  const accountId = await account('claude', 'one')
  const left: number[] = []
  onTestFinished(() => {
    for (const pid of left) if (isAlive(pid)) process.kill(pid, 'SIGKILL')
  })
  const start = async (how: 'answers' | 'breaks') => {
    const { chat } = await newChat(client)
    const file = join(folder, how)
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text: `leave ${how} ${file}` })
    const started = () => (existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0)
    await vi.waitFor(() => expect(started()).toBeGreaterThan(0), { timeout: 30_000 })
    left.push(started())
    const status = async () => (await client.request('chat.list', {})).find((one) => one.id === chat.id)?.status
    return { id, status }
  }
  const [answers, breaks] = await Promise.all([start('answers'), start('breaks')])
  expect((await client.request('turn.stop', { id: breaks.id })).status).toBe('stopped')
  await vi.waitFor(async () => expect(await answers.status()).toBe('finished'), { timeout: 20_000 })
  if (process.platform !== 'win32') expect(left.every(isAlive)).toBe(true) // they still hold it
  // So the engine ends as well, like for an update.
  await close()
}, 90_000)

test('Pause all ends with programs like the real ones too, and Resume all goes on with each task', async () => {
  const { folder, client, account } = await setup()
  // The task whose agent breaks off waits for its next try until long after the pause.
  vi.stubEnv('VECDO_RETRY_MS', '60000')
  onTestFinished(() => void vi.unstubAllEnvs())
  const accountId = await account('claude', 'one')
  const left: number[] = []
  onTestFinished(() => {
    for (const pid of left) if (isAlive(pid)) process.kill(pid, 'SIGKILL')
  })
  const slowly = { timeout: 60_000, interval: 50 }
  const start = async (text: string) => {
    const { chat } = await newChat(client)
    const events = await collect(client, chat.id)
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text })
    return { id: chat.id, events }
  }
  const pidIn = async (file: string) => {
    const read = () => (existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0)
    await vi.waitFor(() => expect(read()).toBeGreaterThan(0), slowly)
    left.push(read())
    return read()
  }
  const [hangsIn, breaksIn] = [join(folder, 'hangs'), join(folder, 'breaks')]
  const [waits, hangs, breaks] = await Promise.all([
    // It has answered, and waits for its command in the background, like for the checks of a pull request.
    start('job 600000 gh pr checks 1 --watch'),
    // Its CLI reacts to nothing any more.
    start(`hang ${hangsIn}`),
    // Its CLI broke off, and what it left in the background holds its output.
    start(`leave breaks ${breaksIn}`),
  ])
  const command = await pidIn(hangsIn)
  await pidIn(breaksIn)
  await vi.waitFor(() => expect(waits.events.some(({ event }) => event.type === 'jobs')).toBe(true), slowly)

  const tasks = [waits, hangs, breaks]
  await client.request('pause.start', { id: randomUUID(), chatIds: null })
  await Promise.all(tasks.map(({ events }) => ended(events, 1, 60_000)))
  for (const { events } of tasks) expect(events.at(-1)?.event).toMatchObject({ type: 'turn.paused', by: 'user' })
  await vi.waitFor(async () => expect((await client.request('pause.get', {})).pausing).toEqual([]), slowly)
  await vi.waitFor(() => expect(isAlive(command)).toBe(false), slowly)

  const { resumed, failed, pause } = await client.request('pause.resume', { id: randomUUID(), chatIds: null })
  expect({ failed, pause }).toMatchObject({ failed: [], pause: { all: null, pausing: [] } })
  expect(resumed.toSorted()).toEqual(tasks.map(({ id }) => id).toSorted())
  await Promise.all(tasks.map(({ events }) => ended(events, 2, 60_000)))
  for (const { events } of tasks) expect(events.at(-1)?.event).toMatchObject({ type: 'turn.finished' })
}, 180_000)

// ---- Going on with another account at the limit ----

const switches = (events: { event: TurnEvent }[]) =>
  events.flatMap(({ event }) => (event.type === 'account.switched' ? [event.to] : []))

test.each(['claude', 'codex'] as const)(
  '%s: at the limit, the same turn goes on with another account',
  async (family) => {
    const { client, account, chat, say } = await setup()
    await client.request('settings.set', { autoSwitch: true })
    const [first, limited, other] = [
      await account(family, 'first'),
      await account(family, 'is-limited'),
      await account(family, 'other'),
    ]
    await say(first, 'a')
    const { events, end, text } = await say(limited, 'b')
    expect(end).toEqual({ type: 'turn.finished' })
    expect(switches(events)).toHaveLength(1)
    expect(text).toBe('a|b') // with the context, and with the message that was refused
    expect([first, other]).toContain(switches(events)[0])
    const [after] = await client.request('chat.list', {})
    expect(after).toMatchObject({ id: chat.id, lastTurn: { status: 'finished', accountId: switches(events)[0] } })
    // Both that one and the others know everything afterwards.
    expect((await say(switches(events)[0] ?? '', 'c')).text).toBe('a|b|c')
    expect((await say(first, 'd')).text).toBe('a|b|c|d')
    expect((await say(other, 'e')).text).toBe('a|b|c|d|e')
  },
)

test.each(['claude', 'codex'] as const)('%s: work that was cut off is continued, not repeated', async (family) => {
  const { client, account, say } = await setup()
  await client.request('settings.set', { autoSwitch: true })
  const first = await account(family, 'first')
  await account(family, 'other')
  const { text, end } = await say(first, 'half the work')
  expect(end).toEqual({ type: 'turn.finished' })
  expect(text).toContain('half done|You were cut off because the usage limit of the account was reached')
  expect(text).not.toContain('half the work')
})

test('the account with the most left is used', async () => {
  const { client, account, say } = await setup()
  await client.request('settings.set', { autoSwitch: true })
  const limited = await account('claude', 'is-limited')
  await account('claude', 'used-80')
  const best = await account('claude', 'used-10')
  await account('claude', 'used-30')
  expect(switches((await say(limited, 'a')).events)).toEqual([best])
})

test('without permission nothing is switched', async () => {
  const { client, account, say } = await setup()
  expect((await client.request('settings.get', {})).autoSwitch).toBe(false)
  const limited = await account('claude', 'is-limited')
  await account('claude', 'other')
  const { events, end } = await say(limited, 'a')
  expect(switches(events)).toEqual([])
  expect(end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
})

test('accounts that are empty, signed out or of another family are not used', async () => {
  const { client, account, say } = await setup()
  await client.request('settings.set', { autoSwitch: true })
  const limited = await account('claude', 'is-limited')
  await account('claude', 'also-limited')
  await account('claude', 'is-signed-out')
  await account('codex', 'other')
  const { events, end } = await say(limited, 'a')
  expect(switches(events)).toEqual([])
  expect(end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
})
