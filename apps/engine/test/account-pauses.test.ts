import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  type Account,
  type AgentEvent,
  BEFORE_RESET_MS,
  type ChatEvent,
  CONTINUE,
  followReset,
  PERMISSION,
  pauseBeforeReset,
  type Settings,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { REVIEW_INSTRUCTIONS } from '../src/instructions.ts'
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

// Pausing an account, as the owner decided on 2026-12-19: Vecdo never chooses it by itself, the user still can by hand.
// At the time that the user set, like 15 minutes before its week starts again, its agents stop and go on elsewhere.

type Script = (input: TurnInput, stopped: Promise<void>) => AsyncGenerator<AgentEvent>

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const PATIENTLY = { timeout: 20_000, interval: 30 }
const tool = (name: string, args: object) => `tool ${name} ${JSON.stringify(args)}`
const typesOf = (events: ChatEvent[]) => events.map(({ event }) => event.type)
/** Long enough for several looks at the clock, which come every 20 ms here. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300))

/** An agent that works until it is stopped. */
const works: Script = async function* (_, stopped) {
  yield { type: 'text.delta', text: 'Working.' }
  await stopped
}

/** A command that runs until the test lets it end, and an agent that would work on after it. */
function step() {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const script: Script = async function* (_, stopped) {
    yield { type: 'tool.started', id: 's1', kind: 'command', title: 'pnpm build' }
    if ((await Promise.race([released.then(() => 'ended'), stopped.then(() => 'cut')])) === 'cut') return
    yield { type: 'tool.finished', id: 's1', ok: true }
    await stopped
  }
  return { script, release }
}

/**
 * An engine with logins of one family, "Saya" and "YEC" and perhaps more, whose agents do what the test says. The test
 * moves the clock of the whole engine, so nothing depends on how fast the computer is.
 */
