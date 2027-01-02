import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import { type AgentEvent, type ChatEvent, CONTINUE } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { isDue, WAITS_FOR_THEM } from '../src/enough-words.ts'
import { HAS_ENDED, STILL_THERE } from '../src/instructions.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  isEnd,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
  withoutBudget,
} from './helpers.ts'

// Pause all, Pause selected and Resume all, as the owner decided on 2026-12-18: a paused task ends its step first,
// loses nothing that it waited for, is woken by nothing but the user, and goes on with one click. A pause and a Stop end
// in time whatever the agent does, and one that does not end holds up no other task (2026-12-26).

type Script = (input: TurnInput, stopped: Promise<void>) => AsyncGenerator<AgentEvent>

const DAY = 24 * 60 * 60_000
const PATIENTLY = { timeout: 15_000, interval: 30 }
const tool = (name: string, args: object) => `tool ${name} ${JSON.stringify(args)}`
const local = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
const moment = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms))

/** A step that runs until the test lets it end, and an agent that would work on after it. */
function step(title = 'pnpm build') {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const script: Script = async function* (_, stopped) {
    yield { type: 'tool.started', id: 's1', kind: 'command', title }
    // Stopped while it ran: nobody knows how it ended.
    if ((await Promise.race([released.then(() => 'ended'), stopped.then(() => 'cut')])) === 'cut') return
    yield { type: 'tool.finished', id: 's1', ok: true }
    yield { type: 'text.delta', text: 'Built.' }
    await stopped
  }
  return { script, release }
}

/** An agent that ends only when the test lets it, not when it is told to, like a CLI that hangs. `late`: what it says then. */
function deaf(...late: AgentEvent[]) {
  let end = () => {}
  const over = new Promise<void>((resolve) => (end = resolve))
  const script: Script = async function* () {
    yield { type: 'text.delta', text: 'I wait for the CI.\n' }
    await over
    yield* late
  }
  return { script, end }
}
/** It worked on all the same, and says that it is done. */
const DONE: AgentEvent[] = [{ type: 'text.delta', text: 'The CI is green.\n' }, { type: 'turn.finished' }]

/** An engine whose agent echoes, or does what the test says, with a clock and a network of the test. */
async function setup({ pauseGraceMs, stopWithinMs }: { pauseGraceMs?: number; stopWithinMs?: number } = {}) {
  const clock = { now: Date.now() }
  /** `looking`: how long it takes to find out whether the internet is there. */
  const net = { online: true, looking: Promise.resolve() }
  const inputs: TurnInput[] = []
  /** `gone`: whether its program has ended, for an agent whose events have not. */
  const agent: { script: Script | null; gone: boolean } = { script: null, gone: false }
  const echo = echoAdapter({ delayMs: 5 })
  const adapter: AgentAdapter = {
    ...echo,
    keyPattern: /^sk-test-/,
    run(input) {
      inputs.push(input)
      if (!agent.script) return echo.run(input)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      return { events: agent.script(input, stopped), stop, gone: () => agent.gone }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const secrets = memorySecrets()
  const open = () =>
    startEngine(
      data,
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{
          guard: (command: string[]) => command,
          secrets,
          goOnRetryMs: 50,
          startLine: { gapMs: 0 },
        },
        ...(pauseGraceMs === undefined ? {} : { pauseGraceMs }),
        ...(stopWithinMs === undefined ? {} : { stopWithinMs }),
        online: () => net.looking.then(() => net.online),
        automations: { tickMs: 40, now: () => clock.now },
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo', 'Main')
  await client.request('account.check', { id: accountId })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })

  const task = async (name: string, by = accountId) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events: ChatEvent[] = await collect(client, chat.id)
    const start = (text: string, script: Script | null = null) => {
      agent.script = script
      return client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: by, model: 'echo', text })
    }
    const status = async () => (await client.request('chat.list', {})).find(({ id }) => id === chat.id)?.status
    const turns = () => events.filter(({ event }) => event.type === 'turn.started')
    const has = (type: ChatEvent['event']['type']) =>
      vi.waitFor(() => expect(typesOf(events)).toContain(type), PATIENTLY)
    return { workspace, chat, events, start, status, turns, has }
  }
  /** The engine ends and starts again, like after a restart of the computer. `between`: what happens meanwhile. */
  const restart = async (between = () => {}) => {
    await engine.close()
    between()
    engine = await open()
    client = await connect(engine)
    return client
  }
  /** An API key "Paid", with this budget for a month or without one. The client to go on with. */
  const withKey = async (budget: number | null) => {
    const id = randomUUID()
    const key = { secret: 'sk-test-0123456789', budget: budget ?? 5 }
    await client.request('account.add', { id, family: 'claude', label: 'Paid', key })
    if (budget === null) await restart(() => withoutBudget(data))
    return { id, client }
  }
  const waiting = (from: EngineClient = client) =>
    vi.waitFor(async () => {
      const [decision] = await from.request('decision.list', { status: 'waiting' })
      if (!decision) throw new Error('Nothing is asked yet')
      return decision
    }, PATIENTLY)
  const pause = (chatIds: string[] | null, except: string[] = []) =>
    client.request('pause.start', { id: randomUUID(), chatIds, except })
  const resume = (chatIds: string[] | null = null, more: { keys?: boolean; offline?: boolean } = {}) =>
    client.request('pause.resume', { id: randomUUID(), chatIds, ...more })
  return {
    engine: () => engine,
    client,
    clock,
    net,
    inputs,
    agent,
    accountId,
    project,
    task,
    restart,
    withKey,
    waiting,
    pause,
    resume,
  }
}

