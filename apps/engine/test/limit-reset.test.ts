import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import {
  type AccountInfo,
  type AgentEvent,
  type BotSettings,
  type ChatEvent,
  CONTINUE,
  type FailureReason,
  type LimitWindow,
  type Settings,
  waitsWords,
} from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { ENOUGH_INSTRUCTIONS } from '../src/enough-words.ts'
import type { Awake } from '../src/going-on.ts'
import { UNDONE } from '../src/instructions.ts'
import type { LineTimes } from '../src/start-line.ts'
import { Store } from '../src/store.ts'
import { Workspaces } from '../src/workspaces.ts'
import {
  addAccount,
  collect,
  connect,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  timeLeft,
} from './helpers.ts'

// What becomes of a chat that a usage limit stopped: it goes on by itself soon after the reset, once, whatever happened
// to the clock, the engine and the login meanwhile. The provider is pretended: it refuses a login for as long as one of
// its windows is full by the clock of the test, as the real ones do, and its CLI says what is left.

const left = timeLeft()
const PATIENTLY = {
  interval: 20,
  get timeout() {
    return left()
  },
}
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SESSION = 5 * 60
const WEEK = 7 * 24 * 60
/**
 * Noon in the middle of this month, where a test begins that goes hours ahead and then looks what was spent with a key:
 * that counts for one month, so on the last evening of one those hours would lead into the next, with nothing spent.
 */
const midMonth = () => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), 15, 12).getTime()
}
/** Longer than everything waits here, so that what was not to happen would have happened. */
const settled = (ms = 700) => new Promise((resolve) => setTimeout(resolve, ms))

/** A window of a login: how much of it is used until it resets, and nothing after that. */
type Window = LimitWindow & { resetsAt: number }
const session = (usedPercent: number, resetsAt: number, model: string | null = null): Window => ({
  ...{ period: 'session', model, usedPercent, resetsAt, minutes: SESSION },
})
const week = (usedPercent: number, resetsAt: number, model: string | null = null): Window => ({
  ...{ period: 'week', model, usedPercent, resetsAt, minutes: WEEK },
})

interface Login {
  windows: Window[]
  /** Its session resets so long after the provider has first refused it, however slow this computer is until then. */
  resetsIn?: number
  /** What its CLI says of the windows instead of what they are, like another time or another percentage. */
  says?: (windows: LimitWindow[]) => LimitWindow[]
  /** Its CLI cannot read what is left, like without the internet. */
  silent?: boolean
  signedOut?: boolean
  /** Its CLI does not answer, like while it is updated. */
  broken?: boolean
  /** It answers only once this has come. */
  checking?: Promise<void>
}

const MODELS = ['opus', 'sonnet'].map((id) => ({
  ...{ id, name: id, isDefault: id === 'opus', efforts: [], defaultEffort: null },
}))

/**
 * What a key has spent in the month of the clock, once that went on and nothing more was spent. In the last hours of a
 * month the clock goes on into the next one, in which nothing is spent yet.
 */
function inThisMonth(spent: number, { ahead }: { ahead: number }): number {
  const monthOf = (at: number) => new Date(at).getMonth()
  return monthOf(Date.now()) === monthOf(Date.now() - ahead) ? spent : 0
}

