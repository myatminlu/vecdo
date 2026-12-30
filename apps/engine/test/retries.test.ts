import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  type AgentEvent,
  type ChatEvent,
  type LimitWindow,
  RETRIES,
  RETRIES_TURN,
  RETRIES_UNKNOWN,
  retryLine,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { kindOf, resetsIn, saysUsageLimit } from '../src/adapters/failures.ts'
import { startEngine } from '../src/engine.ts'
import { NoGuard } from '../src/guard.ts'
import { SILENT_END } from '../src/instructions.ts'
import { notStarted } from '../src/not-started.ts'
import { probeOf } from '../src/online.ts'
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

// When an agent stops for a reason that is not the user and that passes, Vecdo tries again in the same turn, as the
// owner decided on 2026-12-18: up to ten times, and never what trying again cannot fix.

const PATIENTLY = { timeout: 15_000, interval: 30 }
const moment = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms))

/** What the agent does in a run of its own. `stopped`: when Vecdo stops it. */
type Plays = (input: TurnInput, stopped: Promise<void>) => AsyncIterable<AgentEvent>

/**
 * `plays`: what the agent does in its first runs, one list for each, instead of echoing, or how its program ends, or why
 * it does not start.
 */
async function setup({
  retryWait,
  plays = [],
}: {
  retryWait?: (attempt: number) => number
  plays?: (AgentEvent[] | Error | Plays)[]
} = {}) {
  const net = { online: true }
  const plan: { limits: LimitWindow[] } = { limits: [] }
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 2 })
  const adapter: AgentAdapter = {
    ...echo,
    check: async (...asked) => ({ ...(await echo.check(...asked)), limits: plan.limits, limitsAt: Date.now() }),
    run(input) {
      inputs.push(input)
      const play = plays[inputs.length - 1]
      const run = play ? null : echo.run(input)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      // Like a CLI, which says that it has taken the conversation up before anything else.
      const events = async function* (): AsyncGenerator<AgentEvent> {
        if (play instanceof Error) throw play
        yield { type: 'session.started', nativeSessionId: input.session?.id ?? randomUUID() }
        if (run) yield* run.events
        else if (play) yield* typeof play === 'function' ? play(input, stopped) : play
      }
      return run ? { ...run, events: events() } : { events: events(), stop }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const open = () =>
    startEngine(
      data,
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{ guard: (command: string[]) => command, secrets: memorySecrets(), networkPollMs: 30 },
        ...(retryWait ? { retryWait } : {}),
        online: async () => net.online,
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo', 'Main')
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Try' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Try' })
  const events: ChatEvent[] = await collect(client, chat.id)
  const start = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  /** Says it and waits for the end of the turn. Gives what happened in it. */
  const say = async (text: string) => {
    const from = events.length
    const turns = events.filter(({ event }) => event.type === 'turn.started').length
    await start(text)
    await ended(events, turns + 1)
    return events.slice(from)
  }
  const restart = async () => {
    await engine.close()
    engine = await open()
    client = await connect(engine)
    return client
  }
  return { client, net, plan, inputs, chat, events, start, say, restart }
}

/** A run of the agent that ends with an error, after a step that worked or failed when one is named. */
const failing = (reason: 'network' | 'other', step?: 'worked' | 'failed'): AgentEvent[] => [
  ...(step
    ? ([
        { type: 'tool.started', id: 's', kind: 'command', title: 'git status' },
        { type: 'tool.finished', id: 's', ok: step === 'worked' },
      ] as const)
    : []),
  { type: 'turn.failed', reason, message: reason === 'network' ? 'fetch failed' : 'Something broke' },
]

const triesIn = (events: ChatEvent[]) =>
  events.flatMap(({ event }) =>
    event.type === 'retry' ? [{ attempt: event.attempt, of: event.of, at: event.at }] : [],
  )
const count = (events: ChatEvent[], type: ChatEvent['event']['type']) =>
  events.filter(({ event }) => event.type === type).length