const typesOf = (events: ChatEvent[]) => events.map(({ event }) => event.type)
const lastOf = (events: ChatEvent[]) => events.at(-1)?.event
/** What Vecdo itself said in a chat. */
const noticesOf = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))

test('Pause all waits for the step that runs, and Resume all goes on where the task was, once', async () => {
  const { client, inputs, task, pause } = await setup()
  const { chat, events, start, status, turns, has } = await task('Build')
  const { script, release } = step()
  await start('Build it', script)
  await has('tool.started')

  const id = randomUUID()
  const state = await client.request('pause.start', { id, chatIds: null })
  expect(state).toMatchObject({ all: expect.any(Number), pausing: [chat.id] })
  // The command still runs: nothing is cut off.
  await moment()
  expect(await status()).toBe('running')
  release()
  await ended(events)
  expect(lastOf(events)).toEqual({ type: 'turn.paused', by: 'user', kept: 0 })
  expect(typesOf(events)).toContain('tool.finished')
  expect(await status()).toBe('paused')
  expect(await client.request('pause.get', {})).toMatchObject({ all: state.all, pausing: [], kept: 0 })

  const again = randomUUID()
  const resumed = await client.request('pause.resume', { id: again, chatIds: null })
  expect(resumed).toMatchObject({ resumed: [chat.id], offline: false, keys: [], failed: [], pause: { all: null } })
  await vi.waitFor(() => expect(inputs).toHaveLength(2), PATIENTLY)
  expect(turns()[1]?.event).toMatchObject({ text: CONTINUE, resumed: true })
  // The agent hears that it was paused, not that something went wrong.
  expect(inputs.at(-1)?.text).toContain('because the user paused the task for a while')

  // The same requests again do nothing again.
  expect(await client.request('pause.resume', { id: again, chatIds: null })).toMatchObject({ resumed: [chat.id] })
  expect(await client.request('pause.start', { id, chatIds: null })).toMatchObject({ all: null, pausing: [] })
  await moment()
  expect(turns()).toHaveLength(2)
  expect(await status()).toBe('running')
  await pause([chat.id])
  await ended(events, 2)
})

test('two windows that resume at once start one turn, also when the user writes in a third one in that moment', async () => {
  const { accountId, engine, inputs, task, pause } = await setup()
  const { chat, events, start, turns, has } = await task('Build')
  const { script, release } = step()
  await start('Build it', script)
  await has('tool.started')
  await pause([chat.id])
  release()
  await ended(events)

  const windows = await Promise.all([connect(engine()), connect(engine()), connect(engine())])
  const message = { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'And the tests' }
  await Promise.all([
    windows[0].request('pause.resume', { id: randomUUID(), chatIds: [chat.id] }),
    windows[1].request('pause.resume', { id: randomUUID(), chatIds: null }),
    windows[2].request('turn.start', message),
  ])
  await vi.waitFor(() => expect(inputs).toHaveLength(2), PATIENTLY)
  await moment()
  // Whatever came first began it, and what the user wrote is in it, once.
  expect(turns()).toHaveLength(2)
  expect(inputs).toHaveLength(2)
  expect(events.filter(({ event }) => 'text' in event && event.text === message.text)).toHaveLength(1)
  await pause([chat.id])
  await ended(events, 2)
})

test('a step that does not end in time is cut off, and the agent is told that nobody knows how it ended', async () => {
  const { inputs, task, pause, resume } = await setup({ pauseGraceMs: 150 })
  const { chat, events, start } = await task('Deploy')
  await start('Deploy it', step('pnpm run deploy').script)
  await vi.waitFor(() => expect(typesOf(events)).toContain('tool.started'), PATIENTLY)
  await pause([chat.id])
  await ended(events)
  expect(lastOf(events)).toEqual({ type: 'turn.paused', by: 'user', kept: 0, cut: true })
  await resume([chat.id])
  await vi.waitFor(() => expect(inputs).toHaveLength(2), PATIENTLY)
  expect(inputs.at(-1)?.text).toMatch(/pnpm run deploy/)
})