async function world({
  folder = temporaryFolder(),
  logins = {} as Record<string, Login>,
  settings = {} as Partial<Settings>,
  bot = null as Partial<BotSettings> | null,
  /**
   * When a login is tried again whose CLI does not say until when it is at its limit. This is real time: a test that has
   * to do something before that gives more than it takes itself, because this computer may be slow.
   */
  retryMs = 100,
  tickMs = 20,
  line = { gapMs: 0, lookMs: 20 } as LineTimes,
  /** The next that waits for its turn begins only once the agent before it has ended, however slow this computer is. */
  oneByOne = false,
  /** How far the clock of the test is ahead of the real one when it begins. */
  ahead = 0,
} = {}) {
  const real = Date.now.bind(Date)
  const clock = { ahead }
  vi.spyOn(Date, 'now').mockImplementation(() => real() + clock.ahead)
  onTestFinished(() => void vi.restoreAllMocks())
  const known = new Map(Object.entries(logins))
  const plan = {
    /** How the provider refuses, other than with a limit. */
    refusal: { reason: 'limit' as FailureReason, message: 'You have hit your limit' },
    /** What an agent does that is not refused. */
    works: null as ((input: TurnInput, stopped: Promise<void>) => AsyncGenerator<AgentEvent>) | null,
    /** What every agent was told, by its login, in order. `bot`: that of Vecdo Bot itself. */
    told: [] as { account: string; text: string; refused: boolean; at: number; bot: boolean }[],
  }
  const windowsOf = (label: string): LimitWindow[] =>
    (known.get(label)?.windows ?? []).map((window) =>
      window.resetsAt <= Date.now() ? { ...window, usedPercent: 0, resetsAt: null } : window,
    )
  const isFull = (label: string, model: string) =>
    windowsOf(label).some((one) => one.usedPercent >= 99.5 && (one.model === null || model.includes(one.model)))
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    keyPattern: /^sk-test-/,
    async check(account): Promise<AccountInfo> {
      const login = known.get(account.label)
      await login?.checking
      if (login?.broken) throw new Error('The CLI did not answer')
      const is = { email: null, plan: 'Max', models: MODELS }
      if (login?.signedOut) return { ...is, signedIn: false, limits: [], limitsAt: null }
      if (login?.silent) return { ...is, signedIn: true, limits: [], limitsAt: null }
      const windows = windowsOf(account.label)
      return { ...is, signedIn: true, limits: login?.says?.(windows) ?? windows, limitsAt: Date.now() }
    },
    run(input) {
      const { label } = input.account
      const refused = isFull(label, input.model)
      plan.told.push({ account: label, text: input.text, refused, at: Date.now(), bot: input.onlyHub === true })
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        if (known.get(label)?.signedOut) {
          yield { type: 'turn.failed', reason: 'auth', message: 'Please run /login' }
          return
        }
        if (refused) {
          const { resetsIn, ...login } = known.get(label) ?? { windows: [] }
          if (resetsIn) known.set(label, { ...login, windows: [session(100, Date.now() + resetsIn)] })
          yield { type: 'turn.failed', ...plan.refusal }
          return
        }
        if (plan.works) {
          yield* plan.works(input, stopped)
          return
        }
        yield { type: 'text.delta', text: 'Done.' }
        yield { type: 'turn.finished' }
      }
      return { events: events(), stop }
    },
  }
  const held = new Set<string>()
  // One keychain for all the engines of a test, as on a computer: an API key is still there after a restart.
  const secrets = memorySecrets()
  const awake: Awake = {
    ...{ hold: (key) => held.add(key), release: (key) => held.delete(key) },
    ...{ refresh: () => {}, close: () => held.clear() },
  }
  // For each agent that works, and for each chat that waits, the computer stays awake.
  const isAtWork = () => [...held].some((key) => !key.startsWith('wait:'))
  const open = () =>
    startEngine(
      join(folder, 'data'),
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{ guard: (command) => command, secrets, awake, online: async () => true },
        ...{ goOnRetryMs: retryMs, goOnTickMs: tickMs, startLine: line, accountPauseMs: 20, retryWait: () => 1 },
        checkQueue: { crowded: () => oneByOne && isAtWork() },
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  await client.request('settings.set', { review: false, ...settings })
  const ids = new Map<string, string>()
  const login = async (label: string) => {
    const id = await addAccount(client, 'claude', label, temporaryFolder())
    await client.request('account.check', { id })
    ids.set(label, id)
    return id
  }
  for (const label of known.keys()) await login(label)
  const idOf = (label: string) => ids.get(label) ?? ''
  /** An API key with this budget for a month, in US dollars, which Vecdo Bot may use only where the user ticks it. */
  const key = async (label: string, budget: number, ticked = false) => {
    const id = randomUUID()
    const secret = `sk-test-${id}`
    await client.request('account.add', { id, family: 'claude', label, key: { secret, budget } })
    await client.request('account.check', { id })
    ids.set(label, id)
    if (ticked) await client.request('settings.set', { vecdoBot: { keys: [id] } })
    return id
  }
  const nameOf = (id: string) => [...ids].find(([, known]) => known === id)?.[0]
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  if (bot) {
    await client.request('settings.set', { vecdoBot: { logins: [...ids.values()], ...bot } })
    const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
    await client.request('bot.switch', { on: true, ...places })
  }

  /**
   * A task of the user with a chat, whose events are read from the engine that runs now. `of`: the chat that split it off,
   * or the bot, which started it.
   */
  const task = async (name = 'Login', of: { id: string } | 'bot' | null = null) => {
    const leadChatId = of === 'bot' ? (await client.request('bot.get', {})).chatId : (of?.id ?? null)
    const made = { id: randomUUID(), projectId: project.id, name, leadChatId }
    const workspace = await client.request('workspace.create', made)
    const { id } = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    let events = await collect(client, id)
    const types = () => events.map(({ event }) => event.type)
    return {
      ...{ id, workspaceId: workspace.id, types },
      events: () => events,
      /** After the engine was started again. */
      follow: async () => {
        events = await collect(client, id)
      },
      say: (text = 'Build the login', account = 'Saya', model = 'opus') =>
        client.request('turn.start', { id: randomUUID(), chatId: id, accountId: idOf(account), model, text }),
      started: () => events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : [])),
      waits: () => events.flatMap(({ event }) => (event.type === 'turn.waits' ? [event] : [])),
      /** From which account to which one it went by itself in a turn. */
      switched: () =>
        events.flatMap(({ event }) =>
          event.type === 'account.switched' ? [[nameOf(event.from), nameOf(event.to)]] : [],
        ),
      notes: () => events.flatMap(({ event }) => (event.type === 'notice' ? [event] : [])),
      /** Until its agent has done its work. */
      done: () => vi.waitFor(() => expect(types().at(-1)).toBe('turn.finished'), PATIENTLY),
      /** Until it stands at its limit and says that it waits, or that it does not. */
      stands: () =>
        vi.waitFor(() => {
          const last = events.at(-1)?.event
          expect(last?.type === 'turn.waits' || (last?.type === 'notice' && last.needsYou === true)).toBe(true)
        }, PATIENTLY),
    }
  }
  /** `between`: what happens while no engine runs. */
  const restart = async (between = () => {}) => {
    await engine.close()
    between()
    engine = await open()
    client = await connect(engine)
  }
  return {
    ...{ clock, plan, known, held, login, key, idOf, project, task, restart, file: join(folder, 'data', 'data.db') },
    client: (): EngineClient => client,
    /** With which accounts the agents of tasks began, in order. */
    ran: () => plan.told.flatMap(({ account, bot: ofBot }) => (ofBot ? [] : [account])),
    /** What was spent with an API key in this month, in US dollars. */
    spentOf: async (label: string) =>
      (await client.request('account.list', {})).find(({ id }) => id === ids.get(label))?.spent,
    /** Pauses everything, once what works has ended its step, and goes on with all of it. */
    resumesAll: async (chats: { types: () => string[] }[]) => {
      await client.request('pause.start', { id: randomUUID(), chatIds: null })
      for (const { types } of chats) await vi.waitFor(() => expect(types().at(-1)).toBe('turn.paused'), PATIENTLY)
      return client.request('pause.resume', { id: randomUUID(), chatIds: null })
    },
    /** The login that has this window from now on, as its provider and its CLI say it. */
    becomes: (label: string, change: Partial<Login>) =>
      void known.set(label, { ...known.get(label), ...change } as Login),
  }
}

const textsOf = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'turn.started' ? [event.text] : []))

test('a chat that a limit stopped goes on by itself after the reset, once', async () => {
  // In real time, and by its timer alone.
  const { task, plan, held, idOf, known } = await world({
    logins: { Saya: { windows: [session(100, Date.now() + HOUR)], resetsIn: 1_500 } },
    tickMs: HOUR,
  })
  const chat = await task()
  await chat.say()
  // It may have gone on already by the time that a slow computer looks.
  await vi.waitFor(() => expect(chat.waits()).toHaveLength(1), PATIENTLY)
  const until = known.get('Saya')?.windows[0]?.resetsAt
  expect(chat.waits()).toEqual([{ type: 'turn.waits', accountId: idOf('Saya'), until }])
  await chat.done()
  expect(plan.told[1]?.at).toBeGreaterThan(until ?? Number.POSITIVE_INFINITY)
  await settled()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
  expect(plan.told.map(({ refused }) => refused)).toEqual([true, false])
  expect(held.size).toBe(0)
})

test('it goes on when the computer slept past the reset, and a clock that goes back starts nothing too early or twice', async () => {
  const now = Date.now()
  const { task, clock, plan } = await world({ logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } } })
  const chat = await task()
  await chat.say()
  await chat.stands()
  // An hour back, and on until half an hour before the reset.
  for (const by of [-HOUR, 3.5 * HOUR]) {
    clock.ahead += by
    await settled(300)
  }
  expect(chat.started()).toHaveLength(1)
  // The timers of the engine know nothing of this hour, as after a sleep on Linux.
  clock.ahead += HOUR
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
  for (const by of [-HOUR, HOUR]) {
    clock.ahead += by
    await settled(300)
  }
  expect(plan.told).toHaveLength(2)
})