test('on a computer without a data guard the task says so once, and is not tried again', async () => {
  // As the guard of a Windows before 11 24H2: a first task on one was tried again and again (the journey of 2026-12-26).
  const why = 'This Windows has no data guard'
  const { inputs, say } = await setup({ plays: [new NoGuard(why)] })
  const events = await say('HI')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.failed', reason: 'other', message: why })
  expect(triesIn(events)).toEqual([])
  expect(inputs).toHaveLength(1)
})

test('an error that passes is tried again in the same turn, and the chat says which try it is and why', async () => {
  const { inputs, say } = await setup()
  const events = await say('fail network 3')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(textOf(events)).toBe('It works again after 3 errors.')
  // One turn, and no client sent anything again.
  expect(count(events, 'turn.started')).toBe(1)
  expect(triesIn(events)).toEqual([1, 2, 3].map((attempt) => ({ attempt, of: RETRIES, at: expect.any(Number) })))
  const [first] = events.filter(({ event }) => event.type === 'retry')
  expect(first?.event).toMatchObject({ reason: 'network', message: 'Pretended error 1 of 3' })
  // Its CLI may have kept the message, so the agent is told that it is the same one, not a second.
  expect(inputs).toHaveLength(4)
  expect(inputs[0]?.text).toBe('fail network 3')
  expect(inputs[1]?.text).toMatch(
    /^\(You were cut off because the connection to the provider was lost, before you answered\. What follows is the same message once more.*\)\n\nfail network 3$/s,
  )
})

