import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  type AccountInfo,
  type AgentEvent,
  type ChatEvent,
  CONTINUE,
  type LetDo,
  type Turn,
  type Woke,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Backups } from '../src/backups.ts'
import { startEngine } from '../src/engine.ts'
import { type Awake, goesOnFrom, resetOf } from '../src/going-on.ts'
import type { LineTimes } from '../src/start-line.ts'
import { Store } from '../src/store.ts'
import { addAccount, collect, connect, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

const SECOND = 1_000

/** What the computer was kept awake for. */
function fakeAwake() {
  const held = new Set<string>()
  const awake: Awake = {
    hold: (key) => held.add(key),
    release: (key) => held.delete(key),
    refresh: () => {},
    close: () => held.clear(),
  }
  return { awake, held }
}

/**
 * An engine whose agent stops at a limit while `limited`, and whose CLI says how much of the limit is used and when it
 * resets. `hang`: the agent works until it is stopped, like when the engine shuts down.
 */
async function setup({
  folder = temporaryFolder(),
  plan = newPlan(),
  /** How long tasks that go on by themselves wait for each other, and whether the computer is very busy. */
  line = { gapMs: 0, lookMs: 20 } as LineTimes,
  crowded = (): boolean => false,
} = {}) {
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    keyPattern: /^sk-ant-[\w-]+$/,
    async check(): Promise<AccountInfo> {
      await plan.checking
      const limits = [
        { period: 'session' as const, model: null, usedPercent: plan.used, resetsAt: plan.resetsAt, minutes: 300 },
      ]
      return { signedIn: true, email: null, plan: 'Max', models: [], limits }
    },
    run(input) {
      plan.told.push(input.text)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        plan.does()
        if (plan.limited) {
          yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
          return
        }
        if (plan.asks) void input.permit(plan.asks).catch(() => {})
        if (plan.hang) {
          await stopped
          yield { type: 'turn.failed', reason: 'other', message: 'Stopped' }
          return
        }
        yield { type: 'text.delta', text: 'Done.' }
        yield { type: 'turn.finished' }
      }
      return { events: events(), stop }
    },
  }
  const { awake, held } = fakeAwake()
  const start = () =>
    startEngine(
      join(folder, 'data'),
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{ guard: (command) => command, secrets: memorySecrets(), awake, goOnRetryMs: 300 },
        ...{ startLine: line, checkQueue: { crowded } },
      },
    )
  const engine = await start()
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'claude', 'Work', temporaryFolder())
  const { chat, project } = await newChat(client)
  const events = await collect(client, chat.id)
  const say = (text = 'Build the login') =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm1', text })
  const started = () => events.filter(({ event }) => event.type === 'turn.started')
  return { engine, start, client, plan, held, events, chat, project, accountId, say, started }
}

/** A reset this long after the message, so that a slow computer has not passed it yet when the engine asks the CLI. */
const SOON = 4 * SECOND
/** A reset that does not come while a test runs. */
const LATER = 60 * 60 * SECOND

function newPlan() {
  return {
    limited: true,
    hang: false,
    used: 100,
    resetsAt: (Date.now() + LATER) as number | null,
    /** What the agent was told in each run. */
    told: [] as string[],
    /** A command it asks to run before it hangs, which the user does not answer. */
    asks: null as string | null,
    /** What it does first in each run. */
    does: () => {},
    /** Until this, its CLI does not say what is left. */
    checking: Promise.resolve(),
  }
}

const typeOf = ({ event }: ChatEvent) => event.type

test('a limit stops a task: it waits, awake, for the reset of the same login, and then goes on by itself', async () => {
  const { plan, held, events, say, started, accountId } = await setup()
  plan.resetsAt = Date.now() + SOON
  await say()
  await vi.waitFor(() => expect(events.map(typeOf)).toContain('turn.waits'), { timeout: 10_000 })
  const waits = events.find(({ event }) => event.type === 'turn.waits')?.event
  expect(waits).toEqual({ type: 'turn.waits', accountId, until: plan.resetsAt })
  expect([...held]).toEqual([expect.stringMatching(/^wait:/)])
  // The limit has reset by the time it is due.
  plan.limited = false
  plan.used = 10
  await vi.waitFor(() => expect(started()).toHaveLength(2), { timeout: 20_000 })
  const goOn = started()[1]?.event
  expect(goOn).toMatchObject({ type: 'turn.started', accountId, model: 'm1', text: CONTINUE, byVecdo: true })
  await vi.waitFor(() => expect(events.map(typeOf).at(-1)).toBe('turn.finished'), { timeout: 10_000 })
  expect(held.size).toBe(0)
})