test('a clock that was far ahead when the limit was met, and is put right, makes nothing wait for as long once more', async () => {
  const now = Date.now()
  const { task, clock, becomes, client, idOf } = await world({
    logins: { Saya: { windows: [session(100, now + 12 * HOUR)] } },
  })
  clock.ahead = 10 * HOUR
  const chat = await task()
  await chat.say()
  await chat.stands()
  // The provider says the time as it is.
  clock.ahead = 0
  becomes('Saya', { windows: [session(100, now + 2 * HOUR)] })
  await client().request('account.check', { id: idOf('Saya') })
  await vi.waitFor(() => expect(chat.waits().at(-1)?.until).toBe(now + 2 * HOUR), PATIENTLY)
  clock.ahead = 2 * HOUR + MINUTE
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('a limit that resets earlier than it said lets it go on then', async () => {
  const now = Date.now()
  const { task, becomes, client, idOf } = await world({ logins: { Saya: { windows: [week(100, now + 4 * DAY)] } } })
  const chat = await task()
  await chat.say()
  await chat.stands()
  // The provider gives everybody a new week, or the user took one that they had saved. Any check of the login tells it.
  becomes('Saya', { windows: [week(0, now + 7 * DAY)] })
  await client().request('account.check', { id: idOf('Saya') })
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('a limit whose CLI said less than all is used still waits for the reset, and starts nothing before it', async () => {
  const now = Date.now()
  const { task, plan, clock } = await world({ logins: { Saya: { windows: [session(99.6, now + 3 * HOUR)] } } })
  const chat = await task()
  await chat.say()
  await chat.stands()
  expect(chat.waits()[0]?.until).toBe(now + 3 * HOUR)
  clock.ahead += 3 * HOUR - MINUTE
  await settled(300)
  clock.ahead += 2 * MINUTE
  await chat.done()
  expect(plan.told.map(({ refused }) => refused)).toEqual([true, false])
})

test('a limit of requests that all tries met waits like a limit without a time, and goes on', async () => {
  const now = Date.now()
  const { task, plan, clock } = await world({
    logins: { Saya: { windows: [session(100, now + HOUR)], says: () => [session(40, now + HOUR)] } },
  })
  plan.refusal = { reason: 'rate', message: 'API Error: 429 Too many requests' }
  const chat = await task()
  await chat.say()
  await chat.stands()
  expect(chat.types()).toContain('retry')
  clock.ahead += HOUR
  await chat.done()
  expect(textsOf(chat.events()).at(-1)).toBe(CONTINUE)
})

test('an error in words that nobody knows is a limit when the login has nothing left', async () => {
  const now = Date.now()
  const { task, plan, clock } = await world({ logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } } })
  plan.refusal = { reason: 'other', message: 'The allowance of this period is spent' }
  const chat = await task()
  await chat.say()
  await chat.stands()
  clock.ahead += 3 * HOUR + MINUTE
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('an engine that was cut off before it had found out when the limit resets finds that out when it starts again', async () => {
  const now = Date.now()
  const { task, restart, file, clock } = await world({ logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } } })
  const chat = await task()
  await chat.say()
  await chat.stands()
  // The last that it had written was that the turn failed, like after a crash or without power.
  await restart(() => {
    const data = new Database(file)
    const waits = data.prepare(`delete from event where chat_id = ? and event like '{"type":"turn.waits"%'`)
    expect(waits.run(chat.id).changes).toBe(1)
    data.close()
  })
  await chat.follow()
  await chat.stands()
  expect(chat.waits().at(-1)?.until).toBe(now + 3 * HOUR)
  clock.ahead += 3 * HOUR + MINUTE
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('a task that a Vecdo before this one left standing with what is kept for the user goes on after the update', async () => {
  const now = Date.now()
  const { task, client, clock, restart, file } = await world({
    logins: { Saya: { windows: [session(100, now + HOUR), week(85, now + 2 * DAY)] } },
    bot: { keep: 20 },
  })
  const chat = await task()
  await client().request('bot.hand', { workspaceId: chat.workspaceId, to: true })
  await chat.say()
  await chat.stands()
  // Its limit of 5 hours had reset, and version 0.1.10 wrote this once and never looked again.
  await restart(() => {
    clock.ahead += 2 * HOUR
    const store = new Store(file)
    const turn = store.findChat(chat.id)?.lastTurn
    const text = 'Saya has 15% left, and 20% are kept for you in Settings › Vecdo Bot. So the task waits for you.'
    if (turn) store.append(turn, { type: 'notice', text, needsYou: true })
    store.close()
  })
  await chat.follow()
  await vi.waitFor(
    () => expect(chat.waits().at(-1)).toMatchObject({ until: now + 2 * DAY, waitsFor: 'kept' }),
    PATIENTLY,
  )
  expect(chat.started()).toHaveLength(1)
  clock.ahead += 2 * DAY
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('the app was closed when the limit reset: the chat goes on when the engine starts again, once', async () => {
  const now = Date.now()
  const { task, clock, restart } = await world({ logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } } })
  const chat = await task()
  await chat.say()
  await chat.stands()
  await restart(() => (clock.ahead += 14 * HOUR))
  await chat.follow()
  await chat.done()
  await settled()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('what waits for a limit while everything is held goes on when that is over, however it ends', async () => {
  const now = Date.now()
  const { task, client, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } },
    bot: {},
  })
  const chat = await task()
  await client().request('bot.hand', { workspaceId: chat.workspaceId, to: true })
  await chat.say()
  await chat.stands()
  await client().request('bot.stop', { id: randomUUID() })
  clock.ahead += 3 * HOUR + MINUTE
  await settled()
  expect(chat.started()).toHaveLength(1)
  // Turned off, the bot leads it no more, and with that its stop is over too.
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('a task of the bot whose week has only what is kept for the user waits for the week, not for them', async () => {
  const now = Date.now()
  const { task, client, clock, idOf } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR), week(85, now + 2 * DAY)] } },
    bot: { keep: 20 },
  })
  const chat = await task()
  await client().request('bot.hand', { workspaceId: chat.workspaceId, to: true })
  await chat.say()
  await chat.stands()
  clock.ahead += 3 * HOUR + MINUTE
  await vi.waitFor(
    () => expect(chat.waits().at(-1)).toMatchObject({ until: now + 2 * DAY, waitsFor: 'kept' }),
    PATIENTLY,
  )
  expect(chat.waits().at(-1)?.accountId).toBe(idOf('Saya'))
  expect(chat.started()).toHaveLength(1)
  clock.ahead += 2 * DAY + MINUTE
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('with less kept for the user, or taken back from the bot, it goes on at once', async () => {
  const now = Date.now()
  const { task, client, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR), week(85, now + 2 * DAY)] } },
    bot: { keep: 20 },
  })
  const [first, second] = [await task('First'), await task('Second')]
  for (const { workspaceId, say, stands } of [first, second]) {
    await client().request('bot.hand', { workspaceId, to: true })
    await say()
    await stands()
  }
  clock.ahead += 3 * HOUR + MINUTE
  for (const { waits } of [first, second])
    await vi.waitFor(() => expect(waits().at(-1)).toMatchObject({ waitsFor: 'kept' }), PATIENTLY)
  await client().request('bot.hand', { workspaceId: first.workspaceId, to: false })
  await first.done()
  expect(second.started()).toHaveLength(1)
  const { vecdoBot } = await client().request('settings.get', {})
  await client().request('settings.set', { vecdoBot: { ...vecdoBot, keep: 10 } })
  await second.done()
})

test('a login that is signed out meanwhile is said, and the chat goes on once it is signed in again', async () => {
  const now = Date.now()
  const { task, client, becomes, idOf, held, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } },
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  becomes('Saya', { signedOut: true })
  clock.ahead += 3 * HOUR + MINUTE
  const signIn = { type: 'turn.waits', accountId: idOf('Saya'), until: null, waitsFor: 'signIn' }
  await vi.waitFor(() => expect(chat.waits().at(-1)).toEqual(signIn), PATIENTLY)
  expect(waitsWords(signIn as never, 'Saya')).toMatch(/^Saya is signed out\. Sign in again .* goes on by itself\.$/)
  await settled()
  expect(chat.waits()).toHaveLength(2) // said once
  expect(held.size).toBe(0) // and the computer may sleep meanwhile
  expect(chat.started()).toHaveLength(1)
  becomes('Saya', { signedOut: false })
  await client().request('account.check', { id: idOf('Saya') })
  await chat.done()
  expect(textsOf(chat.events())).toEqual(['Build the login', CONTINUE])
})