test('after the tenth try it stops and says so', async () => {
  const { inputs, say, client, chat } = await setup()
  const events = await say('fail overloaded 50')
  expect(triesIn(events).map(({ attempt }) => attempt)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  expect(inputs).toHaveLength(11)
  expect(events.at(-1)?.event).toEqual({
    type: 'turn.failed',
    reason: 'overloaded',
    message:
      'Tried again 10 times and it still fails, so Vecdo stopped trying. The last error: Pretended error 11 of 50',
  })
  const [listed] = (await client.request('chat.list', {})).filter(({ id }) => id === chat.id)
  expect(listed?.status).toBe('failed')
})

test('the count starts again when the agent got somewhere, and it is told what may have happened', async () => {
  const { inputs, say } = await setup()
  const events = await say('fail network 12 step')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  // Twelve errors, more than ten, but a step finished before each: every one is the first try again.
  expect(triesIn(events).map(({ attempt }) => attempt)).toEqual(Array.from({ length: 12 }, () => 1))
  // It has worked, so it goes on instead of getting the message once more.
  expect(inputs[1]?.text).toMatch(/^You were cut off because the connection to the provider was lost\. Go on exactly/)
  expect(inputs[1]?.text).not.toContain('fail network')
})

test('an error that comes back after every step is not tried without end: thirty times in a turn', async () => {
  const { inputs, say } = await setup()
  // The agent looks first each time, as it is told to, so a step works before every error.
  const events = await say('fail network 50 step')
  const tries = events.flatMap(({ event }) => (event.type === 'retry' ? [event] : []))
  expect(tries).toHaveLength(RETRIES_TURN)
  expect(tries.every(({ attempt }) => attempt === 1)).toBe(true)
  expect(tries.map(({ total }) => total)).toEqual(Array.from({ length: RETRIES_TURN }, (_, at) => at + 1))
  expect(inputs).toHaveLength(RETRIES_TURN + 1)
  expect(events.at(-1)?.event).toMatchObject({
    type: 'turn.failed',
    reason: 'network',
    message: expect.stringMatching(/^Tried again 30 times in this turn\. .* The last error: Pretended error 31 of 50$/),
  })
})

test('a step that failed is no progress: the count goes on', async () => {
  const { say } = await setup({ plays: Array.from({ length: 11 }, () => failing('network', 'failed')) })
  const events = await say('Go')
  expect(triesIn(events).map(({ attempt }) => attempt)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  expect(events.at(-1)?.event).toMatchObject({ message: expect.stringContaining('Tried again 10 times and') })
})

test('each kind of error has its own tries: lost connections take none of the two after an unknown error', async () => {
  const plays = [failing('network'), failing('network'), failing('other'), failing('other'), failing('other')]
  const { inputs, say } = await setup({ plays })
  const events = await say('Go')
  expect(triesIn(events).map(({ attempt, of }) => [attempt, of])).toEqual([
    [1, RETRIES],
    [2, RETRIES],
    [1, RETRIES_UNKNOWN],
    [2, RETRIES_UNKNOWN],
  ])
  expect(inputs).toHaveLength(5)
  expect(events.at(-1)?.event).toMatchObject({
    reason: 'other',
    message: 'Tried again 2 times and it still fails, so Vecdo stopped trying. The last error: Something broke',
  })
})

test('an error of no known kind is tried twice in a turn, also when a step worked before each', async () => {
  const { inputs, say } = await setup({ plays: Array.from({ length: 5 }, () => failing('other', 'worked')) })
  const events = await say('Go')
  expect(triesIn(events).map(({ attempt, of }) => [attempt, of])).toEqual([
    [1, RETRIES_UNKNOWN],
    [2, RETRIES_UNKNOWN],
  ])
  expect(inputs).toHaveLength(3)
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.failed', reason: 'other' })
})

test.each(['invalid', 'model_unavailable', 'limit', 'checks'] as const)(
  'what trying again cannot fix is not tried again: %s',
  async (reason) => {
    const { inputs, say } = await setup()
    const events = await say(`fail ${reason} 5`)
    expect(triesIn(events)).toEqual([])
    expect(inputs).toHaveLength(1)
    expect(events.findLast(({ event }) => event.type === 'turn.failed')?.event).toMatchObject({ reason })
  },
)

test('an error of no known kind is tried twice, not ten times', async () => {
  const { inputs, say } = await setup()
  const events = await say('fail other 5')
  expect(triesIn(events).map(({ attempt, of }) => [attempt, of])).toEqual([
    [1, RETRIES_UNKNOWN],
    [2, RETRIES_UNKNOWN],
  ])
  expect(inputs).toHaveLength(3)
  expect(events.at(-1)?.event).toMatchObject({
    type: 'turn.failed',
    reason: 'other',
    message: expect.stringContaining('Tried again 2 times'),
  })
})

test('an agent that Windows does not start in the guard is tried twice, not ten times, and the chat says what is in the way', async () => {
  const why =
    'Could not start the program in the guard: msedge.exe (process 4711) keeps a file to itself that the guard has to protect. Try again when that program is done with it or closed. The file: C:\\x (0x80070020)'
  const { inputs, say } = await setup({ plays: Array.from({ length: 5 }, () => new Error(why)) })
  const events = await say('Go')
  expect(triesIn(events).map(({ attempt, of }) => [attempt, of])).toEqual([
    [1, RETRIES_UNKNOWN],
    [2, RETRIES_UNKNOWN],
  ])
  expect(inputs).toHaveLength(3)
  expect(events.at(-1)?.event).toMatchObject({ reason: 'other', message: expect.stringContaining(why) })
  // Which program, and what to do, stands in the part that the line of a try shows.
  const [first] = events.filter(({ event }) => event.type === 'retry')
  const line = first?.event.type === 'retry' ? retryLine(first.event, first.at) : ''
  expect(line).toContain('msedge.exe (process 4711) keeps a file to itself')
  expect(line).toContain('Try again when that program is done with it or closed.')
})

test('a CLI that Windows blocks ends the turn at once with what to do, and is not tried again', async () => {
  const file = 'C:\\bin\\claude.exe'
  const blocked = notStarted(`Could not start ${file}: Windows error 1260`, file) as Error
  const { inputs, say } = await setup({ plays: [blocked] })
  const events = await say('Go')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.failed', reason: 'other', message: blocked.message })
  expect(triesIn(events)).toEqual([])
  expect(inputs).toHaveLength(1)
})

test('a CLI that is just being updated is tried again until it starts', async () => {
  const file = 'C:\\bin\\claude.exe'
  const held = notStarted(`Could not start ${file}: Windows error 32`, file) as Error
  const { inputs, say } = await setup({ plays: [held, held, held] })
  const events = await say('Go')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(triesIn(events).map(({ of }) => of)).toEqual([RETRIES, RETRIES, RETRIES])
  expect(inputs).toHaveLength(4)
})

test('while the internet is not there no try is used: it waits for the network and tries then', async () => {
  const { net, inputs, events, start } = await setup()
  net.online = false
  await start('fail network 1')
  await vi.waitFor(() => expect(triesIn(events)).toHaveLength(1), PATIENTLY)
  await moment(300)
  // Nothing is tried while it is offline, however long that takes.
  expect(triesIn(events)).toEqual([{ attempt: 0, of: RETRIES, at: null }])
  expect(inputs).toHaveLength(1)
  net.online = true
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(inputs).toHaveLength(2)
  const notices = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices).toContain('The network is back, so the agent goes on.')
})

test('a stop of the user and a pause end the waiting at once', async () => {
  const { client, chat, events, start } = await setup({ retryWait: () => 60_000 })
  const turn = await start('fail network 3')
  await vi.waitFor(() => expect(triesIn(events)).toHaveLength(1), PATIENTLY)
  await client.request('turn.stop', { id: turn.id })
  await ended(events, 1, 3_000)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })

  await start('fail overloaded 3')
  await vi.waitFor(() => expect(triesIn(events)).toHaveLength(2), PATIENTLY)
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
  await ended(events, 2, 3_000)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.paused', by: 'user', kept: 0 })
})