test('a question that waits is kept, comes back with the same id, and its answer reaches the agent', async () => {
  const { client, inputs, task, waiting, pause, resume } = await setup()
  const { chat, events, start, status } = await task('Colour')
  await start('ask Which one? | Red | Blue')
  const asked = await waiting()
  expect(await pause([chat.id])).toMatchObject({ all: null })
  await ended(events)
  expect(lastOf(events)).toEqual({ type: 'turn.paused', by: 'user', kept: 1 })
  // Nobody can answer it while the task is paused, and it is not lost.
  expect(await client.request('decision.list', { status: 'waiting' })).toEqual([])
  expect(await client.request('decision.list', { status: 'held' })).toMatchObject([{ id: asked.id }])
  expect(await client.request('pause.get', {})).toMatchObject({ kept: 1 })
  await expect(client.request('decision.answer', { id: asked.id, answer: 'Red' })).rejects.toThrow()

  await resume([chat.id])
  const again = await waiting()
  expect(again).toMatchObject({ id: asked.id, title: 'Which one?' })
  expect(await status()).toBe('waiting')
  await client.request('decision.answer', { id: asked.id, answer: 'Blue' })
  await ended(events, 2)
  expect(lastOf(events)).toEqual({ type: 'turn.finished' })
  expect(inputs.at(-1)?.text).toMatch(/You asked: Which one\?\n {2}The user answered: Blue/)
  expect(await client.request('pause.get', {})).toMatchObject({ all: null, kept: 0 })
})

test('a permission that waits is never given from an answer of later: the agent does the step again and asks', async () => {
  const { client, inputs, task, waiting, pause, resume } = await setup()
  const { chat, events, start } = await task('Push')
  await start('run git push origin main — Pushes the branch')
  const asked = await waiting()
  expect(asked.category).not.toBe('question')
  await pause([chat.id])
  await ended(events)
  expect(lastOf(events)).toMatchObject({ type: 'turn.paused', kept: 1 })
  await resume([chat.id])
  await ended(events, 2)
  expect(inputs.at(-1)?.text).toMatch(/do that step again now[\s\S]*git push origin main/)
  // The old question is gone, and nothing ran without an answer.
  expect(await client.request('decision.list', { status: 'held' })).toEqual([])
  expect(textOf(events)).not.toContain('I would run it now')
})

test('nothing wakes a paused task: not its follow-up, not a restart of the engine', async () => {
  const { client, clock, inputs, task, restart, pause } = await setup()
  const { chat, events, start, status } = await task('Logs')
  const when = local(clock.now + 6 * DAY)
  await start(tool('follow_up', { when, title: 'Check the logs', task: 'Read the logs', changes: false }))
  await ended(events)
  await start('ask Go on? | Yes | No')
  await vi.waitFor(async () => expect(await status()).toBe('waiting'), PATIENTLY)
  await pause([chat.id])
  await ended(events, 2)

  clock.now += 7 * DAY
  await moment(300)
  const [due] = await client.request('followup.list', {})
  expect(due).toMatchObject({ status: 'waiting', reason: WAITS_FOR_THEM })
  // They are asked, once, whether it goes on.
  const asked = { why: isDue('Check the logs'), followUp: due?.id }
  expect((await client.request('chat.list', {})).find(({ id }) => id === chat.id)?.goOn).toMatchObject(asked)
  expect(inputs).toHaveLength(2)

  // After a restart it is still paused, though Vecdo goes on with what a shutdown cut off.
  const after = await restart()
  await moment(300)
  expect((await after.request('chat.list', {})).find(({ id }) => id === chat.id)).toMatchObject({
    ...{ status: 'paused', goOn: asked },
  })
  expect(inputs).toHaveLength(2)

  // Once the user has resumed it and it has ended, its follow-up starts.
  const later = await collect(after, chat.id)
  await after.request('pause.resume', { id: randomUUID(), chatIds: [chat.id] })
  const [again] = await vi.waitFor(async () => {
    const waits = await after.request('decision.list', { status: 'waiting' })
    expect(waits).toHaveLength(1)
    return waits
  }, PATIENTLY)
  await after.request('decision.answer', { id: again?.id ?? '', answer: 'Yes' })
  await vi.waitFor(
    async () => expect(await after.request('followup.list', {})).toMatchObject([{ status: 'started' }]),
    PATIENTLY,
  )
  expect(later.filter(({ event }) => event.type === 'turn.started').at(-1)?.event).toMatchObject({
    followUp: { title: 'Check the logs' },
  })
})

test('after Pause all no automation starts a task, and the times that passed make one run after Resume all', async () => {
  const { client, clock, accountId, project, task, pause, resume } = await setup()
  const { events, start, has } = await task('Work')
  const { script, release } = step()
  await start('Build it', script)
  await has('tool.started')
  await pause(null)
  release()
  await ended(events)
  const at = new Date(clock.now + 60_000)
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const automation = await client.request('automation.save', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Dependency check', prompt: 'Checked.' },
    ...{ schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: [time] }, accountId, model: 'echo' },
  })
  clock.now += 3 * DAY
  await moment(300)
  expect(await client.request('automation.runs', { id: automation.id })).toEqual([])
  expect(await client.request('pause.get', {})).toMatchObject({ all: expect.any(Number) })

  await resume(null)
  await vi.waitFor(
    async () => expect(await client.request('automation.runs', { id: automation.id })).toHaveLength(1),
    PATIENTLY,
  )
})