test('a login that was removed meanwhile is said, with what to press', async () => {
  const now = Date.now()
  const { task, client, idOf, clock } = await world({ logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } } })
  const chat = await task()
  await chat.say()
  await chat.stands()
  await client().request('account.remove', { id: idOf('Saya') })
  await vi.waitFor(() => expect(chat.notes().at(-1)).toMatchObject({ needsYou: true }), PATIENTLY)
  expect(chat.notes().at(-1)?.text).toMatch(/Saya was removed.*Choose another account/)
  clock.ahead += 3 * HOUR + MINUTE
  await settled()
  expect(chat.started()).toHaveLength(1)
})

test('with going on turned off the chat says so, and what to press', async () => {
  const now = Date.now()
  const { task, client, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } },
    settings: { goOnAtReset: false },
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  expect(chat.waits()).toEqual([])
  expect(chat.notes().at(-1)?.text).toMatch(/turned off.*Continue/)
  clock.ahead += 3 * HOUR + MINUTE
  await settled()
  expect(chat.started()).toHaveLength(1)
  // Turned on after that, it is for what a limit stops from then on: nothing old starts at once.
  await client().request('settings.set', { goOnAtReset: true })
  await settled()
  expect(chat.started()).toHaveLength(1)
})

test('with going on turned off right before the engine ended, a chat that waited for its limit says so after it began', async () => {
  const now = Date.now()
  const { task, restart, client, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } },
    tickMs: HOUR, // so that the first engine does not say it any more
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  await client().request('settings.set', { goOnAtReset: false })
  expect(chat.notes()).toEqual([])
  await restart(() => (clock.ahead += 4 * HOUR))
  await chat.follow()
  await vi.waitFor(() => expect(chat.notes().at(-1)?.text).toMatch(/turned off.*Continue/), PATIENTLY)
  await settled()
  expect(chat.started()).toHaveLength(1)
})

test.each([
  ['its CLI says each time that it is full until in a moment', 100],
  ['its CLI says that much is left, and the provider refuses it all the same', 40],
])('a reset that never comes starts nothing again and again: %s', async (_, used) => {
  const checks = { count: 0 }
  const { task, clock, plan } = await world({
    logins: {
      Saya: {
        windows: [week(100, Date.now() + 60 * DAY)],
        says: () => {
          checks.count++
          return [session(used, Date.now() + 1_000)]
        },
      },
    },
    retryMs: 30 * MINUTE,
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  // The clock goes on once what this hour has started has ended, however slow this computer is.
  const passes = async (ms: number) => {
    clock.ahead += ms
    await settled(60)
    await chat.stands()
  }
  for (let hour = 0; hour < 48; hour++) await passes(HOUR)
  // Soon again a few times, and then seldom: 48 hours of trying every minute would be 2880.
  expect(plan.told.length).toBeLessThan(16)
  expect(checks.count).toBeLessThan(120)
  expect(chat.waits().length).toBeLessThan(32)
  if (used < 100) expect(plan.told.length).toBeGreaterThan(3)
  // After more than a week of that it stops, and says so.
  const isTold = () => chat.notes().at(-1)?.stays === true
  for (let day = 0; !isTold() && day < 100; day++) await passes(DAY)
  expect(chat.notes().at(-1)).toMatchObject({ needsYou: true, stays: true })
  expect(chat.notes().at(-1)?.text).toMatch(/^Saya has been at its limit for more than a week.* press Continue/)
  const told = plan.told.length
  clock.ahead += 9 * DAY
  await settled()
  expect(plan.told).toHaveLength(told)
})

test.each(['before the chat goes on', 'by the time that its agent begins'])(
  'a limit that is reached again %s waits for its next reset',
  async (when) => {
    const reset = Date.now() + 3 * HOUR
    const next = reset + 5 * HOUR
    const early = when === 'before the chat goes on'
    const { task, plan, clock } = await world({
      logins: {
        Saya: {
          // Another program has used up the new one at once.
          windows: [session(100, next)],
          says: () => {
            if (Date.now() < reset) return [session(100, reset)]
            return [session(early || plan.told.length > 1 ? 100 : 10, next)]
          },
        },
      },
    })
    const chat = await task()
    await chat.say()
    await chat.stands()
    expect(chat.waits().at(-1)?.until).toBe(reset)
    clock.ahead += 3 * HOUR + MINUTE
    await vi.waitFor(() => expect(chat.waits().at(-1)?.until).toBe(next), PATIENTLY)
    await settled()
    expect(plan.told).toHaveLength(early ? 1 : 2)
    expect(chat.waits()).toHaveLength(2)
  },
)

test('of many chats that wait for the same reset none begins any more once it is used up again', async () => {
  const now = Date.now()
  const { task, plan, becomes, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } },
    line: { gapMs: 50, lookMs: 20 }, // with none at all, all of them would begin in the same moment
    oneByOne: true,
  })
  const chats = [await task('One'), await task('Two'), await task('Three'), await task('Four')]
  for (const { say } of chats) await say()
  for (const { stands } of chats) await stands()
  const first = plan.told.length
  // Two of them use up what is new, as large tasks do. Its CLI takes its time to say so.
  const next = now + 8 * HOUR
  let answers = () => {}
  const checking = new Promise<void>((resolve) => (answers = resolve))
  onTestFinished(() => answers())
  plan.works = async function* () {
    if (plan.told.length === first + 2) becomes('Saya', { windows: [session(100, next)], checking })
    yield { type: 'text.delta', text: 'Done.' }
    yield { type: 'turn.finished' }
  }
  clock.ahead += 3 * HOUR + MINUTE
  await vi.waitFor(() => expect(plan.told).toHaveLength(first + 3), PATIENTLY)
  expect(plan.told.slice(first).map(({ refused }) => refused)).toEqual([false, false, true])
  // The last one starts nothing while it is found out until when the third was refused, nor after that.
  await settled(1_500)
  answers()
  await vi.waitFor(() => expect(chats.filter(({ waits }) => waits().at(-1)?.until === next)).toHaveLength(2), PATIENTLY)
  await settled()
  expect(plan.told).toHaveLength(first + 3)
})

test('what the user paused, stopped or put away while it waited never starts by itself, whatever the clock says', async () => {
  const now = Date.now()
  const { task, client, plan, clock } = await world({ logins: { Saya: { windows: [session(100, now + 12 * HOUR)] } } })
  // Far ahead when they met their limit, and put right before the user did anything.
  clock.ahead = 10 * HOUR
  const [paused, away] = [await task('Paused'), await task('Away')]
  for (const { say, stands } of [paused, away]) {
    await say()
    await stands()
  }
  clock.ahead = 0
  await client().request('pause.start', { id: randomUUID(), chatIds: [paused.id] })
  await vi.waitFor(() => expect(paused.types().at(-1)).toBe('turn.paused'), PATIENTLY)
  await client().request('workspace.archive', { id: away.workspaceId })
  clock.ahead = 12 * HOUR + MINUTE
  await settled()
  expect(plan.told).toHaveLength(2)
})