test('the tries are kept with the turn: after a restart of the engine it counts on', async () => {
  const { events, start, restart, chat } = await setup({ retryWait: (attempt) => (attempt === 2 ? 60_000 : 5) })
  await start('fail network 9')
  // The first try has failed too, and it waits for the second.
  await vi.waitFor(() => expect(triesIn(events).map(({ attempt }) => attempt)).toEqual([1, 2]), PATIENTLY)
  const after = await restart()
  const later = await collect(after, chat.id)
  // Vecdo goes on with what the shutdown cut off, and the next try is the third, not the first again.
  await vi.waitFor(() => expect(triesIn(later).length).toBeGreaterThanOrEqual(3), PATIENTLY)
  expect(
    triesIn(later)
      .slice(0, 3)
      .map(({ attempt }) => attempt),
  ).toEqual([1, 2, 3])
  // And so do all the tries of the turn, of which there are thirty at most.
  const all = later.flatMap(({ event }) => (event.type === 'retry' ? [event.total] : []))
  expect(all.slice(0, 3)).toEqual([1, 2, 3])
  expect(later.filter(({ event }) => event.type === 'turn.started')).toHaveLength(2)
})

test('a short limit of requests is tried again, but the usage limit of the plan goes the way of limits', async () => {
  const { plan, inputs, say } = await setup()
  const short = await say('fail rate 2')
  expect(triesIn(short).map(({ attempt }) => attempt)).toEqual([1, 2])
  expect(short.at(-1)?.event).toEqual({ type: 'turn.finished' })

  // What the CLI calls a short limit, while the login has nothing left: that is the usage limit, which is not tried.
  plan.limits = [
    { period: 'week', minutes: 7 * 24 * 60, usedPercent: 100, resetsAt: Date.now() + 3_600_000, model: null },
  ]
  const before = inputs.length
  const used = await say('fail rate 2 ')
  expect(triesIn(used)).toEqual([])
  expect(inputs).toHaveLength(before + 1)
  expect(used.findLast(({ event }) => event.type === 'turn.failed')?.event).toMatchObject({ reason: 'limit' })
})