test('a task does not wait for an account that the user pauses after its week', async () => {
  const { client, plan, held, events, say, accountId } = await setup()
  await client.request('account.pause', { id: accountId, pause: { from: plan.resetsAt ?? 0, until: null } })
  await say()
  await vi.waitFor(() => expect(events.at(-1)?.event).toMatchObject({ type: 'notice', needsYou: true }), {
    timeout: 10_000,
  })
  expect(events.at(-1)?.event).toMatchObject({ text: expect.stringContaining('Work is paused when its limit resets') })
  expect(events.map(typeOf)).not.toContain('turn.waits')
  expect(held.size).toBe(0)
})

test('the chat also says why a task waits for the user after a note of what Vecdo put back in git', async () => {
  const { client, plan, events, say, accountId, project } = await setup()
  await client.request('account.pause', { id: accountId, pause: { from: plan.resetsAt ?? 0, until: null } })
  const git = (...args: string[]) => execFileSync('git', ['-C', project.path, ...args], { encoding: 'utf8' }).trim()
  git('branch', 'other')
  plan.does = () =>
    git('update-ref', 'refs/heads/other', git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Moved'))
  let checked = () => {}
  plan.checking = new Promise((resolve) => (checked = resolve))
  await say()
  const notes = () => events.flatMap(({ event }) => (event.type === 'notice' ? [event] : []))
  await vi.waitFor(() => expect(notes().map(({ text }) => text)).toEqual([expect.stringContaining('Put back')]), {
    timeout: 10_000,
  })
  checked()
  await vi.waitFor(() => expect(notes().at(-1)).toMatchObject({ needsYou: true }), { timeout: 10_000 })
  expect(notes().at(-1)?.text).toContain('Work is paused when its limit resets')
})

test('still at the limit when it is due, it waits again; without a time, it asks the CLI again later', async () => {
  const { plan, events, say, started } = await setup()
  plan.resetsAt = null
  await say()
  await vi.waitFor(() => expect(events.map(typeOf)).toContain('turn.waits'), { timeout: 10_000 })
  expect(events.find(({ event }) => event.type === 'turn.waits')?.event).toMatchObject({ until: null })
  // Asked again after a while, still used up: nothing starts.
  await new Promise((resolve) => setTimeout(resolve, 800))
  expect(started()).toHaveLength(1)
  plan.limited = false
  plan.used = 0
  await vi.waitFor(() => expect(started()).toHaveLength(2), { timeout: 10_000 })
})

test('nothing goes on after the user has written, with the switch off, or with an API key', async () => {
  const { client, plan, events, say, started, chat } = await setup()
  plan.resetsAt = Date.now() + SOON
  await say()
  await vi.waitFor(() => expect(events.map(typeOf)).toContain('turn.waits'), { timeout: 10_000 })
  // The user writes before it is due: their message goes on, and Vecdo does not add another when it is due.
  plan.limited = false
  plan.used = 0
  await say('Do the signup first')
  await new Promise((resolve) => setTimeout(resolve, SOON + SECOND))
  expect(started().map(({ event }) => event.type === 'turn.started' && event.text)).toEqual([
    'Build the login',
    'Do the signup first',
  ])

  // Switched off: a limit only stops the task.
  await client.request('settings.set', { goOnAtReset: false })
  plan.limited = true
  await say('And the tests')
  await vi.waitFor(() => expect(events.filter(({ event }) => event.type === 'turn.failed')).toHaveLength(2), {
    timeout: 10_000,
  })
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(events.filter(({ event }) => event.type === 'turn.waits')).toHaveLength(1)

  // A key costs money for every message, and next month's money is the user's to spend.
  await client.request('settings.set', { goOnAtReset: true })
  client.onDecision((decision) => {
    if (decision.category === 'spend' && decision.status === 'waiting')
      void client.request('decision.answer', { id: decision.id, answer: '1' })
  })
  const key = randomUUID()
  await client.request('account.add', {
    ...{ id: key, family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-api03-test-key', budget: 5 },
  })
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: key, model: 'm1', text: 'More' })
  await vi.waitFor(() => expect(events.filter(({ event }) => event.type === 'turn.failed')).toHaveLength(3), {
    timeout: 10_000,
  })
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(events.filter(({ event }) => event.type === 'turn.waits')).toHaveLength(1)
})