test('what the user stopped while it waited, with a button or in their own words, does not go on at the reset', async () => {
  const now = Date.now()
  const waits = { windows: [session(100, now + 3 * HOUR)] }
  const { task, client, plan, clock, idOf, ran } = await world({
    logins: { Saya: waits, Reads: { windows: [] } },
    bot: {},
  })
  // The login of Vecdo Bot reads what they write, because that of the task cannot. No list of words does.
  const read: string[] = []
  const answers = (input: TurnInput): string => {
    if (input.instructions !== ENOUGH_INSTRUCTIONS) return 'Done.'
    read.push(input.text)
    const words = ['ခဏနေဦး', 'ဒီလောက်ဆို ရပြီ'].find((one) => input.text.includes(one)) ?? ''
    const how = words === 'ခဏနေဦး' ? 'now' : 'good'
    return JSON.stringify({ says: words ? 'yes' : 'no', for: how, words, more: false, all: false, why: 'They say so.' })
  }
  plan.works = async function* (input) {
    yield { type: 'text.delta', text: answers(input) }
    yield { type: 'turn.finished' }
  }
  const pressed = await task('Pressed')
  const rests = await task('Rests')
  const over = await task('Over')
  const goesOn = await task('Goes on')
  const all = [pressed, rests, over, goesOn]
  for (const { say, stands } of all) {
    await say()
    await stands()
  }
  await client().request('chat.enough', { id: pressed.id, on: true })
  // Each message meets the limit as well, so its agent reads it only after the reset, if it began then.
  await rests.say('ခဏနေဦး၊ ငါ အရင်ကြည့်ဦးမယ်')
  await over.say('ဒီလောက်ဆို ရပြီ၊ ကြိုက်တယ်')
  await goesOn.say('ကောင်းတယ်၊ footer လည်း ထည့်ပေး')
  await vi.waitFor(() => expect(rests.types().at(-1)).toBe('turn.paused'), PATIENTLY)
  const chatOf = async (id: string) => (await client().request('chat.list', {})).find((chat) => chat.id === id)
  await vi.waitFor(async () => expect((await chatOf(over.id))?.enough).toBeDefined(), PATIENTLY)
  await vi.waitFor(() => expect(read).toHaveLength(3), PATIENTLY)
  await goesOn.stands()
  const before = ran().length

  clock.ahead = 3 * HOUR + MINUTE
  await goesOn.done()
  await settled()
  expect(ran()).toHaveLength(before + 1)
  for (const { id } of [pressed, over]) expect(await chatOf(id)).toMatchObject({ status: 'failed', enough: {} })
  expect((await chatOf(rests.id))?.status).toBe('paused')
  // They let it go on themselves, by its name.
  await client().request('pause.resume', { id: randomUUID(), chatIds: [rests.id] })
  await rests.done()
  expect(ran()).toHaveLength(before + 2)
  // Taken back only now, after the reset, the one that they had marked as done waits for them as well.
  await client().request('chat.enough', { id: pressed.id, on: false })
  await vi.waitFor(() => {
    expect(pressed.notes().at(-1)?.text).toMatch(/^Its limit reset while you had ended the work here/)
  }, PATIENTLY)
  await settled()
  expect(ran()).toHaveLength(before + 2)
  expect(ran().at(-1)).toBe('Saya')
  expect(idOf('Reads')).not.toBe('')
})

test('what the user took back or paused before it was known until when it waits never starts by itself either', async () => {
  const now = Date.now()
  const { task, client, plan, becomes, restart, file, clock } = await world({
    logins: { Saya: { windows: [session(40, now + 3 * HOUR)] } },
  })
  // What git does then is tested in backups.test.ts.
  vi.spyOn(Workspaces.prototype, 'undo').mockResolvedValue(undefined)
  const [earlier, undone, paused] = [await task('Earlier'), await task('Undone'), await task('Paused')]
  const before = await earlier.say('Build the first part')
  await earlier.done()
  becomes('Saya', { windows: [session(100, now + 3 * HOUR)] })
  await earlier.say()
  await earlier.stands()
  // From here on its CLI takes its time.
  let answers = () => {}
  becomes('Saya', { checking: new Promise<void>((resolve) => (answers = resolve)) })
  onTestFinished(() => answers())
  const { id } = await undone.say()
  await paused.say()
  for (const { types } of [undone, paused])
    await vi.waitFor(() => expect(types().at(-1)).toBe('turn.failed'), PATIENTLY)
  await client().request('turn.undo', { id })
  await client().request('pause.start', { id: randomUUID(), chatIds: [paused.id] })
  // Also of a turn before the one that waits, which has changed nothing.
  await client().request('turn.undo', { id: before.id })
  answers()
  const isTold = { text: expect.stringMatching(/^You took back.* Press Continue/), stays: true }
  for (const { notes } of [earlier, undone])
    await vi.waitFor(() => expect(notes().at(-1)).toMatchObject(isTold), PATIENTLY)
  expect(undone.waits()).toEqual([])
  expect(paused.types().at(-1)).toBe('turn.paused')
  // One was cut off before it had said so.
  await restart(() => {
    clock.ahead += 3 * HOUR + MINUTE
    const data = new Database(file)
    const notes = data.prepare(`delete from event where chat_id = ? and event like '{"type":"notice"%'`)
    expect(notes.run(undone.id).changes).toBe(1)
    data.close()
  })
  await undone.follow()
  await vi.waitFor(() => expect(undone.notes().at(-1)).toMatchObject(isTold), PATIENTLY)
  await settled()
  expect(plan.told).toHaveLength(4)
})

test('a login that the user pauses meanwhile is not waited for: another one is that they allow, or the chat says so', async () => {
  const now = Date.now()
  const { task, client, idOf, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR)] }, YEC: { windows: [week(100, now + 2 * DAY)] } },
    settings: { autoSwitch: true },
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  const pause = (until: number | null) =>
    client().request('account.pause', { id: idOf('Saya'), pause: { from: Date.now(), until } })
  // One that is over by the reset changes nothing.
  await pause(now + HOUR)
  await settled(300)
  expect(chat.waits()).toEqual([{ type: 'turn.waits', accountId: idOf('Saya'), until: now + 3 * HOUR }])
  await pause(null)
  const other = { accountId: idOf('YEC'), until: now + 2 * DAY }
  await vi.waitFor(() => expect(chat.waits().at(-1)).toMatchObject(other), PATIENTLY)
  await client().request('settings.set', { autoSwitch: false })
  await vi.waitFor(() => expect(chat.notes().at(-1)).toMatchObject({ needsYou: true, stays: true }), PATIENTLY)
  expect(chat.notes().at(-1)?.text).toMatch(/^Saya is paused when its limit resets.* press Continue/)
  clock.ahead += 2 * DAY + MINUTE
  await settled()
  expect(chat.started()).toHaveLength(1)
})