async function setup({ more = [] as string[], settings = {} as Partial<Settings> } = {}) {
  const real = Date.now.bind(Date)
  const clock = { ahead: 0 }
  vi.spyOn(Date, 'now').mockImplementation(() => real() + clock.ahead)
  onTestFinished(() => void vi.restoreAllMocks())
  /** How much of each login is used, and when its week starts again. */
  const plan = { used: new Map<string, number>(), resetsAt: real() + 3 * DAY, checks: 0, checking: Promise.resolve() }
  const inputs: TurnInput[] = []
  const agent: { script: Script | null } = { script: null }
  const echo = echoAdapter({ delayMs: 2 })
  const adapter: AgentAdapter = {
    ...echo,
    keyPattern: /^sk-test-/,
    async check(account) {
      plan.checks++
      await plan.checking
      const used = plan.used.get(account.label) ?? 20
      const limits = [
        { period: 'week' as const, model: null, usedPercent: used, resetsAt: plan.resetsAt, minutes: 10_080 },
      ]
      const models = [{ id: 'echo', name: 'Echo', isDefault: true, efforts: ['low', 'high'], defaultEffort: null }]
      return { ...(await echo.check(account, null)), limits, models } as Awaited<ReturnType<AgentAdapter['check']>>
    },
    run(input) {
      inputs.push(input)
      const { script } = agent
      if (!script || input.instructions === REVIEW_INSTRUCTIONS) return echo.run(input)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      return { events: script(input, stopped), stop }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const open = () =>
    startEngine(
      data,
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{
          guard: (command: string[]) => command,
          secrets: memorySecrets(),
          goOnRetryMs: 50,
          startLine: { gapMs: 0 },
        },
        ...{ online: async () => true, accountPauseMs: 20, pauseGraceMs: 60_000 },
        ...{ automations: { tickMs: 20 }, wakes: { soonMs: 10, finishedMs: 10, againMs: 10, laterMs: 50 } },
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  await client.request('settings.set', { review: false, autoSwitch: true, ...settings })
  const ids = new Map<string, string>()
  for (const label of ['Saya', 'YEC', ...more]) {
    const id = await addAccount(client, 'claude', label, temporaryFolder())
    await client.request('account.check', { id })
    ids.set(label, id)
  }
  /** An API key with this budget for a month, in US dollars. */
  const addKey = async (label: string, budget: number) => {
    const id = randomUUID()
    const key = { secret: 'sk-test-0123456789', budget }
    await client.request('account.add', { id, family: 'claude', label, home: null, key })
    await client.request('account.check', { id })
    ids.set(label, id)
    return id
  }
  const idOf = (label: string) => ids.get(label) ?? ''
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })

  const account = async (label: string): Promise<Account> => {
    const found = (await client.request('account.list', {})).find(({ id }) => id === idOf(label))
    if (!found) throw new Error(`No ${label}`)
    return found
  }
  const chatOf = async (id: string) => (await client.request('chat.list', {})).find((chat) => chat.id === id)
  const nameOf = (accountId: string | undefined) => [...ids].find(([, id]) => id === accountId)?.[0]
  const task = async (name: string, by = 'Saya') => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events: ChatEvent[] = await collect(client, chat.id)
    /** Until its agent runs, because what the next one does may be another script by then. */
    const start = async (text: string, script: Script | null = null, who = by) => {
      agent.script = script
      const before = inputs.length
      const turn = await client.request('turn.start', {
        ...{ id: randomUUID(), chatId: chat.id, accountId: idOf(who), model: 'echo', effort: 'high' as const, text },
      })
      await vi.waitFor(() => expect(inputs.length).toBeGreaterThan(before), PATIENTLY)
      return turn
    }
    return {
      ...{ id: chat.id, workspace, events, start },
      status: async () => (await chatOf(chat.id))?.status,
      /** The login that works, or worked last. */
      by: async () => nameOf((await chatOf(chat.id))?.lastTurn?.accountId),
      turns: () => events.map(({ event }) => event).filter((event) => event.type === 'turn.started'),
      notices: () => events.flatMap(({ event }) => (event.type === 'notice' ? [event] : [])),
      has: (type: ChatEvent['event']['type']) => vi.waitFor(() => expect(typesOf(events)).toContain(type), PATIENTLY),
    }
  }
  const pause = (label: string, inMs: number | null, more: object = {}) =>
    client.request('account.pause', {
      id: idOf(label),
      pause: inMs === null ? null : { from: Date.now() + inMs, until: null, ...more },
    })
  const waiting = (status: 'waiting' | 'held' = 'waiting') =>
    vi.waitFor(async () => {
      const [decision] = await client.request('decision.list', { status })
      if (!decision) throw new Error('Nothing is asked yet')
      return decision
    }, PATIENTLY)
  return {
    ...{ clock, plan, inputs, agent, idOf, project, account, addKey, task, pause, waiting, chatOf, nameOf },
    client: () => client,
    close: () => engine.close(),
    /** The engine runs again, like after a restart of the computer. */
    async reopen() {
      engine = await open()
      client = await connect(engine)
    },
  }
}

const movesTo = (t: { by: () => Promise<string | undefined>; turns: () => unknown[] }, label: string, turns = 2) =>
  vi.waitFor(async () => {
    expect(t.turns()).toHaveLength(turns)
    expect(await t.by()).toBe(label)
  }, PATIENTLY)

test('at its time every agent of the account stops at a safe point, and its task goes on with another login', async () => {
  const { clock, inputs, agent, account, task, pause, waiting, client, idOf } = await setup()
  const build = await task('Build')
  const ask = await task('Ask')
  const other = await task('Other', 'YEC')
  const { script, release } = step()
  await build.start('Build it', script)
  await build.has('tool.started')
  await ask.start('ask Which one? | Red | Blue')
  const asked = await waiting()
  await other.start('Work', works)
  await pause('Saya', MINUTE)
  expect((await account('Saya')).pause).toMatchObject({ stop: true })

  // Nothing happens before its time.
  await aWhile()
  expect([await build.status(), await ask.status()]).toEqual(['running', 'waiting'])
  agent.script = null
  clock.ahead += MINUTE + 1
  // The one that waits for an answer stops at once and goes on with the question: the same one, with the same id.
  await movesTo(ask, 'YEC')
  await vi.waitFor(async () => expect((await waiting()).id).toBe(asked.id), PATIENTLY)
  expect(typesOf(ask.events)).toContain('turn.paused')
  expect(ask.turns()[1]).toMatchObject({
    ...{ text: CONTINUE, accountId: idOf('YEC'), model: 'echo', effort: 'high' },
    ...{ byVecdo: true, resumed: true, movedFrom: idOf('Saya') },
  })
  // The other one ends its command first.
  expect(await build.status()).toBe('running')
  release()
  await movesTo(build, 'YEC')
  const went = build.events.find(({ event }) => event.type === 'turn.paused')
  expect(went?.event).toEqual({ type: 'turn.paused', by: 'account', kept: 0 })
  await vi.waitFor(
    () => expect(inputs.at(-1)?.text).toContain('because the user paused the account that worked on it'),
    PATIENTLY,
  )

  // The answer reaches the agent that goes on.
  await client().request('decision.answer', { id: asked.id, answer: 'Blue' })
  await ended(ask.events, 2)
  expect(inputs.some(({ text }) => /The user answered: Blue/.test(text))).toBe(true)
  // The tasks of other logins are left alone.
  expect(await other.status()).toBe('running')
  expect(typesOf(other.events)).not.toContain('turn.paused')
})

