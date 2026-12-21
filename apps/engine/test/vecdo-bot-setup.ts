import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import {
  type AgentEvent,
  type BotSettings,
  type ChatEvent,
  type Decision,
  PERMISSION,
  type Settings,
  type Turn,
} from '@vecdo/protocol'
import { expect, onTestFinished, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import type { BotDelays } from '../src/vecdo-bot.ts'
import { OWNER_WRITES } from '../src/vecdo-bot-words.ts'
import type { WakeDelays } from '../src/wakes.ts'
import {
  addAccount,
  collect,
  connect,
  isEnd,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

// An engine with Vecdo Bot and pretended logins, for its tests. The test says what the bot and the agents of tasks do
// and moves the clock of the whole engine, so nothing depends on how fast the computer is.

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const PATIENTLY = { timeout: 20_000, interval: 20 }
export const tool = (name: string, args: object = {}) => `tool ${name} ${JSON.stringify(args)}`
/** Longer than everything waits here, so that what was not to happen would have happened. */
export const settled = () => new Promise((resolve) => setTimeout(resolve, 400))

export type Script = (input: TurnInput, stopped: Promise<void>) => AsyncGenerator<AgentEvent>

/** An agent that works until it is stopped, and again when its task goes on, like after a pause or a restart. */
export const works: Script = async function* (_, stopped) {
  yield { type: 'text.delta', text: 'Working.' }
  await stopped
}
export const fails: Script = async function* () {
  yield { type: 'turn.failed', reason: 'invalid', message: 'It broke' }
}
export const atLimit: Script = async function* () {
  yield { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
}

export const MODELS = [
  { id: 'sonnet', name: 'Sonnet 5.5', isDefault: true, efforts: ['low', 'high'], defaultEffort: null },
  { id: 'opus', name: 'Opus 5.5', isDefault: false, efforts: ['low', 'high'], defaultEffort: null },
]

export async function setup({
  on = true,
  bot = {} as Partial<BotSettings>,
  settings = {} as Partial<Settings>,
  delays = {} as Partial<BotDelays>,
  wakes = {} as Partial<WakeDelays>,
  guard = ((command: string[]) => command) as (command: string[]) => string[],
  githubCommand = undefined as string[] | undefined,
  goOnRetryMs = 60_000,
} = {}) {
  const real = Date.now.bind(Date)
  const clock = { ahead: 0 }
  vi.spyOn(Date, 'now').mockImplementation(() => real() + clock.ahead)
  onTestFinished(() => void vi.restoreAllMocks())
  const plan = {
    /** How much of each login is used, in percent. `null`: its CLI does not say. */
    used: new Map<string, number | null>(),
    resetsAt: real() + 3 * DAY,
    /** What the bot does in its next turns, one after the other: a line for the echo agent, or a script. */
    bot: [] as (string | Script)[],
    /** What it does with the next message of the owner, see `tell`. A wake-up that comes just before takes none of it. */
    owner: [] as (string | Script)[],
    /** What the agent of a task does with its next turn, by the beginning of its words. */
    tasks: new Map<string, Script>(),
  }
  /** What every agent was given, in order. */
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 1 })
  const adapter: AgentAdapter = {
    ...echo,
    keyPattern: /^sk-test-/,
    async check(account) {
      const used = plan.used.get(account.label) === undefined ? 20 : plan.used.get(account.label)
      const limits =
        used === null || used === undefined
          ? []
          : [{ period: 'week' as const, model: null, usedPercent: used, resetsAt: plan.resetsAt, minutes: 10_080 }]
      const limitsAt = used === null ? null : Date.now()
      return { ...(await echo.check(account, null)), limits, limitsAt, models: MODELS } as Awaited<
        ReturnType<AgentAdapter['check']>
      >
    },
    run(input) {
      inputs.push(input)
      const said = (text: string) => echo.run({ ...input, text })
      const own = input.text.includes(OWNER_WRITES) ? plan.owner.shift() : undefined
      const asked = input.onlyHub ? (own ?? plan.bot.shift() ?? 'Nothing to do.') : scriptOf(input)
      if (asked === null) return echo.run(input)
      if (typeof asked === 'string') return said(asked)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      return { events: asked(input, stopped), stop }
    },
  }
  /**
   * The folders of the tasks whose agent works until it is stopped. A task is shown as running a moment before its agent
   * runs: a test that pauses or restarts waits for its size first, else the agent is none of these when it goes on.
   */
  const working = new Set<string>()
  const scriptOf = ({ text, cwd }: TurnInput): Script | null => {
    const asked = text.replace(/^(\([\s\S]*?\)\n\n)+/, '')
    const found = [...plan.tasks].find(([begins]) => asked.startsWith(begins))?.[1]
    if (found === works) working.add(cwd)
    return found ?? (working.has(cwd) ? works : null)
  }
  const data = join(temporaryFolder(), 'data')
  const open = () =>
    startEngine(
      data,
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{ guard, secrets: memorySecrets(), goOnRetryMs, online: async () => true, retryWait: () => 1 },
        ...{ accountPauseMs: 20, pauseGraceMs: 60_000, automations: { tickMs: 20 } },
        wakes: { soonMs: 40, finishedMs: 200, againMs: 20, laterMs: 60, ...wakes },
        vecdoBot: { tickMs: 20, soonMs: 40, laterMs: 60, boardMs: 20, ...delays },
        ...(githubCommand ? { githubCommand } : {}),
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  await client.request('settings.set', { review: false, ...settings })
  const ids = new Map<string, string>()
  const login = async (label: string, family: 'claude' | 'codex' = 'claude') => {
    const id = await addAccount(client, family, label, temporaryFolder())
    await client.request('account.check', { id })
    ids.set(label, id)
    return id
  }
  for (const label of ['Saya', 'YEC']) await login(label)
  const idOf = (label: string) => ids.get(label) ?? ''
  const nameOf = (id: string | undefined) => [...ids].find(([, known]) => known === id)?.[0]
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })

  const turnOn = async () => {
    const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
    return client.request('bot.switch', { on: true, ...places })
  }
  const get = () => client.request('bot.get', {})
  const chat = { id: '', workspaceId: '', events: [] as ChatEvent[] }
  const follow = async () => {
    const { chatId, workspaceId } = await get()
    if (!chatId || !workspaceId) return
    Object.assign(chat, { id: chatId, workspaceId, events: await collect(client, chatId) })
  }
  if (on) {
    await client.request('settings.set', { vecdoBot: { logins: [idOf('Saya'), idOf('YEC')], ...bot } })
    await turnOn()
    await follow()
  }

  const turnsOf = (events: ChatEvent[]) => events.filter(({ event }) => event.type === 'turn.started')
  const endsOf = (events: ChatEvent[]) => events.filter(isEnd)
  /** The wake-ups of the bot, with what each told. */
  const wakesOf = () =>
    chat.events.flatMap(({ event }) => (event.type === 'turn.started' && event.woke ? [event.woke] : []))
  const woken = (times: number) =>
    vi.waitFor(() => {
      expect(wakesOf()).toHaveLength(times)
      expect(endsOf(chat.events)).toHaveLength(turnsOf(chat.events).length)
    }, PATIENTLY)
  /**
   * The owner writes to the bot, which does this. What it said. When Vecdo had just woken it, the message joins that turn,
   * which has its own things to do: then they write once more, so that nothing depends on which of them was first.
   */
  const tell = async (text: string, ...does: (string | Script)[]) => {
    const [first, ...later] = does
    plan.bot.unshift(...later)
    for (;;) {
      plan.owner = first === undefined ? [] : [first]
      const id = randomUUID()
      await client.request('turn.start', {
        ...{ id, chatId: chat.id, accountId: idOf('Saya'), model: 'sonnet', text },
      })
      const isOurs = ({ turnId, event }: ChatEvent) =>
        turnId === id || (event.type === 'message.added' && event.id === id)
      await vi.waitFor(() => expect(chat.events.some(isOurs)).toBe(true), PATIENTLY)
      const turnId = chat.events.find(isOurs)?.turnId ?? id
      const own = () => chat.events.filter((event) => event.turnId === turnId)
      await vi.waitFor(() => expect(endsOf(own())).toHaveLength(1), PATIENTLY)
      if (turnId === id || first === undefined) return textOf(own())
    }
  }
  /**
   * Keeps the bot busy with a message of the owner until what this returns is called. So what happens meanwhile is told
   * only after that, however slow the computer is.
   */
  const busy = async () => {
    let release = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    const told = tell('Busy', async function* (_, stopped) {
      await Promise.race([released, stopped])
      yield { type: 'turn.finished' }
    })
    await vi.waitFor(() => expect(plan.owner).toEqual([]), PATIENTLY)
    return () => {
      release()
      return told
    }
  }
  /** What the bot was given in each of its turns. */
  const botInputs = () => inputs.filter(({ onlyHub }) => onlyHub)

  const chats = () => client.request('chat.list', {})
  const chatNamed = async (title: string) => (await chats()).find((one) => one.title === title)
  /** Waits until a task is there and is so. */
  const has = async (title: string, status: string) => {
    await vi.waitFor(async () => expect((await chatNamed(title))?.status).toBe(status), PATIENTLY)
    const found = await chatNamed(title)
    if (!found?.lastTurn) throw new Error(`No ${title}`)
    return { ...found, lastTurn: found.lastTurn as Turn }
  }
  /** A task of the owner, in which they write themselves. */
  const task = async (
    name: string,
    text: string | null = null,
    { leadChatId = null as string | null, account = 'Saya', in: projectId = project.id } = {},
  ) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId, name, leadChatId })
    const made = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    if (text !== null) await start(made.id, text, account)
    return { id: made.id, workspaceId: workspace.id }
  }
  const start = (chatId: string, text: string, account = 'Saya') =>
    client.request('turn.start', { id: randomUUID(), chatId, accountId: idOf(account), model: 'sonnet', text })
  const eventsOf = (chatId: string) => collect(client, chatId)
  const decisions = () => client.request('decision.list', { status: 'waiting' })
  const asked = async (n = 1): Promise<Decision[]> => {
    await vi.waitFor(async () => expect(await decisions()).toHaveLength(n), PATIENTLY)
    return decisions()
  }
  const answer = async (said: string = PERMISSION.once) => {
    const [first] = await asked()
    if (first) await client.request('decision.answer', { id: first.id, answer: said })
  }
  const restart = async () => {
    await engine.close()
    engine = await open()
    client = await connect(engine)
    await follow()
  }
  const log = (kind?: string) =>
    client.request('bot.log', {}).then((all) => all.filter((one) => !kind || one.kind === kind))
  return {
    ...{ clock, plan, inputs, botInputs, data, login, idOf, nameOf, project, chat, turnOn, get, follow },
    ...{ wakesOf, woken, tell, busy, chats, chatNamed, has, task, start, eventsOf, decisions, asked, answer },
    ...{ restart, log, working },
    client: (): EngineClient => client,
    engine: () => engine,
  }
}

export type World = Awaited<ReturnType<typeof setup>>