test('the hold of Pause all stays until Resume all, also when its last task goes on from its chat', async () => {
  const { client, clock, agent, accountId, project, task, pause, resume } = await setup()
  const { chat, events, start, has } = await task('Work')
  const { script, release } = step()
  await start('Build it', script)
  await has('tool.started')
  await pause(null)
  release()
  await ended(events)
  const at = new Date(clock.now + 60_000)
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const automation = await client.request('automation.save', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Dependency check', prompt: 'Checked.' },
    ...{ schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: [time] }, accountId, model: 'echo' },
  })

  // Continue in its chat, or Resume in its menu: the one task goes on, and nothing else starts by itself yet.
  agent.script = null
  expect(await resume([chat.id])).toMatchObject({ resumed: [chat.id], pause: { all: expect.any(Number) } })
  await ended(events, 2)
  clock.now += 3 * DAY
  await moment(300)
  expect(await client.request('automation.runs', { id: automation.id })).toEqual([])
  expect(await client.request('pause.get', {})).toMatchObject({ all: expect.any(Number), pausing: [] })

  // Nothing is paused any more, and still only "Resume all" ends it.
  expect(await resume(null)).toMatchObject({ resumed: [], pause: { all: null } })
  await vi.waitFor(
    async () => expect(await client.request('automation.runs', { id: automation.id })).toHaveLength(1),
    PATIENTLY,
  )
})

test('a task with an API key without a budget whose agent still ends its step is asked about before Resume all, like a paused one', async () => {
  const { agent, task, pause, resume, withKey } = await setup()
  const { id: keyId, client } = await withKey(null)
  client.onDecision(({ id, category, status }) => {
    if (category === 'spend' && status === 'waiting') void client.request('decision.answer', { id, answer: '5' })
  })
  const paid = await task('Paid', keyId)
  const { script, release } = step()
  await paid.start('Build it', script)
  await paid.has('tool.started')
  await pause(null)
  expect(await paid.status()).toBe('running')

  const id = randomUUID()
  const asked = await client.request('pause.resume', { id, chatIds: null })
  expect(asked).toMatchObject({
    resumed: [],
    keys: [{ chatId: paid.chat.id, title: 'Paid', account: 'Paid' }],
    pause: { all: expect.any(Number), pausing: [paid.chat.id] },
  })
  // No: it pauses as it was asked to and stays paused, while everything else is not held any more.
  expect(await client.request('pause.resume', { id, chatIds: null, keys: false })).toMatchObject({
    resumed: [],
    pause: { all: null, pausing: [paid.chat.id] },
  })
  release()
  await ended(paid.events)
  expect(lastOf(paid.events)).toMatchObject({ type: 'turn.paused' })
  expect(await paid.status()).toBe('paused')
  // With a yes it goes on.
  agent.script = null
  expect(await resume(null, { keys: true })).toMatchObject({ resumed: [paid.chat.id] })
})

test('a turn that the end of the engine cuts off while it is pausing is paused, not interrupted', async () => {
  const { client, task, restart } = await setup()
  const { chat, events, start, has } = await task('Build')
  await start('Build it', step().script)
  await has('tool.started')
  await client.request('pause.start', { id: randomUUID(), chatIds: null })
  const after = await restart()
  const [last] = (await after.request('chat.list', {})).filter(({ id }) => id === chat.id)
  expect(last?.status).toBe('paused')
  expect(await after.request('pause.get', {})).toMatchObject({ all: expect.any(Number), pausing: [] })
  const kept = await collect(after, chat.id)
  expect(lastOf(kept)).toMatchObject({ type: 'turn.paused', by: 'user' })
  expect(typesOf(events)).not.toContain('turn.stopped')
})