test('it happens once: what the user starts on the account by hand afterwards works on', async () => {
  const { clock, account, task, pause } = await setup()
  const build = await task('Build')
  await build.start('Build it', works)
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  await movesTo(build, 'YEC')
  expect((await account('Saya')).pause).toMatchObject({ stop: false })
  const mine = await task('Mine')
  await mine.start('Use Saya all the same', works)
  await aWhile()
  expect(await mine.status()).toBe('running')
  expect(await mine.by()).toBe('Saya')
})

test('a pause that is taken back, moved or put off before its time stops nothing', async () => {
  const { clock, task, pause } = await setup()
  const build = await task('Build')
  await build.start('Build it', works)
  await pause('Saya', MINUTE)
  await pause('Saya', null)
  clock.ahead += 2 * MINUTE
  await aWhile()
  expect(await build.status()).toBe('running')
  await pause('Saya', MINUTE)
  await pause('Saya', HOUR)
  clock.ahead += 2 * MINUTE
  await aWhile()
  expect(await build.status()).toBe('running')
  clock.ahead += HOUR
  await movesTo(build, 'YEC')
})

test('a pause from now on lets its agents finish, unless the user stops them too', async () => {
  const { task, pause } = await setup()
  const build = await task('Build')
  await build.start('Build it', works)
  await pause('Saya', 0)
  await aWhile()
  expect(await build.status()).toBe('running')
  await pause('Saya', 0, { stop: true })
  await movesTo(build, 'YEC')
})

test('with the automatic switch off the task stays paused, says why, and goes on with Continue', async () => {
  const { clock, task, pause, waiting, client } = await setup({ settings: { autoSwitch: false } })
  const ask = await task('Ask')
  await ask.start('ask Which one? | Red | Blue')
  const asked = await waiting()
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  await ask.has('notice')
  expect(ask.notices()).toEqual([
    {
      ...{ type: 'notice', needsYou: true, stays: true },
      text: 'Saya is paused, and Vecdo goes on with another account only when you turn that on in Settings. Continue goes on with Saya all the same, or choose another account.',
    },
  ])
  expect(await ask.status()).toBe('paused')
  // Said once, also when it looks again.
  await aWhile()
  expect(ask.notices()).toHaveLength(1)
  // Continue is the user's own choice, so it goes on with the paused account, and the question waits again.
  const resumed = await client().request('pause.resume', { id: randomUUID(), chatIds: [ask.id] })
  expect(resumed).toMatchObject({ resumed: [ask.id], failed: [] })
  await vi.waitFor(async () => expect((await waiting()).id).toBe(asked.id), PATIENTLY)
  expect(await ask.by()).toBe('Saya')
  await aWhile()
  expect(await ask.status()).toBe('waiting')
})