test('after a shutdown, what was cut off goes on when the engine runs again', async () => {
  const folder = temporaryFolder()
  const plan = newPlan()
  plan.limited = false
  plan.hang = true
  const first = await setup({ folder, plan })
  await first.say()
  await vi.waitFor(() => expect(first.plan.told).toHaveLength(1), { timeout: 10_000 })
  await first.engine.close()

  plan.hang = false
  const engine = await first.start()
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const events = await collect(client, first.chat.id)
  await vi.waitFor(
    () => {
      const started = events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
      expect(started.at(-1)).toMatchObject({ text: CONTINUE, byVecdo: true })
      expect(events.map(typeOf).at(-1)).toBe('turn.finished')
    },
    { timeout: 10_000 },
  )
  // The agent hears that its last turn was cut off.
  expect(plan.told.at(-1)).toContain('cut off')
})

test('what the user writes as a turn ends is not lost when the app is quit in that moment', async () => {
  const folder = temporaryFolder()
  const plan = newPlan()
  plan.limited = false
  const first = await setup({ folder, plan })
  // Its agent is done, and Vecdo still looks what became of the env files.
  const { settleEnv } = Backups.prototype
  let closed: Promise<void> | undefined
  const settles = vi.spyOn(Backups.prototype, 'settleEnv').mockImplementationOnce(async function (this: Backups, id) {
    await first.say('And use tabs')
    closed = first.engine.close()
    // The engine has told the turn to end, and waits for that, which waits for this.
    await vi.waitFor(() => expect(first.engine.closingAt()).toBe('the agents'), { timeout: 10_000 })
    return settleEnv.call(this, id)
  })
  onTestFinished(() => settles.mockRestore())
  await first.say()
  await vi.waitFor(() => expect(closed).toBeDefined(), { timeout: 10_000 })
  await closed
  expect(plan.told).toHaveLength(1)

  const engine = await first.start()
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const events = await collect(client, first.chat.id)
  await vi.waitFor(() => expect(plan.told).toHaveLength(2), { timeout: 10_000 })
  expect(plan.told.at(-1)).toContain('And use tabs')
  await vi.waitFor(() => expect(events.map(typeOf).at(-1)).toBe('turn.finished'), { timeout: 10_000 })
  expect(events.filter((event) => typeOf(event) === 'turn.started')).toHaveLength(2)
})

test('cut off while it waited for the user, it hears what nobody answered and asks it again', async () => {
  const folder = temporaryFolder()
  const plan = newPlan()
  plan.limited = false
  plan.hang = true
  plan.asks = 'git push origin main'
  const first = await setup({ folder, plan })
  await first.say()
  await vi.waitFor(() => expect(first.events.map(typeOf)).toContain('decision.asked'), { timeout: 10_000 })
  await first.engine.close()

  plan.hang = false
  plan.asks = null
  const engine = await first.start()
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const events = await collect(client, first.chat.id)
  await vi.waitFor(() => expect(events.map(typeOf).at(-1)).toBe('turn.finished'), { timeout: 10_000 })
  const told = plan.told.at(-1) ?? ''
  expect(told).toContain('which nobody answered')
  expect(told).toContain('Do that step again now, so that the user is asked again here')
  expect(told).toMatch(/- .*push/i)
})

test('a task that waits for a limit still waits after a restart, and goes on when the limit has reset', async () => {
  const folder = temporaryFolder()
  const first = await setup({ folder })
  first.plan.resetsAt = Date.now() + SOON
  await first.say()
  await vi.waitFor(() => expect(first.events.map(typeOf)).toContain('turn.waits'), { timeout: 10_000 })
  await first.engine.close()

  first.plan.limited = false
  first.plan.used = 0
  const engine = await first.start()
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const events = await collect(client, first.chat.id)
  await vi.waitFor(
    () => {
      const started = events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
      expect(started).toHaveLength(2)
      expect(started[1]).toMatchObject({ text: CONTINUE, byVecdo: true })
    },
    { timeout: 20_000 },
  )
})

test('a task that keeps being cut off after it went on by itself waits for the user', async () => {
  const folder = temporaryFolder()
  const plan = newPlan()
  plan.limited = false
  plan.hang = true
  let { engine, start, say, chat } = await setup({ folder, plan })
  await say()
  await vi.waitFor(() => expect(plan.told).toHaveLength(1), { timeout: 10_000 })
  for (const runs of [2, 3]) {
    await engine.close()
    engine = await start()
    await vi.waitFor(() => expect(plan.told).toHaveLength(runs), { timeout: 10_000 })
  }
  await engine.close()
  engine = await start()
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const events = await collect(client, chat.id)
  await vi.waitFor(
    () =>
      expect(events.at(-1)?.event).toMatchObject({ type: 'notice', text: expect.stringMatching(/2 times in a row/) }),
    { timeout: 10_000 },
  )
  expect(plan.told).toHaveLength(3)
})