test('a key keeps its budget on every try: once it is used up, nothing is tried again', async () => {
  const runs: TurnInput[] = []
  // Each try costs 40 cents and then loses its connection.
  const adapter: AgentAdapter = {
    ...echoAdapter({ delayMs: 2 }),
    keyPattern: /^sk-test-/,
    run(input) {
      runs.push(input)
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'cost', usd: 0.4 }
        yield { type: 'turn.failed', reason: 'network', message: 'fetch failed' }
      }
      return { events: events(), stop: () => {} }
    },
  }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { guard: (command: string[]) => command, secrets: memorySecrets(), online: async () => true },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = randomUUID()
  await client.request('account.add', {
    ...{ id: accountId, family: 'claude', label: 'Paid' },
    key: { secret: 'sk-test-0123456789', budget: 1 },
  })
  // How much the task may spend with the key, which it asks when it begins: all of the budget.
  client.onDecision(({ id, category, status }) => {
    if (category === 'spend' && status === 'waiting') void client.request('decision.answer', { id, answer: '1' })
  })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Key' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Key' })
  const events: ChatEvent[] = await collect(client, chat.id)
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'Go' })
  await ended(events)
  // 40, 80 and 120 cents: the third try used the budget of one dollar up, so there is no fourth, of ten.
  expect(runs).toHaveLength(3)
  expect(triesIn(events).map(({ attempt }) => attempt)).toEqual([1, 2])
  expect(events.findLast(({ event }) => event.type === 'turn.failed')?.event).toMatchObject({ reason: 'limit' })
  expect((await client.request('account.list', {})).find(({ id }) => id === accountId)?.spent).toBeCloseTo(1.2)
  // Nothing goes on by itself with a key, and the chat says so and what to press.
  await vi.waitFor(() => {
    expect(events.at(-1)?.event).toMatchObject({ type: 'notice', needsYou: true, stays: true })
    expect(JSON.stringify(events.at(-1)?.event)).toContain('Raise its budget in Accounts')
  }, PATIENTLY)
})

// A turn in which the agent said and did nothing is not done, as the owner asked on 2026-12-25: after Resume tasks said
// "Done" and had done nothing.

/** A run that ends well, without a word and without a step. */
const SILENT: AgentEvent[] = [{ type: 'turn.finished' }]
const says = (text: string): AgentEvent[] => [{ type: 'text.delta', text }, { type: 'turn.finished' }]
const step = (ok: boolean): AgentEvent[] => [
  { type: 'tool.started', id: 's', kind: 'command', title: 'git status' },
  { type: 'tool.finished', id: 's', ok },
  { type: 'turn.finished' },
]

test('an agent that ends without a word and without a step gets the message once more, and is told why', async () => {
  const { inputs, say } = await setup({ plays: [SILENT, says('Built.')] })
  const events = await say('Build it')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(count(events, 'turn.finished')).toBe(1)
  expect(textOf(events)).toBe('Built.')
  expect(triesIn(events).map(({ attempt, of }) => [attempt, of])).toEqual([[1, RETRIES_UNKNOWN]])
  // In the conversation that it has begun, with the whole message.
  expect(inputs).toHaveLength(2)
  expect(inputs[1]?.session).not.toBeNull()
  expect(inputs[1]?.text).toMatch(
    /^\(You ended without a word and without a step\..* the same message once more, not a new one\..*\)\n\nBuild it$/s,
  )
})

test('a turn in which nothing was done is never "Done", nor tried without end: it says why and what helps', async () => {
  const { inputs, say, client, chat } = await setup({ plays: Array.from({ length: 9 }, () => SILENT) })
  const events = await say('Build it')
  expect(count(events, 'turn.finished')).toBe(0)
  expect(events.at(-1)?.event).toEqual({
    type: 'turn.failed',
    reason: 'other',
    message:
      'The agent ended without saying or doing anything, also when Vecdo asked again. Write what it should do next, or choose another model or account.',
  })
  expect(inputs).toHaveLength(1 + RETRIES_UNKNOWN)
  // Told once that it said nothing, not once more with each try.
  expect(inputs.at(-1)?.text.match(/You ended without a word/g)).toHaveLength(1)
  const [listed] = (await client.request('chat.list', {})).filter(({ id }) => id === chat.id)
  expect(listed?.status).toBe('failed')
  // It uses up nothing after that: nothing starts by itself.
  await moment()
  expect(inputs).toHaveLength(1 + RETRIES_UNKNOWN)
})