test('Resume all says when the internet is not there, and asks before a task goes on with an API key without a budget', async () => {
  const { net, task, waiting, pause, resume, withKey } = await setup()
  const { id: keyId, client } = await withKey(null)
  // How much the task may spend with the key, which it asks when it begins.
  client.onDecision(({ id, category, status }) => {
    if (category === 'spend' && status === 'waiting') void client.request('decision.answer', { id, answer: '5' })
  })
  const free = await task('Free')
  const paid = await task('Paid', keyId)
  await free.start('ask One? | Yes')
  await waiting()
  await paid.start('ask Two? | Yes')
  await vi.waitFor(async () => expect(await paid.status()).toBe('waiting'), PATIENTLY)
  await pause(null)
  await ended(free.events)
  await ended(paid.events)

  net.online = false
  expect(await resume(null)).toMatchObject({ offline: true, resumed: [] })
  expect(await free.status()).toBe('paused')
  net.online = true

  // Without a yes, nothing that costs money goes on, and nothing else yet either: the user answers once for all.
  const id = randomUUID()
  const asked = await client.request('pause.resume', { id, chatIds: null })
  expect(asked).toMatchObject({ resumed: [], keys: [{ chatId: paid.chat.id, title: 'Paid', account: 'Paid' }] })
  expect(await free.status()).toBe('paused')
  // "Without them": the others go on, and the one with the key stays paused.
  expect(await client.request('pause.resume', { id, chatIds: null, keys: false })).toMatchObject({
    resumed: [free.chat.id],
    pause: { all: null },
  })
  await moment()
  expect(await paid.status()).toBe('paused')
  expect(paid.turns()).toHaveLength(1)
  // With a yes it goes on too.
  expect(await resume(null, { keys: true })).toMatchObject({ resumed: [paid.chat.id] })
})

test('Resume all goes on with an API key as far as its budget, and asks nothing', async () => {
  const { inputs, task, pause, resume, withKey } = await setup()
  const { id: keyId, client } = await withKey(5)
  const paid = await task('Paid', keyId)
  const { script, release } = step()
  await paid.start('Build it', script)
  await paid.has('tool.started')
  await pause(null)
  release()
  await ended(paid.events)
  expect(await paid.status()).toBe('paused')
  expect(await resume(null)).toMatchObject({ resumed: [paid.chat.id], keys: [], failed: [] })
  await vi.waitFor(() => expect(inputs.at(-1)).toMatchObject({ key: { left: 5 } }), PATIENTLY)

  // Meanwhile another task has used the budget up. This one stays paused, says why, and costs nothing.
  await pause(null)
  await ended(paid.events, 2)
  const other = await task('Other', keyId)
  await other.start('Spend it', async function* () {
    yield { type: 'cost', usd: 5 }
    yield { type: 'text.delta', text: 'Spent.' }
    yield { type: 'turn.finished' }
  })
  await ended(other.events)
  const started = inputs.length
  expect(await resume(null)).toMatchObject({
    ...{ resumed: [], keys: [], pause: { all: null } },
    failed: [
      {
        ...{ chatId: paid.chat.id, title: 'Paid', reason: 'login' },
        why: 'The budget of "Paid" for this month is used up, and going on with another account is off. Set a higher one in Settings › Accounts, or choose another account.',
      },
    ],
  })
  await moment()
  expect(await paid.status()).toBe('paused')
  expect(inputs).toHaveLength(started)
  // Nothing of it waits for an answer, and a higher budget lets it go on.
  expect(await client.request('decision.list', { status: 'waiting' })).toEqual([])
  await client.request('account.change', { id: keyId, budget: 20 })
  expect(await resume([paid.chat.id])).toMatchObject({ resumed: [paid.chat.id], keys: [], failed: [] })
  await vi.waitFor(() => expect(inputs.at(-1)).toMatchObject({ key: { left: 15 } }), PATIENTLY)
})

test('the tasks with a command in the background are named before, and can be left out', async () => {
  const { client, task, pause } = await setup()
  const { chat, events, start, status, has } = await task('Server')
  await start('job 60000 pnpm dev')
  await has('jobs')
  expect(await client.request('pause.look', { chatIds: null })).toEqual({
    tasks: [{ chatId: chat.id, workspaceId: expect.any(String), title: 'Server', jobs: ['pnpm dev'] }],
  })
  expect(await pause(null, [chat.id])).toMatchObject({ pausing: [] })
  await moment()
  expect(await status()).toBe('running')
  // Paused anyway: its command ends with it.
  await pause([chat.id])
  await ended(events)
  expect(lastOf(events)).toMatchObject({ type: 'turn.paused' })
})

test('Stop while a task is pausing stops it, and resuming meanwhile lets it work on', async () => {
  const { client, task, pause, resume } = await setup()
  const stopped = await task('Stopped')
  await stopped.start('Build it', step().script)
  await stopped.has('tool.started')
  await pause([stopped.chat.id])
  const [turn] = stopped.turns()
  await client.request('turn.stop', { id: turn?.turnId ?? '' })
  await ended(stopped.events)
  expect(lastOf(stopped.events)).toEqual({ type: 'turn.stopped', by: 'user' })

  const kept = await task('Kept')
  const { script, release } = step()
  await kept.start('Build it', script)
  await kept.has('tool.started')
  await pause([kept.chat.id])
  expect(await resume([kept.chat.id])).toMatchObject({ resumed: [], pause: { pausing: [] } })
  release()
  await moment()
  expect(await kept.status()).toBe('running')
  expect(typesOf(kept.events)).not.toContain('turn.paused')
})