/** Tasks whose agents all work until they are stopped, in the order they were made, and an engine that starts again. */
async function several(names: string[], parts: Parameters<typeof setup>[0] = {}) {
  const plan = parts.plan ?? { ...newPlan(), limited: false, hang: true }
  const first = await setup({ ...parts, plan })
  const chats = new Map<string, string>()
  for (const name of names) {
    const { chat } = await newChat(first.client)
    chats.set(name, chat.id)
    const [id, chatId] = [randomUUID(), chat.id]
    await first.client.request('turn.start', { id, chatId, accountId: first.accountId, model: 'm1', text: name })
  }
  await vi.waitFor(() => expect(plan.told).toHaveLength(names.length), { timeout: 10_000 })
  let engine = first.engine
  let client = first.client
  const restart = async () => {
    await engine.close()
    engine = await first.start()
    client = await connect(engine)
  }
  onTestFinished(() => engine.close())
  const list = () => client.request('chat.list', {})
  const nameOf = (id: string) => [...chats].find(([, chatId]) => chatId === id)?.[0] ?? id
  /** Which work now, and where the others are in the line. */
  const now = async () => {
    const found = (await list()).filter(({ id }) => [...chats.values()].includes(id))
    const lined = found.flatMap(({ id, lined }) => (lined ? [{ name: nameOf(id), ...lined }] : []))
    return {
      works: found.filter(({ status }) => status === 'running').map(({ id }) => nameOf(id)),
      waits: lined.toSorted((a, b) => a.before - b.before).map(({ name, waitsFor }) => `${name} ${waitsFor}`),
    }
  }
  const turnsOf = async (name: string) => {
    const events = await collect(client, chats.get(name) ?? '')
    return events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
  }
  const say = (name: string, text: string) =>
    client.request('turn.start', {
      ...{ id: randomUUID(), chatId: chats.get(name) ?? '', accountId: first.accountId, model: 'm1', text },
    })
  return { ...first, chats, restart, now, turnsOf, say, client: () => client }
}

test('after a shutdown the tasks go on one after the other, and one that the user writes to at once', async () => {
  const line = { gapMs: 60 * SECOND, lookMs: 20 }
  const { restart, now, say, turnsOf, held, chats, client } = await several(['a', 'b', 'c', 'd'], { line })
  await restart()
  // What began last goes on first.
  expect(await now()).toEqual({ works: ['d'], waits: ['c turn', 'b turn', 'a turn'] })
  // The computer stays awake for all of them.
  expect([...held].filter((key) => key.startsWith('wait:'))).toHaveLength(3)

  await say('a', 'What about the tests?')
  expect(await now()).toEqual({ works: ['a', 'd'], waits: ['c turn', 'b turn'] })
  expect((await turnsOf('a')).map(({ text }) => text)).toEqual(['a', 'What about the tests?'])

  // Put away before its turn: it leaves, and is not told that it could not go on.
  const { workspaceId } = (await client().request('chat.list', {})).find(({ id }) => id === chats.get('b')) ?? {}
  await client().request('workspace.archive', { id: workspaceId ?? '' })
  await vi.waitFor(async () => expect((await now()).waits).toEqual(['c turn']), { timeout: 5_000 })

  // It is paused with the others, although its agent does not work yet, and is not told as cut off meanwhile.
  const statusOf = async (name: string) =>
    (await client().request('chat.list', {})).find(({ id }) => id === chats.get(name))?.status
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  expect(await now()).toMatchObject({ waits: [] })
  expect(await statusOf('c')).toBe('paused')
  await vi.waitFor(async () => expect(await statusOf('a')).toBe('paused'), { timeout: 10_000 })
  const { resumed } = await client().request('pause.resume', { id: randomUUID(), chatIds: null })
  expect(resumed).toContain(chats.get('c'))
})