test.each([
  ['whose CLI says when it resets', 0],
  ['which was tried in vain with it until its CLI said when it resets', 3],
])('a login that is tried again in vain holds up no other one, %s', async (_, together) => {
  const now = Date.now()
  const reset = now + 2.5 * HOUR
  // Its provider refuses it, and its CLI says all the same that something is left.
  const says = (window: Window) => () => [{ ...window, usedPercent: 95 }]
  const [saya, yec] = [session(100, reset), week(100, now + 4 * DAY)]
  const { task, client, clock, plan, becomes, idOf } = await world({
    logins: {
      Saya: { windows: [saya], ...(together > 0 ? { says: says(saya) } : {}) },
      YEC: { windows: [yec], says: says(yec) },
    },
    ...{ settings: { autoSwitch: true }, retryMs: 30 * MINUTE },
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  const failed = () => chat.types().filter((type) => type === 'turn.failed')
  // Every half hour, and after the fourth time only an hour later, which is after the reset of the other one.
  for (const times of [1, 2, 3, 4]) {
    if (times === together + 1) {
      becomes('Saya', { says: undefined })
      await client().request('account.check', { id: idOf('Saya') })
    }
    clock.ahead += 31 * MINUTE
    await vi.waitFor(() => expect(failed()).toHaveLength(1 + times), PATIENTLY)
    await chat.stands()
    if (times > together)
      expect(chat.waits().at(-1)).toEqual({ type: 'turn.waits', accountId: idOf('Saya'), until: reset })
  }
  clock.ahead = 2.5 * HOUR + MINUTE
  await chat.done()
  const tried = plan.told.map(({ account }) => account)
  expect(tried.filter((account) => account === 'YEC')).toHaveLength(5)
  expect(tried.slice(-2)).toEqual(['YEC', 'Saya'])
  expect(tried).toHaveLength(5 + 1 + together + 1)
})

test('another login whose reset never comes is asked more and more seldom, whoever else asks it, and holds up nothing', async () => {
  const now = Date.now()
  const asks = { count: 0 }
  const says = () => {
    asks.count++
    return [session(100, Date.now() + 1_000)]
  }
  const { task, client, clock, plan, idOf } = await world({
    logins: { Saya: { windows: [session(100, now + 5 * HOUR)] }, YEC: { windows: [week(100, now + 4 * DAY)], says } },
    ...{ settings: { autoSwitch: true }, retryMs: 30 * MINUTE },
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  const before = asks.count
  const others = 40
  for (let half = 0; half < others; half++) {
    // Like another chat that waits for it, or the page Accounts.
    await client().request('account.check', { id: idOf('YEC') })
    clock.ahead += MINUTE / 2
    await settled(60)
  }
  // The chat itself asks a few times in the first minutes, and not in each of these twenty.
  expect(asks.count - before - others).toBeLessThan(6)
  clock.ahead = 5 * HOUR + MINUTE
  await chat.done()
  expect(plan.told.map(({ account }) => account)).toEqual(['Saya', 'Saya'])
})

test('with another login allowed, it goes on with the one that resets first, and never with one that is not', async () => {
  const now = Date.now()
  const logins = {
    Saya: { windows: [session(100, now + 6 * HOUR)] },
    // Its CLI had said that something is left, so the turn went on there, and met the end of its week.
    YEC: { windows: [week(100, now + 4 * DAY)], says: () => [week(95, now + 4 * DAY)] },
    // The user has paused this one, so it is not taken, whatever it has left.
    Mine: { windows: [week(0, now + 5 * DAY)] },
  }
  const { task, clock, plan, becomes, client, idOf } = await world({
    // As in the app: YEC is not tried again before its CLI is asked below, however slow this computer is.
    ...{ logins, settings: { autoSwitch: true }, retryMs: 30 * MINUTE },
  })
  await client().request('account.pause', { id: idOf('Mine'), pause: { from: now, until: null } })
  const chat = await task()
  await chat.say()
  await chat.stands()
  expect(chat.waits()).toEqual([{ type: 'turn.waits', accountId: idOf('Saya'), until: now + 6 * HOUR }])
  becomes('YEC', { says: undefined })
  await client().request('account.check', { id: idOf('YEC') })
  clock.ahead += 6 * HOUR + MINUTE
  await chat.done()
  expect(chat.started().at(-1)).toMatchObject({ accountId: idOf('Saya'), text: CONTINUE })
  expect(chat.notes().at(-1)?.text).toBe('Saya has something left before YEC, so this chat goes on with it.')
  expect(plan.told.map(({ account }) => account)).toEqual(['Saya', 'YEC', 'Saya'])
})

test('a task of the bot goes on with the ticked login that resets first, whose CLI nobody has asked since', async () => {
  const now = Date.now()
  const logins = {
    Saya: { windows: [session(100, now + 6 * HOUR)] },
    YEC: { windows: [session(100, now + 3 * HOUR)] },
  }
  const { task, clock, client, idOf } = await world({ logins, bot: {} })
  const chat = await task()
  await client().request('bot.hand', { workspaceId: chat.workspaceId, to: true })
  await chat.say()
  await chat.stands()
  expect(chat.waits()).toEqual([{ type: 'turn.waits', accountId: idOf('YEC'), until: now + 3 * HOUR }])
  clock.ahead += 3 * HOUR + MINUTE
  await chat.done()
  expect(chat.waits()).toHaveLength(1)
  expect(chat.started().at(-1)).toMatchObject({ accountId: idOf('YEC'), text: CONTINUE })
})

test('it never goes on with an API key or a login that the user did not allow', async () => {
  const now = Date.now()
  const { task, client, plan, idOf, becomes } = await world({
    logins: { Saya: { windows: [session(100, now + 5 * HOUR)] }, YEC: { windows: [session(0, now + HOUR)] } },
  })
  const key = { secret: 'sk-test-0123456789', budget: 50 }
  const { id } = await client().request('account.add', { id: randomUUID(), family: 'claude', label: 'Paid', key })
  await client().request('account.check', { id }) // it could work as well as a login
  const chat = await task()
  await chat.say()
  await chat.stands()
  expect(chat.waits().at(-1)).toMatchObject({ accountId: idOf('Saya'), until: now + 5 * HOUR })
  await settled()
  expect(plan.told).toHaveLength(1) // going on with another login is off
  // Once the user turns that on, only the login counts, and only one with something left.
  becomes('YEC', { windows: [session(100, now + HOUR)] })
  await client().request('account.check', { id: idOf('YEC') })
  await client().request('settings.set', { autoSwitch: true })
  const other = { accountId: idOf('YEC'), until: now + HOUR }
  await vi.waitFor(() => expect(chat.waits().at(-1)).toMatchObject(other), PATIENTLY)
  await settled()
  expect(plan.told.map(({ account }) => account)).toEqual(['Saya'])
  expect(chat.waits().at(-1)).toMatchObject(other)
})

test('the limit of one model holds up only what works with that model', async () => {
  const now = Date.now()
  const reset = now + 2 * DAY
  const { task, clock } = await world({
    logins: { Saya: { windows: [session(20, now + HOUR), week(30, now + 5 * DAY), week(100, reset, 'opus')] } },
  })
  const [large, small] = [await task('Large'), await task('Small')]
  await large.say()
  await large.stands()
  expect(large.waits().at(-1)?.until).toBe(reset)
  await small.say('Build it', 'Saya', 'sonnet')
  await small.done()
  await settled()
  expect(large.started()).toHaveLength(1)
  clock.ahead += 2 * DAY + MINUTE
  await large.done()
  expect(large.started().at(-1)).toMatchObject({ model: 'opus', text: CONTINUE })
})

test('the last of several limits that are full is the one that counts', async () => {
  const now = Date.now()
  const { task, clock } = await world({
    logins: { Saya: { windows: [session(100, now + 3 * HOUR), week(100, now + 3 * DAY)] } },
  })
  const chat = await task()
  await chat.say()
  await chat.stands()
  expect(chat.waits().at(-1)?.until).toBe(now + 3 * DAY)
  clock.ahead += 3 * HOUR + MINUTE
  await settled()
  expect(chat.started()).toHaveLength(1)
  clock.ahead += 3 * DAY
  await chat.done()
})

test('what the user wrote while its agent worked comes with it after the reset, once and in its order', async () => {
  const now = Date.now()
  const { task, plan, becomes, clock } = await world({ logins: { Saya: { windows: [session(60, now + HOUR)] } } })
  let meets = () => {}
  const met = new Promise<void>((resolve) => (meets = resolve))
  plan.works = async function* () {
    yield { type: 'text.delta', text: 'I begin.' }
    await met
    yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
  }
  const chat = await task()
  await chat.say()
  await vi.waitFor(() => expect(chat.types()).toContain('text.delta'), PATIENTLY)
  await chat.say('Use tabs, please')
  await chat.say('And write a test')
  plan.works = null
  becomes('Saya', { windows: [session(100, now + HOUR)] })
  meets()
  await chat.stands()
  clock.ahead += HOUR + MINUTE
  await chat.done()
  await settled()
  expect(plan.told).toHaveLength(2)
  const text = plan.told[1]?.text ?? ''
  for (const words of ['Use tabs, please', 'And write a test', CONTINUE]) expect(text.split(words)).toHaveLength(2)
  expect(text.indexOf('Use tabs')).toBeLessThan(text.indexOf('And write'))
})

test('a limit that is met before the agent has read anything loses no word of the user', async () => {
  const now = Date.now()
  const { task, plan, clock } = await world({ logins: { Saya: { windows: [session(100, now + 3 * HOUR)] } } })
  const chat = await task()
  await chat.say('Build the login with a passkey')
  await chat.stands()
  clock.ahead += 3 * HOUR + MINUTE
  await chat.done()
  expect(plan.told).toHaveLength(2)
  // It has the conversation of the turn before, in which these words are, or they come again.
  const [first, again] = plan.told
  expect(first?.text).toContain('Build the login with a passkey')
  expect(again?.text).toContain(CONTINUE)
})

test('a question that was open when the limit was met is asked no more, and its chat goes on all the same', async () => {
  const now = Date.now()
  const { task, plan, client, becomes, clock } = await world({
    logins: { Saya: { windows: [session(60, now + HOUR)] } },
  })
  let meets = () => {}
  const met = new Promise<void>((resolve) => (meets = resolve))
  plan.works = async function* (input) {
    const options = ['Vitest', 'Jest'].map((label) => ({ label, description: null }))
    input.ask({ title: 'Which runner?', detail: null, options, multiple: false }).catch(() => {})
    await met
    yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
  }
  const chat = await task()
  await chat.say()
  const waiting = () => client().request('decision.list', { status: 'waiting' })
  await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), PATIENTLY)
  plan.works = null
  becomes('Saya', { windows: [session(100, now + HOUR)] })
  meets()
  await chat.stands()
  expect(await waiting()).toEqual([])
  clock.ahead += HOUR + MINUTE
  await chat.done()
  await settled()
  expect(plan.told).toHaveLength(2)
})

test('what the user took back while it waited is not done again, and the agent hears of it when they go on', async () => {
  const now = Date.now()
  const { task, plan, client, becomes, clock } = await world({
    logins: { Saya: { windows: [session(60, now + HOUR)] } },
  })
  plan.works = async function* () {
    yield { type: 'text.delta', text: 'I begin.' }
    becomes('Saya', { windows: [session(100, now + HOUR)] })
    yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
  }
  const chat = await task()
  const { id } = await chat.say()
  await chat.stands()
  plan.works = null
  // What git does then is tested in backups.test.ts.
  vi.spyOn(Workspaces.prototype, 'undo').mockResolvedValue(undefined)
  await client().request('turn.undo', { id })
  await vi.waitFor(() => expect(chat.notes().at(-1)?.text).toMatch(/^You took back.* Press Continue/), PATIENTLY)
  expect(chat.notes().at(-1)).not.toHaveProperty('needsYou')
  clock.ahead += HOUR + MINUTE
  await settled()
  expect(plan.told).toHaveLength(1)
  await chat.say(CONTINUE)
  await chat.done()
  expect(plan.told.at(-1)?.text).toContain(UNDONE.trim().slice(0, 60))
})

// An API key costs money, as far as the budget that the user gave it for a month. At a limit, after a restart and after
// Resume it is used by itself only where they said so, and never past that budget.

/** Agents whose steps cost so much each, for so many steps, and that work then until they are stopped. */
const costs = (usd: number, steps = Number.POSITIVE_INFINITY) =>
  async function* (_: TurnInput, stopped: Promise<void>): AsyncGenerator<AgentEvent> {
    let over = false
    void stopped.then(() => (over = true))
    for (let step = 1; step <= steps && !over; step++) {
      yield { type: 'text.delta', text: `Step ${step}. ` }
      yield { type: 'cost', usd }
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    await stopped
    yield { type: 'turn.failed', reason: 'other', message: 'Stopped' }
  }

test.each([
  ['of the user, who lets another account take over', { settings: { autoSwitch: true } }, false],
  ['that the user handed to Vecdo Bot', { bot: {} }, false],
  ['that Vecdo Bot started', { bot: {} }, true],
])(
  'at the limit of a login a key is never taken in its place, also a ticked one, in a task %s',
  async (_, how, ours) => {
    const until = Date.now() + 3 * HOUR
    const { task, key, client, clock, ran, idOf, restart, spentOf } = await world({
      ...{ logins: { Saya: { windows: [session(100, until)] } }, ...how },
    })
    await key('Paid', 50, 'bot' in how)
    const chat = await task('Login', ours ? 'bot' : null)
    if ('bot' in how && !ours) await client().request('bot.hand', { workspaceId: chat.workspaceId, to: true })
    await chat.say()
    await chat.stands()
    const waits = { type: 'turn.waits', accountId: idOf('Saya'), until }
    expect(chat.waits()).toEqual([waits])
    // Nor when the user pauses it and lets it go on while the limit lasts, nor when the engine starts again.
    const chatIds = [chat.id]
    await client().request('pause.start', { id: randomUUID(), chatIds })
    await vi.waitFor(() => expect(chat.types().at(-1)).toBe('turn.paused'), PATIENTLY)
    await client().request('pause.resume', { id: randomUUID(), chatIds })
    await vi.waitFor(() => expect(chat.waits()).toHaveLength(2), PATIENTLY)
    await restart()
    await chat.follow()
    await settled()
    expect(chat.waits()).toEqual([waits, waits])
    clock.ahead += 3 * HOUR + MINUTE
    await chat.done()
    expect(ran()).toEqual(['Saya', 'Saya', 'Saya'])
    expect(chat.switched()).toEqual([])
    expect(await spentOf('Paid')).toBe(0)
  },
)

test('once the user turned that on, a task of the bot goes on with a ticked key at the limit, and after its budget with the login again', async () => {
  const from = midMonth()
  const until = from + 3 * HOUR
  const { task, key, client, clock, plan, idOf, spentOf } = await world({
    ahead: from - Date.now(),
    logins: { Saya: { windows: [session(100, until)] } },
    bot: { keysAtLimit: true },
  })
  const paid = await key('Paid', 5, true)
  plan.works = costs(2)
  const chat = await task('Login', 'bot')
  await chat.say()
  await chat.stands()
  expect(chat.switched()).toEqual([['Saya', 'Paid']])
  expect(await spentOf('Paid')).toBe(4)
  // What it waits for now is the login, and not more money: also with a larger budget it does not go back to the key.
  expect(chat.waits()).toEqual([{ type: 'turn.waits', accountId: idOf('Saya'), until }])
  await client().request('account.change', { id: paid, budget: 50 })
  await settled()
  expect(chat.started()).toHaveLength(1)
  clock.ahead += 3 * HOUR + MINUTE
  plan.works = null
  await chat.done()
  expect(chat.started().at(-1)).toMatchObject({ accountId: idOf('Saya'), text: CONTINUE })
  expect(chat.notes().at(-1)?.text).toBe(
    'Saya has something left again, so this chat goes on with it and spends nothing more with "Paid".',
  )
  expect(await spentOf('Paid')).toBe(inThisMonth(4, clock))
})

test('what the budget of a key ended waits for a login only where another account may take over, and else for the user', async () => {
  const until = Date.now() + 3 * HOUR
  const { task, key, client, clock, plan, idOf, restart, spentOf } = await world({
    logins: { Saya: { windows: [session(100, until)] } },
  })
  const paid = await key('Paid', 5)
  plan.works = costs(2)
  const chat = await task()
  await chat.say('Build the login', 'Paid')
  await chat.stands()
  const why =
    'This chat does not go on by itself, because the budget of "Paid" for this month is used up. Set a higher one in Settings › Accounts or choose another account, then press Continue.'
  expect(chat.notes().at(-1)).toEqual({ type: 'notice', text: why, needsYou: true, stays: true })
  expect(chat.waits()).toEqual([])

  // The same with another account allowed: it is the login that it waits for, and it says so.
  await client().request('settings.set', { autoSwitch: true })
  const other = await task('Other')
  await client().request('account.change', { id: paid, budget: 9 })
  await other.say('Build the search', 'Paid')
  await other.stands()
  expect(other.waits()).toEqual([{ type: 'turn.waits', accountId: idOf('Saya'), until }])
  const spent = await spentOf('Paid')
  expect(spent).toBeLessThanOrEqual(9)
  // Turned off again, nobody is left to wait for. The first one was told already.
  await client().request('settings.set', { autoSwitch: false })
  await vi.waitFor(() => expect(other.notes().at(-1)).toMatchObject({ text: why, needsYou: true }), PATIENTLY)

  // Not in the next month either, in which the key has its whole budget again, nor after a restart then.
  plan.works = null
  await restart(() => (clock.ahead += 32 * DAY))
  for (const { follow } of [chat, other]) await follow()
  await settled()
  expect(await spentOf('Paid')).toBe(0)
  for (const { started, notes } of [chat, other]) {
    expect(started()).toHaveLength(1)
    expect(notes().filter(({ needsYou }) => needsYou)).toHaveLength(1)
  }
  await chat.say(CONTINUE, 'Paid')
  await chat.done()
  expect(chat.started().at(-1)).toMatchObject({ accountId: paid })
})

test.each(['the engine starts again', 'everything is resumed'])(
  'in a task that Vecdo Bot started a key without a tick is not used by itself when %s',
  async (when) => {
    const { task, key, client, plan, ran, restart, resumesAll, spentOf } = await world({
      logins: { Saya: { windows: [session(10, Date.now() + 3 * HOUR)] } },
      bot: {},
    })
    await key('Paid', 50, true)
    plan.works = costs(1, 1)
    const ours = await task('Ours', 'bot')
    // What it split off is the bot's too. The third one the user handed over themselves, with the key on which it is.
    const chats = [ours, await task('Part', ours), await task('Theirs')]
    const [, , theirs] = chats
    await client().request('bot.hand', { workspaceId: theirs?.workspaceId ?? '', to: true })
    for (const { say, types } of chats) {
      await say('Build it', 'Paid')
      await vi.waitFor(() => expect(types()).toContain('cost'), PATIENTLY)
    }
    await client().request('settings.set', { vecdoBot: { keys: [] } })
    const before = ran().length
    if (when === 'everything is resumed') {
      const resuming = resumesAll(chats)
      await vi.waitFor(() => expect(chats.every(({ types }) => types().at(-1) === 'turn.paused')).toBe(true), PATIENTLY)
      plan.works = null
      expect(await resuming).toMatchObject({ failed: [] })
    } else {
      await restart(() => (plan.works = null))
      for (const { follow } of chats) await follow()
    }
    for (const { done } of chats) await done()
    expect(ran().slice(before).toSorted()).toEqual(['Paid', 'Saya', 'Saya'])
    expect((await client().request('chat.list', {})).find(({ id }) => id === theirs?.id)?.lastTurn?.accountId).toBe(
      theirs?.started()[0]?.accountId,
    )
    expect(await spentOf('Paid')).toBe(3)

    // Their own message goes on with it all the same: it is theirs to spend.
    plan.works = null
    await ours.say(CONTINUE, 'Paid')
    await ours.done()
    expect(ran().at(-1)).toBe('Paid')
  },
)

test('a key without a tick, and no login with anything left: the task of the bot waits for the login', async () => {
  const from = midMonth()
  const until = from + 3 * HOUR
  const { task, key, client, clock, plan, ran, restart, idOf, spentOf } = await world({
    ahead: from - Date.now(),
    logins: { Saya: { windows: [session(100, until)] } },
    bot: {},
  })
  await key('Paid', 50, true)
  plan.works = costs(1, 1)
  const chat = await task('Ours', 'bot')
  await chat.say('Build it', 'Paid')
  await vi.waitFor(() => expect(chat.types()).toContain('cost'), PATIENTLY)
  await client().request('settings.set', { vecdoBot: { keys: [] } })
  await restart(() => (plan.works = null))
  await chat.follow()
  await chat.stands()
  expect(chat.waits().at(-1)).toEqual({ type: 'turn.waits', accountId: idOf('Saya'), until })
  clock.ahead += 3 * HOUR + MINUTE
  await chat.done()
  expect(chat.started().at(-1)).toMatchObject({ accountId: idOf('Saya') })
  expect(ran()).toEqual(['Paid', 'Saya'])
  expect(await spentOf('Paid')).toBe(inThisMonth(1, clock))
})

test.each(['the engine starts again', 'everything is resumed'])(
  'many tasks that go on with one key when %s never pass its budget together',
  async (when) => {
    const { task, key, plan, restart, resumesAll, spentOf } = await world()
    await key('Paid', 20)
    plan.works = costs(1, 1)
    const chats = [await task('One'), await task('Two'), await task('Three'), await task('Four')]
    for (const { say, types } of chats) {
      await say('Build it', 'Paid')
      await vi.waitFor(() => expect(types()).toContain('cost'), PATIENTLY)
    }
    expect(await spentOf('Paid')).toBe(4)
    // From here on none of them ends before the budget does.
    if (when === 'everything is resumed') {
      plan.works = costs(1)
      expect(await resumesAll(chats)).toMatchObject({ failed: [], keys: [] })
    } else {
      await restart(() => (plan.works = costs(1)))
      for (const { follow } of chats) await follow()
    }
    for (const { stands } of chats) await stands()
    const spent = await spentOf('Paid')
    expect(spent).toBeLessThanOrEqual(20)
    expect(spent).toBeGreaterThanOrEqual(14)
    for (const { notes } of chats) expect(notes().at(-1)?.text).toContain('is used up. Set a higher one')
  },
)