test('a note about something else at the end of the paused turn does not keep the task here', async () => {
  const { clock, agent, task, pause, project } = await setup()
  const git = (...args: string[]) => execFileSync('git', ['-C', project.path, ...args], { encoding: 'utf8' }).trim()
  git('branch', 'other')
  const build = await task('Build')
  // A branch that is not the task's own, which Vecdo does not put back because something else is where its log belongs,
  // and says so after the turn.
  const log = join(project.path, '.git', 'logs', 'refs', 'heads', 'other')
  await build.start('Build it', async function* (input, stopped) {
    git('update-ref', 'refs/heads/other', git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Moved'))
    rmSync(log, { force: true })
    mkdirSync(log, { recursive: true })
    yield* works(input, stopped)
  })
  agent.script = works
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  await build.has('notice')
  expect(build.notices()).toMatchObject([{ needsYou: true, text: expect.stringContaining('the branch other') }])
  await movesTo(build, 'YEC')
})

test('with nothing left elsewhere the task stays paused, and never goes to another agent or an API key', async () => {
  const { clock, plan, task, pause, client } = await setup()
  plan.used.set('YEC', 100)
  await addAccount(client(), 'codex', 'Codex')
  await client().request('account.add', {
    ...{ id: randomUUID(), family: 'claude', label: 'Key', key: { secret: 'sk-test-1', budget: 5 } },
  })
  const build = await task('Build')
  await build.start('Build it', works)
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  await build.has('notice')
  expect(build.notices()[0]?.text).toBe(
    'Saya is paused, and no other account of Claude can go on with this model now. Continue goes on with Saya all the same, or choose another account.',
  )
  expect(await build.status()).toBe('paused')
  expect(build.turns()).toHaveLength(1)
})

test('a task goes on with its API key when its pause is taken back, as long as its budget has room', async () => {
  const { task, pause, client, agent, addKey } = await setup({ settings: { autoSwitch: false } })
  const id = await addKey('Key', 5)
  /** Its agent ends a step while the key is paused, and the user takes that back before the step has ended. */
  const pausedMeanwhile = async (name: string, between = async () => {}) => {
    const build = await task(name, 'Key')
    const { script, release } = step()
    await build.start('Build it', async function* (input, stopped) {
      yield { type: 'cost', usd: 1 }
      yield* script(input, stopped)
    })
    await build.has('tool.started')
    // When it goes on, its agent only answers.
    agent.script = null
    await pause('Key', 0, { stop: true })
    await vi.waitFor(
      async () => expect((await client().request('pause.get', {})).pausing).toEqual([build.id]),
      PATIENTLY,
    )
    await pause('Key', null)
    await between()
    release()
    return build
  }
  const build = await pausedMeanwhile('Build')
  await movesTo(build, 'Key')
  expect(build.turns()[1]).toMatchObject({ text: CONTINUE })
  expect(build.notices()).toEqual([])
  await ended(build.events, 2)

  const other = await pausedMeanwhile('Other', async () => {
    await client().request('account.change', { id, budget: 1.5 })
  })
  await other.has('notice')
  expect(other.notices().map(({ text }) => text)).toEqual([
    'Key is not paused any more, but the task does not go on with it by itself, because the budget of "Key" for this month is used up. Set a higher one in Settings › Accounts or choose another account, then press Continue.',
  ])
  expect(await other.status()).toBe('paused')
  expect(other.turns()).toHaveLength(1)
})

test('many tasks that stop at once are divided among the logins that have something left', async () => {
  const { clock, plan, task, pause } = await setup({ more: ['Third', 'Empty'] })
  plan.used.set('YEC', 40).set('Third', 50).set('Empty', 100)
  const tasks = []
  for (const name of ['One', 'Two', 'Three', 'Four']) {
    const one = await task(name)
    await one.start(name, works)
    tasks.push(one)
  }
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  for (const one of tasks) await vi.waitFor(() => expect(one.turns()).toHaveLength(2), PATIENTLY)
  const by = await Promise.all(tasks.map((one) => one.by()))
  expect(by.toSorted()).toEqual(['Third', 'Third', 'YEC', 'YEC'])
})

test('a task that the user pauses themselves stays paused, before and while the account stops it', async () => {
  const { clock, task, pause, client } = await setup()
  const tasks = { before: await task('Before'), during: await task('During') }
  const steps = { before: step(), during: step() }
  await tasks.before.start('Build', steps.before.script)
  await tasks.before.has('tool.started')
  await tasks.during.start('Build', steps.during.script)
  await tasks.during.has('tool.started')
  const byUser = (id: string) => client().request('pause.start', { id: randomUUID(), chatIds: [id] })
  await byUser(tasks.before.id)
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  await vi.waitFor(async () => {
    const { pausing } = await client().request('pause.get', {})
    expect(pausing.toSorted()).toEqual([tasks.before.id, tasks.during.id].toSorted())
  }, PATIENTLY)
  await byUser(tasks.during.id)
  steps.before.release()
  steps.during.release()
  for (const one of [tasks.before, tasks.during]) {
    await ended(one.events)
    expect(one.events.at(-1)?.event).toMatchObject({ type: 'turn.paused', by: 'user' })
  }
  await aWhile()
  for (const one of [tasks.before, tasks.during]) {
    expect(await one.status()).toBe('paused')
    expect(one.turns()).toHaveLength(1)
    expect(one.notices()).toEqual([])
  }
})

test('a task that the user pauses before it has gone on with another login stays paused, also after a restart', async () => {
  const { clock, plan, task, pause, close, reopen, client, chatOf, nameOf } = await setup({ more: ['Third'] })
  const build = await task('Build')
  const left = await task('Left')
  const other = await task('Other', 'YEC')
  for (const one of [build, left, other]) await one.start('Build it', works)
  // The account stops them, and Vecdo looks what the other logins have left: until the test lets that end.
  const before = plan.checks
  let release = () => {}
  plan.checking = new Promise((resolve) => (release = resolve))
  await pause('Saya', 0, { stop: true })
  for (const one of [build, left]) await one.has('turn.paused')
  await vi.waitFor(() => expect(plan.checks).toBeGreaterThan(before), PATIENTLY)
  const byUser = { id: randomUUID(), chatIds: [build.id, left.id], except: [left.id] }
  await client().request('pause.start', byUser)
  await client().request('pause.start', byUser)
  await client().request('pause.start', { ...byUser, id: randomUUID() })
  release()
  // The one that the user left out goes on, theirs does not, and its chat says so once.
  await vi.waitFor(() => expect(left.turns()).toHaveLength(2), PATIENTLY)
  await aWhile()
  expect(build.turns()).toHaveLength(1)
  expect(build.notices()).toEqual([
    { type: 'notice', text: expect.stringMatching(/^You paused this task/), stays: true },
  ])

  // The engine starts again and goes on with what the pause of the other account cut off, but not with theirs.
  await pause('YEC', MINUTE)
  await close()
  clock.ahead += 2 * MINUTE
  await reopen()
  await vi.waitFor(async () => {
    const turn = (await chatOf(other.id))?.lastTurn
    expect({ text: turn?.text, by: nameOf(turn?.accountId) }).toEqual({ text: CONTINUE, by: 'Third' })
  }, PATIENTLY)
  await aWhile()
  expect(await chatOf(build.id)).toMatchObject({ status: 'paused', lastTurn: { text: 'Build it' } })
})

test('after "Pause all" nothing goes on at the time of the account, and "Resume all" goes on with another login', async () => {
  const { clock, task, pause, client } = await setup()
  const build = await task('Build')
  await build.start('Build it', works)
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  await ended(build.events)
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  await aWhile()
  expect(await build.status()).toBe('paused')
  const resumed = await client().request('pause.resume', { id: randomUUID(), chatIds: null })
  expect(resumed).toMatchObject({ resumed: [build.id], failed: [] })
  await movesTo(build, 'YEC')
})

test('an engine that did not run at that time does it when it starts, for what began before', async () => {
  const { clock, task, pause, close, reopen, client, chatOf, nameOf } = await setup({ more: ['Third'] })
  // One that worked when the engine ended, and one whose agent still ended a step for the pause.
  const worked = await task('Worked')
  await worked.start('Build it', works)
  const stepping = await task('Stepping', 'YEC')
  await stepping.start('Build it', step().script)
  await stepping.has('tool.started')
  await pause('Saya', MINUTE)
  await pause('YEC', 0, { stop: true })
  await vi.waitFor(async () => expect((await client().request('pause.get', {})).pausing).toHaveLength(1), PATIENTLY)
  await close()
  clock.ahead += 2 * MINUTE
  await reopen()
  const on = async (id: string) => {
    const turn = (await chatOf(id))?.lastTurn
    return { status: turn?.status, by: nameOf(turn?.accountId), text: turn?.text }
  }
  await vi.waitFor(async () => {
    expect(await on(worked.id)).toMatchObject({ text: CONTINUE })
    expect(await on(stepping.id)).toMatchObject({ text: CONTINUE })
  }, PATIENTLY)
  expect((await on(worked.id)).by).toBe('Third')
  expect((await on(stepping.id)).by).toBe('Third')
})

test('a task that waits for a limit of the account goes on with another login then, when one has something left', async () => {
  const { clock, plan, task, pause } = await setup()
  plan.used.set('Saya', 100).set('YEC', 100)
  const build = await task('Build')
  await build.start('Build it', async function* () {
    yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
  })
  await build.has('turn.waits')
  plan.used.set('YEC', 10)
  await pause('Saya', MINUTE)
  clock.ahead += 2 * MINUTE
  await movesTo(build, 'YEC')
})

test('a pause that was chosen as a time before the reset follows the reset, but not into another week', async () => {
  const { plan, account, pause, client, idOf } = await setup()
  const resets = plan.resetsAt
  const chosen = { from: resets - BEFORE_RESET_MS, until: null, beforeReset: BEFORE_RESET_MS }
  await client().request('account.pause', { id: idOf('Saya'), pause: chosen })
  const checked = async (resetsAt: number) => {
    plan.resetsAt = resetsAt
    return (await client().request('account.check', { id: idOf('Saya') })).pause?.from
  }
  expect(await checked(resets + 20 * MINUTE)).toBe(resets + 20 * MINUTE - BEFORE_RESET_MS)
  expect(await checked(resets - 2 * HOUR)).toBe(resets - 2 * HOUR - BEFORE_RESET_MS)
  // The week began anew early: its end is a week later, and all of it would be used.
  expect(await checked(resets + 5 * DAY)).toBe(resets - 2 * HOUR - BEFORE_RESET_MS)
  // A time of the user's own stays, whatever the CLI says.
  const own = (await pause('Saya', DAY)).pause?.from
  expect(await checked(resets + HOUR)).toBe(own)
  expect((await account('Saya')).pause?.from).toBe(own)
})

test('the time before the reset is said only while the reset is known and still far enough', () => {
  const now = Date.UTC(2026, 11, 19, 1)
  const week = (resetsAt: number | null) =>
    ({
      info: { limits: [{ period: 'week', model: null, usedPercent: 3, resetsAt, minutes: 10_080 }] },
    }) as unknown as Account
  const pause = pauseBeforeReset(week(now + HOUR), now)
  expect(pause).toEqual({
    ...{ from: now + HOUR - BEFORE_RESET_MS, until: null },
    ...{ beforeReset: BEFORE_RESET_MS, stop: true },
  })
  expect(pauseBeforeReset(week(null), now)).toBeNull()
  expect(pauseBeforeReset(week(now + 10 * MINUTE), now)).toBeNull()
  if (!pause) throw new Error('There is one')
  // The reset comes closer than the time before it: it is due now. Once it has begun, nothing moves it.
  expect(followReset(pause, now + 5 * MINUTE, now).from).toBe(now)
  expect(followReset(pause, now + 3 * HOUR, pause.from).from).toBe(pause.from)
  expect(followReset(pause, null, now)).toBe(pause)
})

// Who starts on a paused account. "Saya" is paused and "YEC" has something left. It follows from who starts the turn,
// which the engine knows, never from what a request says. `null`: nobody goes on, and the chat or the agent hears why.
type World = Awaited<ReturnType<typeof setup>>
const CASES: [string, Partial<Settings>, (world: World) => Promise<string | null | undefined>, string | null][] = [
  [
    'a message of the user',
    {},
    async ({ task }) => {
      const mine = await task('Mine')
      await mine.start('Hello')
      await ended(mine.events)
      return mine.by()
    },
    'Saya',
  ],
  [
    'a switch of the user while another account works',
    {},
    async ({ task, client, idOf }) => {
      const mine = await task('Mine', 'YEC')
      const turn = await mine.start('Build it', works)
      await mine.has('text.delta')
      await client().request('turn.switch', { id: turn.id, accountId: idOf('Saya'), model: 'echo', effort: null })
      await mine.has('account.switched')
      return mine.by()
    },
    'Saya',
  ],
  [
    'Continue in the chat of a task that the user paused',
    {},
    async (world) => {
      const mine = await pausedTask(world)
      await world.client().request('pause.resume', { id: randomUUID(), chatIds: [mine.id] })
      return mine.by()
    },
    'Saya',
  ],
  [
    'Resume all',
    {},
    async (world) => {
      const mine = await pausedTask(world)
      await world.client().request('pause.resume', { id: randomUUID(), chatIds: null })
      return mine.by()
    },
    'YEC',
  ],
  [
    'Resume all with the automatic switch off',
    { autoSwitch: false },
    async (world) => {
      const mine = await pausedTask(world)
      const { failed } = await world.client().request('pause.resume', { id: randomUUID(), chatIds: null })
      expect(failed).toMatchObject([
        {
          chatId: mine.id,
          why: 'Saya is paused, and going on with another account is off. Continue in its chat goes on with it all the same.',
        },
      ])
      return (await mine.status()) === 'paused' ? null : mine.by()
    },
    null,
  ],
  [
    'the automatic switch at a limit',
    { goOnAtReset: false },
    async ({ task, plan }) => {
      plan.used.set('YEC', 100)
      const mine = await task('Mine', 'YEC')
      await mine.start('Build it', async function* () {
        yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
      })
      await ended(mine.events)
      return typesOf(mine.events).includes('account.switched') ? mine.by() : null
    },
    null,
  ],
  [
    'going on after a reset',
    {},
    async ({ task, plan, pause, agent, clock, client, idOf }) => {
      await pause('Saya', null)
      plan.used.set('Saya', 100).set('YEC', 100)
      plan.resetsAt = Date.now() + 2 * HOUR
      await client().request('account.check', { id: idOf('Saya') })
      const mine = await task('Mine')
      await mine.start('Build it', async function* () {
        yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
      })
      await mine.has('turn.waits')
      agent.script = null
      plan.used.set('Saya', 0).set('YEC', 0)
      // Its own timer is as long as the reset is away, so the engine is told of the time by a restart.
      await pause('Saya', 0)
      clock.ahead += 3 * HOUR
      plan.resetsAt = Date.now() + 5 * DAY
      return 'restart'
    },
    'YEC',
  ],
  [
    'going on after a restart',
    {},
    async ({ task, pause }) => {
      await pause('Saya', null)
      const mine = await task('Mine')
      await mine.start('Build it', works)
      await pause('Saya', 0)
      return 'restart'
    },
    'YEC',
  ],
  [
    'going on after a restart with what the user began by hand on the paused account',
    {},
    async ({ task }) => {
      const mine = await task('Mine')
      await mine.start('Build it', works)
      return 'restart'
    },
    'Saya',
  ],
  [
    'a wake-up of a chat by the news of its tasks',
    {},
    async ({ task, client, waiting, pause, agent }) => {
      await pause('Saya', null)
      const lead = await task('Lead')
      await lead.start(tool('new_task', { task: 'Say hello', name: 'Child', account: 'YEC' }))
      const asked = await waiting()
      await pause('Saya', 0)
      agent.script = null
      await client().request('decision.answer', { id: asked.id, answer: PERMISSION.once })
      await ended(lead.events)
      await vi.waitFor(async () => {
        const child = (await client().request('chat.list', {})).find(({ title }) => title === 'Child')
        expect(child?.status).toBe('finished')
      }, PATIENTLY)
      await aWhile()
      const woken = lead.turns().length > 1 ? await lead.by() : null
      // It is told when the pause ends.
      await pause('Saya', null)
      await ended(lead.events, 2)
      return woken
    },
    null,
  ],
  [
    'a follow-up',
    {},
    async ({ task, pause, clock }) => {
      await pause('Saya', null)
      const mine = await task('Mine')
      const at = Date.now() + HOUR
      const when = new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16)
      await mine.start(tool('follow_up', { when, title: 'Look', task: 'Look again' }))
      await ended(mine.events)
      await pause('Saya', 0)
      clock.ahead += 2 * HOUR
      await ended(mine.events, 2)
      return mine.by()
    },
    'YEC',
  ],
  [
    'an agent that names it for a new task',
    {},
    async ({ task }) => {
      const mine = await task('Mine', 'YEC')
      await mine.start(tool('new_task', { task: 'Build', name: 'Child', account: 'Saya' }))
      await ended(mine.events)
      expect(textOf(mine.events)).toContain('"Saya" is paused by the user, so only they can start something on it')
      return null
    },
    null,
  ],
  ['a task that a chat on it splits off', {}, async (world) => splitOff(world), 'YEC'],
  [
    'a task that a chat on it splits off with the automatic switch off',
    { autoSwitch: false },
    async (world) => splitOff(world),
    null,
  ],
  [
    'an agent that writes to a resting task on it',
    { autoSwitch: false },
    async ({ task, client }) => {
      const mine = await task('Mine')
      await mine.start('Hello')
      await ended(mine.events)
      const boss = await task('Boss')
      await boss.start(tool('message_task', { task: 'Mine', message: 'Go on' }))
      await ended(boss.events)
      expect(textOf(boss.events)).toContain('"Saya" is paused by the user')
      // Said before the user is asked for anything.
      expect(await client().request('decision.list', {})).toEqual([])
      return mine.turns().length > 1 ? mine.by() : null
    },
    null,
  ],
  [
    'the reviewer that the user chose',
    { review: true },
    async ({ task, client, idOf, inputs, nameOf }) => {
      await client().request('settings.set', { reviewer: { accountId: idOf('Saya'), model: 'echo' } })
      const mine = await task('Mine', 'YEC')
      const changes: Script = async function* (input) {
        const { writeFileSync } = await import('node:fs')
        writeFileSync(join(input.cwd, 'new.txt'), 'New\n')
        yield { type: 'text.delta', text: 'Changed.' }
        yield { type: 'turn.finished' }
      }
      await mine.start('Change it', changes)
      const review = () => inputs.find(({ instructions }) => instructions === REVIEW_INSTRUCTIONS)
      await vi.waitFor(() => expect(review()).toBeDefined(), PATIENTLY)
      return nameOf(review()?.account.id)
    },
    'YEC',
  ],
]