test('one that waits for its turn can be paused and stopped by itself, and its files stay as they are', async () => {
  const line = { gapMs: 60 * SECOND, lookMs: 20 }
  const { restart, now, chats, client, held } = await several(['a', 'b', 'c'], { line })
  await restart()
  expect(await now()).toEqual({ works: ['c'], waits: ['b turn', 'a turn'] })
  const chatOf = async (name: string) =>
    (await client().request('chat.list', {})).find(({ id }) => id === chats.get(name))
  const turnOf = async (name: string) => (await chatOf(name))?.lastTurn?.id ?? ''

  // Undone, it would do the same again at its turn.
  await expect(client().request('turn.undo', { id: await turnOf('a') })).rejects.toThrow('Stop the task first')
  const { tasks } = await client().request('pause.look', { chatIds: [chats.get('b') ?? ''] })
  expect(tasks).toMatchObject([{ chatId: chats.get('b'), jobs: [] }])
  await client().request('pause.start', { id: randomUUID(), chatIds: [chats.get('b') ?? ''] })
  expect(await now()).toEqual({ works: ['c'], waits: ['a turn'] })
  await client().request('turn.stop', { id: await turnOf('a') })
  expect(await now()).toEqual({ works: ['c'], waits: [] })
  expect([(await chatOf('a'))?.status, (await chatOf('b'))?.status]).toEqual(['stopped', 'paused'])
  expect([...held].filter((key) => key.startsWith('wait:'))).toEqual([])

  // Neither goes on after another restart.
  await restart()
  expect(await now()).toEqual({ works: ['c'], waits: [] })
})

test('the task that the user wrote in last stays the first, however often it is cut off', async () => {
  const times = { gapMs: 0, lookMs: 20 }
  const { restart, now, say } = await several(['a', 'b', 'c'], { line: times })
  await say('a', 'And the tests')
  // All go on by themselves once: from then on no turn that is cut off begins with words of the user.
  await restart()
  await vi.waitFor(async () => expect((await now()).works).toHaveLength(3), { timeout: 10_000 })
  times.gapMs = 60 * SECOND
  await restart()
  expect(await now()).toEqual({ works: ['a'], waits: ['c turn', 'b turn'] })
})

test('a task that only waited for its turn when the engine ended again has not been cut off once more', async () => {
  let [gapMs, busy] = [60 * SECOND, true]
  const line = {
    get gapMs() {
      return gapMs
    },
    lookMs: 20,
  }
  const { restart, now, turnsOf } = await several(['a', 'b'], { line, crowded: () => busy })
  for (const _ of [1, 2, 3]) {
    await restart()
    expect(await now()).toEqual({ works: [], waits: ['b computer', 'a computer'] })
  }
  busy = false
  gapMs = 0
  await restart()
  await vi.waitFor(async () => expect((await now()).works.toSorted()).toEqual(['a', 'b']), { timeout: 10_000 })
  expect((await turnsOf('a')).map(({ text }) => text)).toEqual(['a', CONTINUE])
})

test('when a limit resets, those that wait for it go on one after the other', async () => {
  const plan = newPlan()
  plan.hang = true
  plan.resetsAt = null
  const line = { gapMs: 60 * SECOND, lookMs: 20 }
  const { now, client, chats, held } = await several(['a', 'b', 'c'], { plan, line })
  const failed = async () => (await client().request('chat.list', {})).filter(({ status }) => status === 'failed')
  await vi.waitFor(async () => expect(await failed()).toHaveLength(chats.size), { timeout: 10_000 })
  plan.limited = false
  plan.used = 0
  await vi.waitFor(
    async () => {
      const { works, waits } = await now()
      expect(works).toHaveLength(1)
      expect(waits).toHaveLength(2)
    },
    { timeout: 10_000 },
  )
  expect([...held].filter((key) => key.startsWith('wait:'))).toHaveLength(2)
  // Used up again before their turn: they wait for the limit, and not in the line for nothing.
  plan.used = 100
  plan.resetsAt = Date.now() + LATER
  await client().request('settings.set', { goOnAtReset: false })
  await vi.waitFor(async () => expect((await now()).waits).toEqual([]), { timeout: 5_000 })
})