const STAYS_SILENT = 'The agent ended without saying or doing anything, also when Vecdo asked again. Write what it'

test('an agent that did nothing has tries of its own: two unknown errors before that take none of them', async () => {
  const [error, built] = [failing('other'), says('Built.')]
  const { say } = await setup({
    plays: [...[error, error, SILENT, built], ...[error, SILENT, error, SILENT, SILENT]],
  })
  const kinds = (events: ChatEvent[]) =>
    events.flatMap(({ event }) => (event.type === 'retry' ? [[event.message, event.attempt, event.of]] : []))
  const [unknown, silent] = ['Something broke', SILENT_END]
  const events = await say('Build it')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(kinds(events)).toEqual([
    [unknown, 1, 2],
    [unknown, 2, 2],
    [silent, 1, 2],
  ])
  // Mixed they are not tried without end either.
  const later = await say('And the rest')
  expect(kinds(later)).toEqual([
    [unknown, 1, 2],
    [silent, 1, 2],
    [unknown, 2, 2],
    [silent, 2, 2],
  ])
  expect(later.at(-1)?.event).toMatchObject({ type: 'turn.failed', message: expect.stringContaining(STAYS_SILENT) })
})

test('where the turn is not tried any more, nothing says that Vecdo asked again', async () => {
  const before = Array.from({ length: RETRIES_TURN }, () => failing('network', 'worked'))
  const { inputs, say } = await setup({ plays: [...before, SILENT] })
  const events = await say('Build it')
  expect(inputs).toHaveLength(RETRIES_TURN + 1)
  expect(events.at(-1)?.event).toEqual({
    type: 'turn.failed',
    reason: 'other',
    message:
      'The agent ended without saying or doing anything. Write what it should do next, or choose another model or account.',
  })
})

test('after a restart of the engine it is not asked anew from the first try on', async () => {
  const { chat, events, inputs, start, restart } = await setup({
    retryWait: (attempt) => (attempt === 2 ? 60_000 : 5),
    plays: Array.from({ length: 9 }, () => SILENT),
  })
  await start('Build it')
  // It said nothing twice, and Vecdo waits to ask it for the last time.
  await vi.waitFor(() => expect(triesIn(events).map(({ attempt }) => attempt)).toEqual([1, 2]), PATIENTLY)
  const later = await collect(await restart(), chat.id)
  await ended(later, 2)
  expect(later.at(-1)?.event).toMatchObject({ type: 'turn.failed', message: expect.stringContaining(STAYS_SILENT) })
  expect(triesIn(later)).toHaveLength(2)
  expect(inputs).toHaveLength(3)
})

test.each<[string, AgentEvent[] | Plays]>([
  ['a short answer', says('yes')],
  ['a step without a word', step(true)],
  ['a step that failed', step(false)],
  ['a skill', [{ type: 'skill.used', id: 's', name: 'code-review' }, ...SILENT]],
  ['a page', [{ type: 'artifact', name: 'plan', title: 'Plan', kind: 'html' }, ...SILENT]],
  [
    'only a question',
    async function* ({ ask }) {
      await ask({ title: 'Which one?', detail: null, options: [], multiple: false })
      yield* SILENT
    },
  ],
  [
    'a command that its CLI does not name',
    async function* ({ permit }) {
      await permit('git status', null, null)
      yield* SILENT
    },
  ],
  [
    'a tool of a server that its CLI connects to itself',
    async function* ({ useTool }) {
      await useTool('figma', 'create_new_file', { name: 'Shop' })
      yield* SILENT
    },
  ],
])('an agent that did something is done, however little it said: %s', async (_, play) => {
  const { client, inputs, say } = await setup({ plays: [play] })
  client.onDecision(({ id, status }) => {
    if (status === 'waiting') void client.request('decision.answer', { id, answer: 'The first' })
  })
  const events = await say('Go')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(triesIn(events)).toEqual([])
  expect(inputs).toHaveLength(1)
})