test('an agent that does not end is paused without it, and Resume all goes on with the others and names it', async () => {
  const { client, task, pause, resume } = await setup({ stopWithinMs: 300 })
  const good = await task('Good')
  const { script, release } = step()
  await good.start('Build it', script)
  await good.has('tool.started')
  const hanging = await task('Hanging')
  const { script: hangs, end } = deaf(...DONE)
  await hanging.start('Wait for the CI', hangs)
  await hanging.has('text.delta')

  expect((await pause(null)).pausing.toSorted()).toEqual([good.chat.id, hanging.chat.id].toSorted())
  release()
  await Promise.all([ended(good.events), ended(hanging.events)])
  expect(lastOf(hanging.events)).toEqual({ type: 'turn.paused', by: 'user', kept: 0 })
  expect(noticesOf(hanging.events)).toEqual([expect.stringContaining('did not end within 1 seconds')])
  await vi.waitFor(async () => expect((await client.request('pause.get', {})).pausing).toEqual([]), PATIENTLY)

  expect(await resume()).toMatchObject({
    resumed: [good.chat.id],
    failed: [{ chatId: hanging.chat.id, title: 'Hanging', reason: 'hangs', why: STILL_THERE }],
    pause: { all: null, pausing: [] },
  })
  // Two agents never work in one folder: what the user writes there is refused with why, and so is an Undo.
  await expect(hanging.start('Are you still working?')).rejects.toThrow(STILL_THERE)
  const [turn] = hanging.turns()
  await expect(client.request('turn.undo', { id: turn?.turnId ?? '' })).rejects.toThrow(STILL_THERE)
  expect(hanging.turns()).toHaveLength(1)

  // Once it has ended after all, the chat says so, with nothing of what it did meanwhile, and the task goes on.
  end()
  await vi.waitFor(() => expect(lastOf(hanging.events)).toMatchObject({ type: 'notice', text: HAS_ENDED }), PATIENTLY)
  expect(textOf(hanging.events)).toBe('I wait for the CI.\n')
  expect(hanging.events.filter(isEnd)).toHaveLength(1)
  expect(await hanging.status()).toBe('paused')
  expect(await resume([hanging.chat.id])).toMatchObject({ resumed: [hanging.chat.id], failed: [] })
  await vi.waitFor(() => expect(hanging.turns()).toHaveLength(2), PATIENTLY)
})

test('Stop ends a task whose agent does not end, also while it is pausing', async () => {
  const { client, task, pause } = await setup({ stopWithinMs: 300 })
  const stopped = await task('Stopped')
  await stopped.start('Wait for the CI', deaf().script)
  await stopped.has('text.delta')
  const [turn] = stopped.turns()
  expect((await client.request('turn.stop', { id: turn?.turnId ?? '' })).status).toBe('stopped')
  expect(lastOf(stopped.events)).toMatchObject({ type: 'turn.stopped', by: 'user' })

  const pausing = await task('Pausing')
  const { script, end } = deaf(...DONE)
  await pausing.start('Wait for the CI', script)
  await pausing.has('text.delta')
  await pause(null)
  const [other] = pausing.turns()
  expect((await client.request('turn.stop', { id: other?.turnId ?? '' })).status).toBe('stopped')
  // Stopped, and not paused: "Resume all" does not start it again.
  expect(typesOf(pausing.events)).not.toContain('turn.paused')
  end()
  await vi.waitFor(() => expect(noticesOf(pausing.events)).toContain(HAS_ENDED), PATIENTLY)
  expect(await pausing.status()).toBe('stopped')
  expect(typesOf(pausing.events)).not.toContain('turn.finished')
  expect(await client.request('pause.get', {})).toMatchObject({ pausing: [] })
})

test('an agent that does not end is told as one without the data guard until it has ended, and not only its turn', async () => {
  const { client, project, task } = await setup({ stopWithinMs: 300 })
  await client.request('project.access', { id: project.id, access: 'full' })
  const { chat, events, start, status, turns, has } = await task('Left')
  /** Each time that a client heard of the chat: whether it said so, and whether the chat had the line about its end. */
  const heard: { unguarded: boolean; isTold: boolean }[] = []
  await client.watchEngine((change) => {
    if (change.kind !== 'chat' || change.chat.id !== chat.id) return
    heard.push({ unguarded: change.chat.unguarded === true, isTold: noticesOf(events).includes(HAS_ENDED) })
  })
  const says = async () => (await client.request('chat.list', {})).find(({ id }) => id === chat.id)?.unguarded
  const { script, end } = deaf(...DONE)
  await start('Wait for the CI', script)
  await has('text.delta')
  expect(await says()).toBe(true)
  const [turn] = turns()
  expect((await client.request('turn.stop', { id: turn?.turnId ?? '' })).status).toBe('stopped')
  // The project has the guard again, but this agent goes on without it, whatever its turn says.
  await client.request('project.access', { id: project.id, access: 'guarded' })
  expect(await says()).toBe(true)
  expect(await status()).toBe('stopped')
  heard.length = 0
  end()
  await vi.waitFor(async () => expect(await says()).toBeUndefined(), PATIENTLY)
  // Every client hears it by itself, and not only who asks or by the line that the chat gets after it.
  const without = () => heard.find(({ unguarded }) => !unguarded)
  await vi.waitFor(() => expect(without()).toEqual({ unguarded: false, isTold: false }), PATIENTLY)
  // One that ends when it is told to is gone with its turn.
  await client.request('project.access', { id: project.id, access: 'full' })
  await start('ask Which one? | Red')
  await vi.waitFor(async () => expect(await status()).toBe('waiting'), PATIENTLY)
  expect(await says()).toBe(true)
  await client.request('turn.stop', { id: turns()[1]?.turnId ?? '' })
  expect(await says()).toBeUndefined()
})