/** A task that the user paused while "Saya" worked on it, before Saya was paused. */
async function pausedTask({ task, client, pause, agent }: World) {
  await pause('Saya', null)
  const mine = await task('Mine')
  await mine.start('Build it', works)
  await mine.has('text.delta')
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  await ended(mine.events)
  await pause('Saya', 0)
  agent.script = null
  return mine
}

/** Who works on a task that a chat on "Saya" splits off without naming an account. */
async function splitOff({ task, client, nameOf }: World) {
  const mine = await task('Mine')
  await mine.start(tool('new_task', { task: 'Say hello', name: 'Child' }))
  const asked = () => client().request('decision.list', { status: 'waiting' })
  await vi.waitFor(async () => expect((await asked()).length + mine.events.filter(isEnded).length).toBe(1), PATIENTLY)
  for (const { id } of await asked()) await client().request('decision.answer', { id, answer: PERMISSION.once })
  await ended(mine.events)
  const child = (await client().request('chat.list', {})).find(({ title }) => title === 'Child')
  if (!child) expect(textOf(mine.events)).toContain('Saya, the account of this task, is paused by the user')
  // The effort of the chat goes with it.
  else expect(child.lastTurn).toMatchObject({ model: 'echo', effort: 'high' })
  return child ? nameOf(child.lastTurn?.accountId) : null
}

const isEnded = ({ event }: ChatEvent) => event.type === 'turn.finished' || event.type === 'turn.failed'

test.each(CASES)(
  'on a paused account: %s',
  async (_, settings, starts, expected) => {
    const world = await setup({ settings })
    await world.pause('Saya', 0)
    let by = await starts(world)
    if (by === 'restart') {
      await world.close()
      await world.reopen()
      await vi.waitFor(async () => {
        const [chat] = await world.client().request('chat.list', {})
        expect(chat?.lastTurn?.text).toBe(CONTINUE)
        by = world.nameOf(chat?.lastTurn?.accountId)
      }, PATIENTLY)
    }
    expect(by).toBe(expected)
  },
  40_000,
)