test('what an agent only thinks, blank lines, what it used and jobs that are none are no work', async () => {
  const nothing: AgentEvent[] = [
    { type: 'thinking', text: 'There is nothing to do.\n\n' },
    { type: 'text.delta', text: ' \n' },
    { type: 'jobs', jobs: [], waiting: false },
    { type: 'context.updated', usedTokens: 10, windowTokens: 100 },
    { type: 'usage', tokens: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 }, usd: null },
    { type: 'turn.finished' },
  ]
  const { inputs, say } = await setup({ plays: [nothing, says('ok')] })
  const events = await say('Go')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(triesIn(events)).toHaveLength(1)
  expect(inputs).toHaveLength(2)
})

test('one that had worked before it ended so goes on, and looks first at what may have run', async () => {
  const pushes: AgentEvent[] = [
    { type: 'tool.started', id: 'p', kind: 'command', title: 'git push origin main' },
    { type: 'turn.failed', reason: 'network', message: 'fetch failed' },
  ]
  const { inputs, say } = await setup({ plays: [pushes, SILENT, says('It was pushed.')] })
  const events = await say('Push it')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  // Never the message once more, or it would push twice.
  expect(inputs).toHaveLength(3)
  expect(inputs[2]?.text).toMatch(/^You ended without a word and without a step\. .*Go on exactly where you stopped\./)
  expect(inputs[2]?.text).toContain('Check what it did before you repeat it:\n- git push origin main')
  expect(inputs[2]?.text).not.toContain('Push it')
})

test('a pause and a stop in the moment of such an end count: the turn is not done, and goes on after Resume', async () => {
  const quiet: Plays = async function* (_, stopped) {
    await stopped
    yield* SILENT
  }
  const { client, chat, inputs, events, start } = await setup({ plays: [quiet, says('Built.'), quiet] })
  await start('Build it')
  await vi.waitFor(() => expect(inputs).toHaveLength(1), PATIENTLY)
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
  await ended(events)
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.paused', by: 'user' })
  await client.request('pause.resume', { id: randomUUID(), chatIds: [chat.id] })
  await ended(events, 2)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(textOf(events)).toBe('Built.')

  const turn = await start('And now this')
  await vi.waitFor(() => expect(inputs).toHaveLength(3), PATIENTLY)
  await client.request('turn.stop', { id: turn.id })
  await ended(events, 3)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
  await moment()
  expect(inputs).toHaveLength(3)
})

test('the words of an error tell its kind when the CLI names none', () => {
  expect(kindOf('API Error: 529 {"type":"overloaded_error"}')).toBe('overloaded')
  expect(kindOf('API Error: 500 Internal server error')).toBe('overloaded')
  expect(kindOf('API Error: 429 Too many requests')).toBe('rate')
  expect(kindOf('API Error: 400 {"type":"invalid_request_error"}')).toBe('invalid')
  expect(kindOf('Prompt is too long')).toBe('invalid')
  expect(kindOf('TypeError: fetch failed (ECONNRESET)')).toBe('network')
  expect(kindOf('stream disconnected before completion')).toBe('network')
  expect(kindOf('getaddrinfo ENOTFOUND api.anthropic.com')).toBe('network')
  expect(kindOf('The agent could not find the file')).toBeNull()
})