test('an agent whose program has ended holds nothing up, also when something still holds its output', async () => {
  const { agent, task, pause, resume } = await setup({ stopWithinMs: 300 })
  const { chat, events, start, turns } = await task('Left')
  const { script, end } = deaf(...DONE)
  await start('Start the server', script)
  await vi.waitFor(() => expect(textOf(events)).toContain('I wait'), PATIENTLY)
  agent.gone = true
  await pause([chat.id])
  await ended(events)
  expect(noticesOf(events)).toEqual([expect.stringContaining('No agent works on it any more')])
  agent.script = null
  expect(await resume([chat.id])).toMatchObject({ resumed: [chat.id], failed: [] })
  await ended(events, 2)
  expect(turns()).toHaveLength(2)
  // What comes of the first agent after that is nothing of the second turn, nor of its own.
  end()
  await moment()
  expect(textOf(events)).not.toContain('The CI is green.')
  expect(noticesOf(events)).not.toContain(HAS_ENDED)
})

test('Resume all does not wait for one task that still ends: all others go on at once', async () => {
  const { client, task, pause, resume } = await setup({ stopWithinMs: 60_000 })
  const good = await task('Good')
  await good.start('ask Which one? | Red')
  await vi.waitFor(async () => expect(await good.status()).toBe('waiting'), PATIENTLY)
  const slow = await task('Slow')
  const { script, end } = deaf()
  await slow.start('Wait for the CI', script)
  await slow.has('text.delta')
  await pause(null)
  await ended(good.events)
  expect(await client.request('pause.get', {})).toMatchObject({ all: expect.any(Number), pausing: [slow.chat.id] })

  let answered = false
  const resuming = resume().finally(() => (answered = true))
  await vi.waitFor(() => expect(good.turns()).toHaveLength(2), PATIENTLY)
  expect(answered).toBe(false)
  expect(await client.request('pause.get', {})).toMatchObject({ all: null, pausing: [slow.chat.id] })
  // It ends as paused, and goes on like the others.
  end()
  expect(await resuming).toMatchObject({ resumed: expect.arrayContaining([good.chat.id, slow.chat.id]), failed: [] })
  expect(typesOf(slow.events)).toContain('turn.paused')
  expect(slow.turns()).toHaveLength(2)
})

test('what the user pauses while a resume is at work stays paused, and a newer Pause all holds', async () => {
  const { client, net, task, pause, resume } = await setup()
  const names = ['One', 'Two']
  const tasks = await Promise.all(names.map((name) => task(name)))
  const [one, two] = tasks as [Awaited<ReturnType<typeof task>>, Awaited<ReturnType<typeof task>>]
  for (const { start, status } of tasks) {
    await start('ask Which one? | Red')
    await vi.waitFor(async () => expect(await status()).toBe('waiting'), PATIENTLY)
  }
  await pause(null)
  await Promise.all(tasks.map(({ events }) => ended(events)))

  // Pause all, pressed while Resume all still looks whether the internet is there.
  const holding = () => {
    let release = () => {}
    net.looking = new Promise((resolve) => (release = resolve))
    return release
  }
  let release = holding()
  let resuming = resume()
  await moment()
  await pause(null)
  release()
  const { resumed, failed, pause: held } = await resuming
  expect(resumed).toEqual([])
  expect(held.all).toEqual(expect.any(Number))
  // In any order: both tasks were made at once.
  expect(failed.map(({ title, reason }) => `${title}: ${reason}`).toSorted()).toEqual(['One: again', 'Two: again'])

  // Pause of one: only that one stays, which no "Resume all" opens, and nothing else is held any more.
  release = holding()
  resuming = resume()
  await moment()
  await pause([two.chat.id])
  release()
  expect(await resuming).toMatchObject({
    resumed: [one.chat.id],
    failed: [{ chatId: two.chat.id, reason: 'own' }],
    pause: { all: null },
  })
  expect(await two.status()).toBe('paused')
  expect(await client.request('pause.get', {})).toMatchObject({ pausing: [] })
})