test('one marked as done while it waits for its limit goes on at no reset, also when that is taken back after it', async () => {
  const plan = newPlan()
  // Its CLI names no time, so the limit is over when this test says so, however long a slow computer takes until then.
  plan.resetsAt = null
  const { client, chats, turnsOf, held } = await several(['before', 'after'], { plan })
  const waits = () => [...held].filter((key) => key.startsWith('wait:'))
  await vi.waitFor(() => expect(waits()).toHaveLength(2), { timeout: 10_000 })
  const { done, asks } = await client().request('chat.done', { chatIds: [...chats.values()] })
  // Nobody works there, so they are asked nothing first.
  expect([done.map(({ id }) => id), asks]).toEqual([[...chats.values()], []])
  expect(waits()).toEqual([])
  // Taken back before the reset, it waits for that as it did.
  await client().request('chat.notDone', { chats: done.slice(0, 1) })
  await vi.waitFor(() => expect(waits()).toHaveLength(1), { timeout: 10_000 })
  plan.limited = false
  plan.used = 10
  await vi.waitFor(async () => expect(await turnsOf('before')).toHaveLength(2), { timeout: 20_000 })
  expect(await turnsOf('after')).toHaveLength(1)

  await client().request('chat.notDone', { chats: done.slice(1) })
  const last = async () => (await collect(client(), chats.get('after') ?? '')).at(-1)?.event
  await vi.waitFor(
    async () =>
      expect(await last()).toMatchObject({
        ...{ type: 'notice', stays: true },
        text: expect.stringMatching(/^Its limit reset while you had ended the work here.* Press Continue to go on\.$/),
      }),
    { timeout: 10_000 },
  )
  await new Promise((resolve) => setTimeout(resolve, SECOND))
  expect(await turnsOf('after')).toHaveLength(1)
  expect(waits()).toEqual([])
})

test('the reset of a login is the last of its used-up limits that count for the model', () => {
  const now = 1_000_000
  const account = (limits: { model: string | null; usedPercent: number; resetsAt: number | null }[]) =>
    ({ info: { limits } }) as never
  expect(
    resetOf(
      account([
        { model: null, usedPercent: 100, resetsAt: now + 5_000 },
        { model: null, usedPercent: 100, resetsAt: now + 9_000 },
        { model: 'Fable', usedPercent: 100, resetsAt: now + 20_000 },
        { model: null, usedPercent: 40, resetsAt: now + 30_000 },
      ]),
      'claude-opus-5',
      now,
    ),
  ).toBe(now + 9_000)
  expect(resetOf(account([{ model: null, usedPercent: 100, resetsAt: null }]), 'm', now)).toBeNull()
  expect(resetOf(account([]), 'm', now)).toBeNull()
})

test('only a turn that goes on with exactly the one before, and brings nothing new, is the same work', () => {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now++)
  onTestFinished(() => void vi.restoreAllMocks())
  const accountId = store.addAccount({
    id: randomUUID(),
    family: 'claude',
    label: 'Work',
    home: '/tmp/work',
  } as never).id
  const place = { id: randomUUID(), name: 'shop', path: '/tmp/shop', git: true, branch: 'main', computer: false }
  const projectId = store.addProject(place as never).id
  /** A chat with a turn that was cut off, and then the others. Whether the last goes on with the first. */
  const goesOn = (...then: ((chatId: string) => Turn)[]) => {
    const id = randomUUID()
    const task = { id, projectId, name: 'Task', branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false }
    store.addWorkspace({ ...task, leadChatId: null })
    const chatId = store.createChat({ id: randomUUID(), workspaceId: id, title: 'Task' }).id
    const first = starts('user', 'Build it')(chatId)
    const last = then.map((start) => start(chatId)).at(-1) ?? first
    return goesOnFrom(store, last, first.id)
  }
  const starts =
    (by: 'user' | 'vecdo' | 'letDo', text: string, more: { woke?: Woke; letDo?: LetDo } = {}) =>
    (chatId: string) => {
      const params = { id: randomUUID(), chatId, accountId, model: 'm1', text }
      const turn = store.startTurn(params, [], by, [], [], [], more.woke ?? null, null, more.letDo ?? null)
      store.append(turn, { type: 'turn.stopped', by: 'engine' })
      return turn
    }
  const goingOn = starts('vecdo', CONTINUE)
  expect(goesOn(goingOn)).toBe(true)
  // The user wrote, and it was cut off again: what goes on then is what they wrote.
  expect(goesOn(starts('user', 'Now the tests'), goingOn)).toBe(false)
  expect(goesOn(starts('user', CONTINUE))).toBe(false)
  expect(goesOn(starts('vecdo', 'The checks failed'))).toBe(false)
  expect(goesOn(starts('vecdo', CONTINUE, { woke: { tasks: [] } as unknown as Woke }))).toBe(false)
  const letDo = { decisionId: randomUUID(), what: 'git push', asks: false }
  expect(goesOn(starts('letDo', CONTINUE, { letDo }))).toBe(false)
})