// The words of agy 1.5.24 and 1.6.5, as they stand in its program: what it says changes with its updates of itself.
test.each([
  'Individual quota reached. Resets in 126h59m49s.',
  '5-hour usage limit reached',
  '5-hour third-party usage limit reached',
  'Weekly limit reached. Resets in 3d.',
  'Third-party quota reached',
  "You've reached your weekly limit. Resets Jan 2 at 9:00 AM.",
  "You've reached your quota limit. Resets in 4h.",
  'You have exhausted your quota on this model.',
  'You have exhausted your capacity on this model. Your quota will reset after 2h36m36s.',
])('a usage limit in the words of a CLI that names no kind: %s', (words) => {
  expect(saysUsageLimit(words)).toBe(true)
})

test('what is no usage limit is not taken for one', () => {
  for (const words of [
    'API Error: 429 rate_limit_error: This request would exceed the rate limit per minute',
    'You have exhausted your capacity on this model.',
    'Prompt is too long: 214000 tokens, the limit is 200000',
    'Your answer reached the output limit',
    'The upload limit of 20 MB was reached',
    'Rate limit reached for requests',
  ])
    expect(saysUsageLimit(words), words).toBe(false)
  // What the login may use at once, which passes.
  expect(kindOf('You have exhausted your capacity on this model.')).toBe('rate')
})

test('when a limit resets is read from the words of a CLI, where they say how long it still is', () => {
  const [HOUR, MINUTE] = [3_600_000, 60_000]
  expect(resetsIn('Individual quota reached. Resets in 126h59m49s.', 1_000)).toBe(
    1_000 + 126 * HOUR + 59 * MINUTE + 49_000,
  )
  expect(resetsIn('Weekly limit reached. Resets in 3d 2h.', 0)).toBe(74 * HOUR)
  expect(resetsIn('Reset after 12 minutes', 0)).toBe(12 * MINUTE)
  expect(resetsIn('5-hour usage limit reached', 0)).toBeUndefined()
  expect(resetsIn('You have hit your limit. Resets Jan 2 at 9:00 AM.', 0)).toBeUndefined()
  expect(resetsIn('Resets in a while', 0)).toBeUndefined()
})

test('the chat says a try in words, and the network is asked only where the CLI itself goes', () => {
  const event = { attempt: 3, of: 10, reason: 'network' as const, message: 'fetch failed', at: 20_000 }
  expect(retryLine(event, 0)).toBe(
    'The connection to the provider was lost: fetch failed. Trying again in 20 s, try 3 of 10.',
  )
  expect(retryLine({ ...event, at: 300_000 }, 0)).toContain('Trying again in 5 min, try 3 of 10.')
  expect(retryLine({ ...event, attempt: 2, at: null }, 0)).toBe(
    'The connection to the provider was lost: fetch failed. There is no internet now, so Vecdo waits for it and tries then. That uses none of the 10 tries.',
  )
  // Of no known kind: an error, or what Vecdo saw of the agent, which is none.
  expect(retryLine({ ...event, reason: 'other', message: 'spawn EIO' }, 0)).toBe(
    'An error stopped the agent: spawn EIO. Trying again in 20 s, try 3 of 10.',
  )
  expect(retryLine({ ...event, reason: 'other', message: '' }, 0)).toContain('An error stopped the agent. Trying')
  expect(retryLine({ ...event, reason: 'other', message: SILENT_END, attempt: 1, of: 2 }, 0)).toBe(
    'The agent ended without saying or doing anything. Trying again in 20 s, try 1 of 2.',
  )
  expect(probeOf('api.anthropic.com', {})).toEqual({ host: 'api.anthropic.com', port: 443 })
  expect(probeOf('api.anthropic.com', { HTTPS_PROXY: 'http://proxy.local:3128' })).toEqual({
    host: 'proxy.local',
    port: 3128,
  })
  expect(probeOf('api.anthropic.com', { VECDO_NET_PROBE: '127.0.0.1:9' })).toEqual({ host: '127.0.0.1', port: 9 })
  expect(probeOf('api.anthropic.com', { VECDO_NET_PROBE: 'off' })).toBeNull()
  // An agent that needs no host, like the echo agent, works without the internet.
  expect(probeOf(null, {})).toBeNull()
})