test('Resume all names what the user paused by itself, but nothing that they ended for good since', async () => {
  const { client, task, pause, resume } = await setup()
  const [rests, done] = [await task('Rests'), await task('Done')]
  for (const { start, status } of [rests, done]) {
    await start('ask Which one? | Red')
    await vi.waitFor(async () => expect(await status()).toBe('waiting'), PATIENTLY)
  }
  await pause([rests.chat.id, done.chat.id])
  await Promise.all([rests, done].map(({ events }) => ended(events)))
  const named = async () => (await resume()).failed.map(({ title, reason }) => `${title}: ${reason}`)
  expect((await named()).toSorted()).toEqual(['Done: own', 'Rests: own'])
  await client.request('chat.enough', { id: done.chat.id, on: true })
  expect(await named()).toEqual(['Rests: own'])
  expect(await done.status()).toBe('paused')
  // By its name it goes on all the same.
  expect(await resume([done.chat.id])).toMatchObject({ resumed: [done.chat.id], failed: [] })
})

test.each(['Pause all', 'Pause'])(
  '%s while a resume looks for the internet counts for a task that still ends its step too',
  async (press) => {
    const { net, task, pause, resume } = await setup()
    // One that is paused already with everything, so that the resume has something to go on with.
    const asks = await task('Asks')
    await asks.start('ask Which one? | Red')
    await vi.waitFor(async () => expect(await asks.status()).toBe('waiting'), PATIENTLY)
    await pause(null)
    await ended(asks.events)
    const builds = await task('Builds')
    const { script, release } = step()
    await builds.start('Build it', script)
    await builds.has('tool.started')

    let look = () => {}
    net.looking = new Promise((resolve) => (look = resolve))
    const resuming = resume()
    await moment()
    expect((await pause(press === 'Pause all' ? null : [builds.chat.id])).pausing).toEqual([builds.chat.id])
    look()
    const { workOn, failed, pause: held } = await resuming
    expect(workOn).toEqual([])
    const reason = press === 'Pause all' ? 'again' : 'own'
    expect(failed).toContainEqual(expect.objectContaining({ chatId: builds.chat.id, reason }))
    expect(held.pausing).toEqual([builds.chat.id])
    // Its step ends, and then it is paused, as they pressed.
    release()
    await ended(builds.events)
    expect(lastOf(builds.events)).toEqual({ type: 'turn.paused', by: 'user', kept: 0 })
    expect(await builds.status()).toBe('paused')
  },
)

test('the engine that ends while an agent does not leaves nothing pausing behind', async () => {
  const { client, task, restart } = await setup({ stopWithinMs: 60_000 })
  const { chat, start, has } = await task('Hanging')
  const { script, end } = deaf()
  await start('Wait for the CI', script)
  await has('text.delta')
  await client.request('pause.start', { id: randomUUID(), chatIds: null })
  expect(await client.request('pause.get', {})).toMatchObject({ pausing: [chat.id] })
  // It ends only while the engine does, and nothing is said of it any more.
  setTimeout(end, 200)
  const after = await restart()
  expect(await after.request('pause.get', {})).toMatchObject({ all: expect.any(Number), pausing: [] })
  expect((await after.request('chat.list', {})).find(({ id }) => id === chat.id)?.status).toBe('paused')
  expect(await after.request('pause.resume', { id: randomUUID(), chatIds: null })).toMatchObject({
    resumed: [chat.id],
    pause: { all: null, pausing: [] },
  })
})

test('what the user writes into a paused task goes on with it, and what it waited for is asked again', async () => {
  const { client, inputs, task, waiting, pause } = await setup()
  const { chat, events, start, status } = await task('Colour')
  await start('ask Which one? | Red | Blue')
  await waiting()
  await pause(null)
  await ended(events)
  await start('Take green')
  await ended(events, 2)
  expect(inputs.at(-1)?.text).toMatch(/do that step again now[\s\S]*Which one\?/)
  expect(await status()).toBe('finished')
  expect(await client.request('decision.list', { status: 'held' })).toEqual([])
  expect(chat.id).toBeTruthy()
})

test('every task of an account pauses at a safe point, for an account that is paused at a time', async () => {
  const { engine, client, accountId, task } = await setup()
  const other = await addAccount(client, 'claude', 'Other')
  const mine = await task('Mine')
  const theirs = await task('Theirs', other)
  const first = step()
  await mine.start('Build it', first.script)
  await mine.has('tool.started')
  await theirs.start('ask Which? | A')
  await vi.waitFor(async () => expect(await theirs.status()).toBe('waiting'), PATIENTLY)
  const paused = engine().pauseAccount(accountId)
  await moment()
  expect(await mine.status()).toBe('running')
  first.release()
  expect(await paused).toMatchObject([{ chatId: mine.chat.id, status: 'paused' }])
  expect(lastOf(mine.events)).toEqual({ type: 'turn.paused', by: 'account', kept: 0 })
  // The tasks of other accounts work on, and nothing else is held.
  expect(await theirs.status()).toBe('waiting')
  expect(await client.request('pause.get', {})).toMatchObject({ all: null, pausing: [] })
})
