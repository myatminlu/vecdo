import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import {
  type AgentEvent,
  type AttachmentUpload,
  type BotAside,
  type BotSettings,
  type ChatEvent,
  type Confirmation,
  type Decision,
  PERMISSION,
  type Project,
  type ReplyTo,
  type Settings,
  type Turn,
} from '@vecdo/protocol'
import { expect, onTestFinished, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import type { AnyCardKind } from '../src/cards/kind.ts'
import type { ComputerEyes } from '../src/computer-look.ts'
import type { FindServer } from '../src/database-servers.ts'
import { startEngine } from '../src/engine.ts'
import { ENOUGH_INSTRUCTIONS } from '../src/enough-words.ts'
import { comesNow } from '../src/instructions.ts'
import { NotKept } from '../src/kept-files.ts'
import type { LocalEyes } from '../src/local-look.ts'
import type { PhoneDelays } from '../src/phones.ts'
import type { Trash } from '../src/trash.ts'
import type { BotDelays } from '../src/vecdo-bot.ts'
import {
  ASKED_INSTRUCTIONS,
  CHECKER_INSTRUCTIONS,
  ORDER_INSTRUCTIONS,
  OWNER_WRITES,
  WIDENS_INSTRUCTIONS,
} from '../src/vecdo-bot-words.ts'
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
  timeLeft,
  withServer,
} from './helpers.ts'

// An engine with Vecdo Bot and pretended logins, for its tests. The test says what the bot and the agents of tasks do
// and moves the clock of the whole engine, so nothing depends on how fast the computer is.

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
// The tests of many turns take up to 100 s on a Mac of GitHub, and more than three times as long while that is slow: on
// 2027-01-01 one that usually takes 56 s was cut off after 180 s there. Elsewhere they have less, because a wait for what
// never comes lasts as long as its test may take.
vi.setConfig({ testTimeout: process.env.CI ? 360_000 : 180_000 })
const left = timeLeft()
/** As long as the test may still take: a Mac of GitHub needed more than 20 s for a turn that asks sixteen times. */
export const PATIENTLY = {
  interval: 20,
  get timeout() {
    return left()
  },
}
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

/** An agent whose steps cost this much each with an API key, until it is stopped. */
export const spends = (usd: number, steps = 1): Script =>
  async function* (_, stopped) {
    let over = false
    void stopped.then(() => (over = true))
    for (let step = 1; step <= steps && !over; step++) {
      yield { type: 'text.delta', text: `step ${step} ` }
      yield { type: 'cost', usd }
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    yield over ? { type: 'turn.failed', reason: 'other', message: 'Stopped' } : { type: 'turn.finished' }
  }

export const MODELS = [
  { id: 'sonnet', name: 'Sonnet 5.5', isDefault: true, efforts: ['low', 'high'], defaultEffort: null },
  { id: 'opus', name: 'Opus 5.5', isDefault: false, efforts: ['low', 'high'], defaultEffort: null },
]

/** What the bot answers with, by the id that the engine wrote beside the question, see `replies`. */
export interface Reply {
  answer: string
  why?: string
  changes?: string
  back?: string
  /** Which question, by words of it, when several wait. */
  to?: string
}

const echoes = echoAdapter({ delayMs: 1 })

/** The id beside the question that has these words, as the bot reads it. The last one when it says none. */
export function decisionIn(text: string, words = ''): string {
  const parts = text.split(/(?=^[0-9a-f]{8} ")/m).filter((part) => /\(decision [0-9a-f]{8},/.test(part))
  const part = parts.findLast((one) => one.includes(words))
  return /\(decision ([0-9a-f]{8}),/.exec(part ?? '')?.[1] ?? 'none'
}

/**
 * A message that joined a turn which ran already comes at its end with these words, see `writtenMeanwhile`. What it asks
 * for is not done there: `tell` says it again in a turn of its own, and done in both it would be done twice.
 */
const JOINED = /^While you worked, the user wrote /

/**
 * The owner writes now: these words are a line of their own. An answer of the bot that repeats them, like that of the echo
 * agent when a message joined its turn, stands in every later message among the last words, but never at the start of a
 * line. Taken for the owner there, a wake-up does what they are about to ask for, and their own turn does it again.
 */
const WRITES_NOW = new RegExp(`^${OWNER_WRITES.trimEnd()}$`, 'm')

/** Whether the bot was told of a question that it can still do something about. */
const IS_ASKED =
  / asks (?:a question that you|for what (?:you may|only the owner)|something that only)[^\n]*\(decision /

/** The bot answers what it was told of, one after the other, like its agent would with its tool. */
export const replies =
  (...given: Reply[]): Script =>
  (input, stopped) =>
    uses(
      ...given.map(({ to, why = 'The owner asked for it.', ...said }) =>
        tool('answer_task', { decision: decisionIn(input.text, to), why, ...said }),
      ),
    )(input, stopped)

/** The agent of a task does this, in words that nobody but it wrote, like a line for the echo agent. */
export const does =
  (text: string): Script =>
  (input) =>
    echoes.run({ ...input, text }).events as ReturnType<Script>

/** An agent that does all these one after the other in one turn, each like `does`, until it is stopped. */
export const uses = (...lines: string[]): Script =>
  async function* (input, stopped) {
    let over = false
    void stopped.then(() => (over = true))
    for (const line of lines) {
      for await (const event of does(line)(input, stopped)) {
        if (over) return
        if (event.type !== 'turn.finished') yield event
      }
    }
    yield { type: 'turn.finished' }
  }

/** How the run of a CLI ends that is cut off: Vecdo goes on with another one in the same turn (`GOES_ON`). */
const LOST: AgentEvent = { type: 'turn.failed', reason: 'crashed', message: 'It lost its connection' }
/** An agent that does all these, and is cut off right after it heard what became of the last one. */
export const cutAfter = (...lines: string[]): Script =>
  async function* (input, stopped) {
    for await (const event of uses(...lines)(input, stopped)) yield event.type === 'turn.finished' ? LOST : event
  }

/** An agent that asks for this line and is cut off, once this is over, and what came of its question in the end. */
export function cutOff(line: () => string, until: () => unknown) {
  const asked = { heard: Promise.resolve('Nothing was asked yet.') }
  const script: Script = async function* (input) {
    yield { type: 'tool.started', id: 'cut', kind: 'command', title: line() }
    asked.heard = input.permit(line(), undefined, null, 'sh', 'cut').then(
      (answer) => (answer.allowed ? 'It may run.' : answer.message),
      (error: Error) => error.message,
    )
    await until()
    yield LOST
  }
  return { asked, script }
}
/** The first words that the next run of the same turn is told. */
export const GOES_ON = 'You were cut off because'

/**
 * An agent that wants a command to run outside the guard and did not try it in it. Where Vecdo tells it to do that first,
 * nothing is asked, and it asks for the same again, which is asked as it is (tried.ts).
 */
export const outsideGuard = (command: string, why = 'The guard blocks it.'): Script =>
  async function* (input, stopped) {
    const asks = tool('run_outside_guard', { command, why })
    let told = ''
    for await (const event of does(asks)(input, stopped)) {
      if (event.type === 'text.delta') told += event.text
      if (event.type !== 'turn.finished') yield event
    }
    if (told.includes('Nobody was asked')) yield* does(asks)(input, stopped)
    else yield { type: 'turn.finished' }
  }

const TOGETHER = 'One after the other:'
/**
 * What a task is told, so that its agent does all these lines in one turn. Every turn starts about twenty programs, most
 * of them git: with a turn for each line, a busy computer does not get through many of them in the time of a test.
 */
export const together = (...lines: string[]) => [...(lines.length > 1 ? [TOGETHER] : []), ...lines].join('\n')

type Started = Pick<TurnInput, 'instructions'>
/** Whether an agent was started as the independent check, of a step, of what the owner asked for or of what a merge widens. */
const CHECKS = [CHECKER_INSTRUCTIONS, ASKED_INSTRUCTIONS, ORDER_INSTRUCTIONS, WIDENS_INSTRUCTIONS]
const isCheck = ({ instructions }: Started) => CHECKS.includes(instructions ?? '')
/** Whether it was to find out if the owner stops the work with their words, which may follow each message of theirs. */
const isRead = ({ instructions }: Started) => instructions === ENOUGH_INSTRUCTIONS

/** What the independent check says. */
export const says = (what: 'yes' | 'no' | 'unsure', why = 'Because.') => JSON.stringify({ says: what, why })

export async function setup({
  on = true,
  /** Whether the bot answers for the user from the start. */
  answers = false,
  bot = {} as Partial<BotSettings>,
  settings = {} as Partial<Settings>,
  delays = {} as Partial<BotDelays>,
  wakes = {} as Partial<WakeDelays> & { now?: () => number },
  guard = ((command: string[]) => command) as (command: string[]) => string[],
  githubCommand = undefined as string[] | undefined,
  goOnRetryMs = 60_000,
  /** How often it looks at what waits for a limit by the clock, for a test that moves it. */
  goOnTickMs = undefined as number | undefined,
  /** Whether the internet is there. A test may let the engine look for it as long as it wants. */
  online = async () => true,
  /** How long tasks that go on by themselves wait for each other. Not at all, unless a test wants it. */
  startLine = { gapMs: 0 } as { gapMs: number; lookMs?: number },
  /** The folder of the project, a temporary one unless a test wants another. */
  repository = undefined as string | undefined,
  /** What the engine is told of its gate: no sample and a minimum guard, unless a test wants something else. */
  gate = {} as { checkMs?: number; sampled?: () => boolean; minimum?: () => boolean },
  /** Where the engine finds the servers of databases that it keeps. None, unless a test brings one. */
  servers = (async () => {
    throw new NotKept('there is no server')
  }) as FindServer,
  /** What the engine sees of the containers and programs of this computer for the local setup. */
  local = undefined as LocalEyes | undefined,
  /** Opens the door of the user's phones, see `phones.ts`. */
  phones = undefined as (Partial<PhoneDelays> & { origins?: string[] }) | undefined,
  /** How the engine sees how this computer is and what uses it. Without them it does not look. */
  computer = undefined as ComputerEyes | undefined,
  /** The kinds of cards that the bot can prepare. Those of Vecdo, unless a test pretends some. */
  cards = undefined as readonly AnyCardKind[] | undefined,
  /** When the checks of its tasks, and the tests of their agents, wait for their turn. Never, unless a test wants it. */
  checkQueue = undefined as { crowded?: () => boolean; lookMs: number; places?: number } | undefined,
  /** How long an agent only waits before it counts no more as one that works. */
  botPlaces = undefined as { givesUpMs: number; lookMs: number } | undefined,
  /** What the CLIs of its logins can do besides, like sign in to a server themselves. */
  cli = {} as Partial<AgentAdapter>,
  /** For how long what agents start waits at most until the computer has room for it. */
  roomMs = undefined as number | undefined,
  /** How long a merge waits for GitHub, and how often it asks. */
  merging = undefined as { pollMs: number; waitMs: number; noChecksMs: number } | undefined,
  /** The folder with the skills of the user for every project, where a test adds one. */
  userSkills = undefined as string | undefined,
  /** Where what goes to the Trash goes. That of the computer, unless a test wants its own. */
  trash = undefined as Trash | undefined,
  /** The Docker that Vecdo opens for the work of a project, a made up one. Without it nothing is opened. */
  services = undefined as NonNullable<Parameters<typeof startEngine>[2]>['services'],
  /** How the engine sees and ends what its tasks left running, on a made up computer. Without it nothing is looked for. */
  leftBehind = undefined as NonNullable<Parameters<typeof startEngine>[2]>['leftBehind'],
} = {}) {
  const real = Date.now.bind(Date)
  // It begins at the next noon, whenever the tests run: at midnight a day of the bot is over, with what it counts and
  // shows of it, and that comes only where a test moves the clock there.
  const noon = new Date(real())
  noon.setHours(12, 0, 0, 0)
  if (noon.getTime() < real()) noon.setDate(noon.getDate() + 1)
  const clock = { ahead: noon.getTime() - real() }
  vi.spyOn(Date, 'now').mockImplementation(() => real() + clock.ahead)
  onTestFinished(() => void vi.restoreAllMocks())
  const plan = {
    /** How much of each login is used, in percent. `null`: its CLI does not say. */
    used: new Map<string, number | null>(),
    /** The model of which each login has nothing left, while the others still have what `used` leaves. */
    full: new Map<string, string>(),
    resetsAt: Date.now() + 3 * DAY,
    /** What the bot does in its next turns, one after the other: a line for the echo agent, or a script. */
    bot: [] as (string | Script)[],
    /** What it does with the next message of the owner, see `tell`. A wake-up that comes just before takes none of it. */
    owner: [] as (string | Script)[],
    /** The same for a message in whichever turn the bot reads it, see `takesIn`. */
    signed: [] as (string | Script)[],
    /** What the agent of a task does with its next turn, by the beginning of its words. */
    tasks: new Map<string, Script>(),
    /** What the bot answers the next times that it is told of a question that is not the user's already. */
    answers: [] as Reply[][],
    /** What the independent check says the next times: its words, or a script. */
    checks: [] as (string | Script)[],
    /** The same of whether words of the user stop the work, see `isRead`. Without one they stop nothing. */
    reads: [] as (string | Script)[],
    /** What each of the two says who read a line before anybody is asked about it. Without it nobody reads any. */
    readers: null as ((input: TurnInput) => string | Script) | null,
  }
  const answering = (text: string) => {
    const next = IS_ASKED.test(text) ? plan.answers.shift() : undefined
    return next && replies(...next)
  }
  /** What every agent was given, in order. */
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 1 })
  const adapter: AgentAdapter = {
    ...echo,
    ...cli,
    keyPattern: /^sk-test-/,
    showsPictures: true,
    readers: () => (plan.readers ? ['sonnet', 'opus'] : null),
    async check(account) {
      const used = plan.used.get(account.label) === undefined ? 20 : plan.used.get(account.label)
      const week = (model: string | null, usedPercent: number) => ({
        ...{ period: 'week' as const, model, usedPercent, resetsAt: plan.resetsAt, minutes: 10_080 },
      })
      const full = plan.full.get(account.label)
      const limits =
        used === null || used === undefined ? [] : [week(null, used), ...(full === undefined ? [] : [week(full, 100)])]
      const limitsAt = used === null ? null : Date.now()
      return { ...(await echo.check(account, null)), limits, limitsAt, models: MODELS } as Awaited<
        ReturnType<AgentAdapter['check']>
      >
    },
    run(input) {
      inputs.push(input)
      const said = (text: string) => echo.run({ ...input, text })
      const own = JOINED.test(input.text)
        ? (plan.signed.shift() ?? 'Nothing to do.')
        : WRITES_NOW.test(input.text)
          ? (plan.signed.shift() ?? plan.owner.shift())
          : undefined
      const asked = input.once
        ? saying(plan.readers?.(input) ?? 'Nobody told me.')
        : isCheck(input)
          ? saying(plan.checks.shift() ?? 'Nobody told me.')
          : isRead(input)
            ? saying(plan.reads.shift() ?? says('no', 'They stop nothing.'))
            : input.onlyHub
              ? (own ?? answering(input.text) ?? plan.bot.shift() ?? 'Nothing to do.')
              : scriptOf(input)
      if (asked === null) return echo.run(input)
      if (typeof asked === 'string') {
        const run = said(asked)
        // What the bot does with a message of `takesIn` it does once this has ended, in the same turn (`JOINED`).
        return { ...run, say: (message) => plan.signed.length === 0 && (run.say?.(message) ?? false) }
      }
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
    const asked = comesNow(text).replace(/^(\([\s\S]*?\)\n\n)+/, '')
    if (asked.startsWith(TOGETHER)) return uses(...asked.split('\n').slice(1))
    const found = [...plan.tasks].find(([begins]) => asked.startsWith(begins))?.[1]
    if (found === works) working.add(cwd)
    return found ?? (working.has(cwd) ? works : null)
  }
  const data = join(temporaryFolder(), 'data')
  // One keychain for all the engines of a test, as on a computer: a key is still there after a restart.
  const secrets = memorySecrets()
  const open = () =>
    startEngine(
      data,
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{
          guard,
          secrets,
          keeping: { servers },
          goOnRetryMs,
          startLine,
          online,
          retryWait: () => 1,
        },
        ...{ accountPauseMs: 20, pauseGraceMs: 60_000, automations: { tickMs: 20 } },
        wakes: { soonMs: 40, finishedMs: 200, againMs: 20, laterMs: 60, ...wakes },
        states: { tickMs: 50, soonMs: 20 },
        vecdoBot: {
          ...{ tickMs: 20, soonMs: 40, laterMs: 60, boardMs: 20, sampled: () => false, minimum: () => true },
          ...delays,
          ...gate,
          ...(cards ? { cards } : {}),
        },
        ...(githubCommand ? { githubCommand } : {}),
        ...(local ? { local } : {}),
        ...(phones ? { phones } : {}),
        ...(computer ? { computer, computerGapMs: 1 } : {}),
        ...(checkQueue ? { checkQueue } : {}),
        ...(botPlaces ? { botPlaces } : {}),
        ...(roomMs === undefined ? {} : { roomMs }),
        ...(goOnTickMs === undefined ? {} : { goOnTickMs }),
        ...(merging ? { merging } : {}),
        ...(userSkills ? { userSkills } : {}),
        ...(trash ? { trash } : {}),
        ...(services ? { services } : {}),
        ...(leftBehind ? { leftBehind } : {}),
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
  /** An API key, which nobody ticked for the bot, with this budget for a month, in US dollars. */
  const key = async (label = 'Key', budget = 100) => {
    const id = randomUUID()
    await client.request('account.add', {
      ...{ id, family: 'claude', label, home: null },
      key: { secret: `sk-test-${randomUUID()}`, budget },
    })
    await client.request('account.check', { id })
    ids.set(label, id)
    return id
  }
  for (const label of ['Saya', 'YEC']) await login(label)
  const idOf = (label: string) => ids.get(label) ?? ''
  const nameOf = (id: string | undefined) => [...ids].find(([, known]) => known === id)?.[0]
  const project = await client.request('project.add', {
    id: randomUUID(),
    path: withServer(temporaryRepository(repository)),
  })

  const turnOn = async (lets?: boolean) => {
    const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
    return client.request('bot.switch', { on: true, ...places, ...(lets === undefined ? {} : { answers: lets }) })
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
    await turnOn(answers ? true : undefined)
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
      // One that came before the agent of that turn had begun stood in what it was given first, and is done there.
      const isDone = turnId === id || plan.owner.length === 0
      if (isDone || first === undefined) return textOf(own())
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
      yield { type: 'text.delta', text: 'That was it.' }
      yield { type: 'turn.finished' }
    })
    await vi.waitFor(() => expect(plan.owner).toEqual([]), PATIENTLY)
    return () => {
      release()
      return told
    }
  }
  /** What the bot was given in each of its turns. */
  const botInputs = () => inputs.filter((input) => input.onlyHub && !input.once && !isCheck(input) && !isRead(input))
  /** What the independent check was given, each time. */
  const checks = () => inputs.filter(isCheck)
  /** What each of those was given who read a line. */
  const lines = () => inputs.filter(({ once }) => once)
  const reads = () => inputs.filter(isRead)

  const chats = () => client.request('chat.list', {})
  const chatNamed = async (title: string) => (await chats()).find((one) => one.title === title)
  /** Waits until a task is there and is so, and gives it as it was then: asked again, it may work on already. */
  const has = async (title: string, status: string) => {
    const found = await vi.waitFor(async () => {
      const now = await chatNamed(title)
      expect(now?.status).toBe(status)
      return now
    }, PATIENTLY)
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
  /**
   * Tells the agent of a chat something in a turn of its own. One that Vecdo had just woken would take it in as a message
   * of that turn, which has its own things to do: then it is told once more.
   */
  const startOwn = async (chatId: string, text: string) => {
    for (;;) {
      const id = randomUUID()
      const own = { id, chatId, accountId: idOf('Saya'), model: 'sonnet', text }
      const turn = await client.request('turn.start', own)
      if (turn.id === id) return
      const now = async () => (await chats()).find((one) => one.id === chatId)?.lastTurn
      await vi.waitFor(async () => expect((await now())?.status).not.toBe('running'), PATIENTLY)
    }
  }
  /**
   * What happened in a chat until now, each event once and in its order. This watches the chat anew each time, and what
   * comes in that moment is sent twice: for the watch before, and again with all that the chat has. An app leaves that out
   * by its `seq` (engine-state.ts), and a test that counts the ends of turns here would now and then take one for two.
   */
  const eventsOf = async (chatId: string) => {
    const events: ChatEvent[] = []
    await client.watch(chatId, 0, (event) => {
      const before = events.findLastIndex(({ seq }) => seq <= event.seq)
      if (events[before]?.seq !== event.seq) events.splice(before + 1, 0, event)
    })
    return events
  }
  const decisions = () => client.request('decision.list', { status: 'waiting' })
  const asked = async (n = 1): Promise<Decision[]> => {
    await vi.waitFor(async () => expect(await decisions()).toHaveLength(n), PATIENTLY)
    return decisions()
  }
  /** A question of a task once it is so, like answered by the bot or left to the user. */
  const decided = async (title: string, is: (decision: Decision) => boolean): Promise<Decision> => {
    const find = async () => (await client.request('decision.list', {})).find((d) => d.title.includes(title) && is(d))
    await vi.waitFor(async () => expect(await find()).toBeDefined(), PATIENTLY)
    return (await find()) as Decision
  }
  /** A task that the owner handed to the bot, which then does this. */
  const led = async (name: string, text: string | null = null) => {
    const own = await task(name)
    await client.request('bot.hand', { workspaceId: own.workspaceId, to: true })
    if (text !== null) await start(own.id, text)
    return own
  }
  const answer = async (said: string = PERMISSION.once) => {
    const [first] = await asked()
    if (first) await client.request('decision.answer', { id: first.id, answer: said })
  }
  /** `between`: what happens while no engine runs. */
  const restart = async (between = () => {}) => {
    await engine.close()
    between()
    engine = await open()
    client = await connect(engine)
    await follow()
  }
  const log = (kind?: string) =>
    client.request('bot.log', {}).then((all) => all.filter((one) => !kind || one.kind === kind))
  return {
    ...{ clock, plan, inputs, botInputs, data, login, key, idOf, nameOf, project, chat, turnOn, get, follow },
    ...{ wakesOf, woken, tell, busy, chats, chatNamed, has, task, start, startOwn, eventsOf, decisions, asked, answer },
    ...{ restart, log, working, checks, lines, reads, decided, led },
    client: (): EngineClient => client,
    engine: () => engine,
  }
}

/** Words of an agent as its whole answer. */
const saying = (what: string | Script): Script =>
  typeof what === 'string'
    ? async function* () {
        yield { type: 'text.delta', text: what }
        yield { type: 'turn.finished' }
      }
    : what

export type World = Awaited<ReturnType<typeof setup>>

/** The window of an app, which says yes to what was asked for in a message that was written in it (TerminalAsks.tsx). */
export async function windowOf(client: EngineClient) {
  const cards: Confirmation[] = []
  await client.watchEngine((change) => {
    if (change.kind !== 'confirmations') return
    for (const one of change.confirmations) {
      if (cards.some(({ id }) => id === one.id)) continue
      cards.push(one)
      if (!one.asked || !client.wrote(one.asked.messageId)) continue
      void client
        .signFor(one.method, one.params)
        .then((proof) => client.request('confirmation.answer', { id: one.id, yes: true, ...(proof ? { proof } : {}) }))
    }
  })
  return cards
}

/** What one says who read a line (`plan.readers`): what of the list it does, and that in a sentence. Nothing at first. */
export const finds = (does: string[] = [], what = '', sure = true) => JSON.stringify({ does, sure, what })

/** What the independent check says of what the user asked for in these words of theirs, which it copies. */
export const agreed = (words: string) => JSON.stringify({ says: 'yes', words, why: 'They asked for exactly this.' })

/** What the independent check says where the user ended the work in a task for good with these words of theirs. */
export const endsWith = (words: string, more: { more?: boolean; all?: boolean } = {}) =>
  JSON.stringify({ says: 'yes', for: 'good', words, more: false, all: false, ...more, why: 'They are satisfied.' })

/** The same where they stopped it only for now. */
export const restsWith = (words: string, more: { more?: boolean; all?: boolean } = {}) =>
  JSON.stringify({ says: 'yes', for: 'now', words, more: false, all: false, ...more, why: 'They want it to wait.' })

/** Until no turn of the bot runs, and this is so. */
export const rests = ({ chat }: Pick<World, 'chat'>, is = () => {}) =>
  vi.waitFor(() => {
    is()
    const begun = chat.events.filter(({ event }) => event.type === 'turn.started')
    expect(chat.events.filter(isEnd)).toHaveLength(begun.length)
  }, PATIENTLY)

/** The user writes it in their app, which signs it, and the bot does this. What it said there, see `takesIn`. */
export async function write(
  world: World,
  said: string | { text: string; replyTo?: ReplyTo; attachments?: AttachmentUpload[] },
  ...does: (string | Script)[]
): Promise<string> {
  const { client, chat, idOf } = world
  const id = randomUUID()
  const words = typeof said === 'string' ? { text: said } : said
  const message = { id, chatId: chat.id, accountId: idOf('Saya'), model: 'sonnet', ...words }
  return textOf(await takesIn(world, id, () => client().write(message), ...does))
}

/**
 * The user sends a message with this id, wherever they write it, and the bot does this. The turn in which it read the
 * message. That is one of its own, or one in which Vecdo had just woken the bot, which takes the message in and does this
 * there: so they never write it twice, and nothing depends on which of the two was first.
 */
export async function takesIn(
  { plan, chat }: Pick<World, 'plan' | 'chat'>,
  id: string,
  send: () => Promise<unknown>,
  ...does: (string | Script)[]
): Promise<ChatEvent[]> {
  await rests({ chat })
  const [first, ...later] = does
  plan.signed = first === undefined ? [] : [first]
  plan.bot.unshift(...later)
  await send()
  const isOurs = ({ turnId, event }: ChatEvent) => turnId === id || (event.type === 'message.added' && event.id === id)
  const own = () => {
    const turnId = chat.events.find(isOurs)?.turnId
    return chat.events.filter((event) => event.turnId === turnId)
  }
  await vi.waitFor(() => expect(own().some(isEnd)).toBe(true), PATIENTLY)
  return own()
}

/**
 * The user writes in the chat of a task in their app, whose agent then does these lines. All that it said there. `how`:
 * `request` as the app sends what it puts together itself, without its signature.
 */
export async function writeIn(
  { client, plan, idOf, eventsOf }: World,
  chatId: string,
  text: string,
  lines: string[] = [],
  how: 'write' | 'request' = 'write',
): Promise<string> {
  const id = randomUUID()
  // Into a turn of its own, like after one with which the Decider let its agent go on.
  await vi.waitFor(async () => {
    const all = await eventsOf(chatId)
    const ended = new Set(all.filter(isEnd).map(({ turnId }) => turnId))
    const runs = all.filter(({ turnId, event }) => event.type === 'turn.started' && !ended.has(turnId))
    expect(runs).toEqual([])
  }, PATIENTLY)
  if (lines.length > 0) plan.tasks.set(text, uses(...lines))
  const params = { id, chatId, accountId: idOf('Saya'), model: 'sonnet', text }
  await (how === 'write' ? client().write(params) : client().request('turn.start', params))
  return vi.waitFor(async () => {
    const own = (await eventsOf(chatId)).filter(({ turnId }) => turnId === id)
    if (!own.some(isEnd)) throw new Error(`Not at its end: ${own.map(({ event }) => event.type).join(', ')}`)
    return textOf(own)
  }, PATIENTLY)
}

/**
 * The bot says this, the user writes that into the turn, which still runs, and then the bot does the rest. `replyTo`: the
 * place of the message that they reply to.
 */
export const writtenInto = (
  { client, chat, idOf }: World,
  said: string,
  text: string,
  then: Script,
  replyTo?: number,
): Script =>
  async function* (input, stopped) {
    const from = chat.events.length
    yield { type: 'text.delta', text: said }
    const has = (is: (event: ChatEvent) => boolean) =>
      vi.waitFor(() => expect(chat.events.slice(from).some(is)).toBe(true), PATIENTLY)
    await has(({ event }) => event.type === 'text.delta' && event.text.includes(said))
    const id = randomUUID()
    const message = { id, chatId: chat.id, accountId: idOf('Saya'), model: 'sonnet', text }
    await client().write({ ...message, ...(replyTo === undefined ? {} : { replyTo: { seq: replyTo } }) })
    await has(({ event }) => event.type === 'message.added' && event.id === id)
    yield* then(input, stopped)
  }

/** How a question waits: for the owner, because the bot left it to them, or first for the bot. */
export const waits = ({ status }: Decision) => status === 'waiting'
export const isLeft = ({ status, bot }: Decision) => status === 'waiting' && bot?.did === 'left'
export const looks = ({ status, bot }: Decision) => status === 'waiting' && bot?.did === 'looks'

/** What the owner hands over and takes back, everything, whole projects or tasks, and what the bot leads then. */
export function hands({ client, project, get }: World) {
  const until = (time: number | null | undefined) => (time === undefined ? {} : { until: time })
  return {
    handEverything: (to: boolean, time?: number | null) =>
      client().request('bot.handEverything', { to, ...until(time) }),
    handProject: (to: boolean, time?: number | null, projectId = project.id): Promise<Project> =>
      client().request('bot.handProject', { projectId, to, ...until(time) }),
    hand: (workspaceId: string, to: boolean, time?: number | null) =>
      client().request('bot.hand', { workspaceId, to, ...until(time) }),
    /** The project as every client sees it. */
    now: async () => (await client().request('project.list', {})).find(({ id }) => id === project.id),
    task: async (id: string) => (await client().request('workspace.list', {})).find((one) => one.id === id),
    /**
     * The names of the tasks that it leads, of those on its board. What finished is there only on its day, so a test that
     * moves the clock takes tasks that failed.
     */
    led: async () => {
      const { working, watching = [], waiting, finished, failed } = (await get()).board
      return [...working, ...watching, ...waiting, ...finished, ...failed]
        .flatMap((task) => (task.led ? [task.name] : []))
        .toSorted()
    },
  }
}

/** A world in which everything is handed over and nobody asks the user, with words of theirs for the independent check. */
export async function unasked(options: Parameters<typeof setup>[0] = {}) {
  const world = await setup({ answers: true, ...options })
  await world.tell('Build the shop and push it while I sleep.', 'Yes.')
  await hands(world).handEverything(true)
  await world.woken(1)
  return world
}

/** What stands on the list of what is set aside for the user. */
export const listOf = async ({ get }: World) => (await get()).board.aside ?? []

/** How much of its logins is used, in percent. With 100 the bot has none to work on. */
export async function usedUp({ plan, idOf, client }: World, percent = 100) {
  for (const label of ['Saya', 'YEC']) {
    plan.used.set(label, percent)
    await client().request('account.check', { id: idOf(label) })
  }
}

/** A project beside the first one. */
export const another = ({ client }: World) =>
  client().request('project.add', { id: randomUUID(), path: temporaryRepository() })

/** What a task is told that fails at once. */
export const BROKE = 'fail invalid'

/** What its chat says of what was handed over, but for the summaries of the days. */
export const saidOf = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'handed' && event.did !== 'day' ? [event] : []))
/** The summaries of the days in its chat. */
export const summedOf = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'handed' && event.did === 'day' ? [event.text] : []))

/** Something that a script waits for, until the test lets it go on. */
export function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { open: () => open(), opened }
}

// ---- What is set aside for the user, and what they decide of it (let-do.ts) ----

/** How the words begin that a task gets when the user lets it do something from their list. */
export const LET = 'This is from Vecdo, the app'
/** What the agents of a test say of a command that may run, and what they are told of one that was set aside. */
export const RAN = 'I would run it now'
export const SET_ASIDE = 'put this on the list of what they decide themselves'
/** The same with full permission, where there is no list. */
export const LEFT_OUT = 'This has not been done, and it is left out'

export const times = (text: string, part: string) => text.split(part).length - 1
/** All that the agent of a task said, with what it was told of each step. */
export const wordsOf = async ({ eventsOf }: World, id: string) => textOf(await eventsOf(id))
export const linesOf = async (world: World) => (await listOf(world)).map(({ detail }) => detail)

/** What was left out of all tasks with full permission, the oldest first: it stands on no list, and nothing waits. */
export const leftOutOf = async ({ client }: Pick<World, 'client'>): Promise<Decision[]> =>
  (await client().request('decision.list', {}))
    .filter(({ aside }) => aside?.state === 'left')
    .toSorted((a, b) => a.createdAt - b.createdAt)
/** The same as rows: of which chat, what it was, and why it stayed the user's. */
export const leftRows = async (world: Pick<World, 'client'>) =>
  (await leftOutOf(world)).map(({ chatId, category, title, detail, aside, bot }) => ({
    ...{ chatId, category, title, detail, times: aside?.times },
    why: aside?.why ?? bot?.left ?? null,
  }))

/** What the user answers to something on their list, in their app. */
export const decide = (
  { client }: World,
  { decisionId }: Pick<BotAside, 'decisionId'>,
  answer: string = PERMISSION.once,
) => client().request('decision.answer', { id: decisionId, answer })

/** What stands on the list with this command, once it does. */
export const rowOf = (world: World, line: string): Promise<BotAside> =>
  vi.waitFor(async () => {
    const row = (await listOf(world)).find(({ detail }) => detail === line)
    if (!row) throw new Error(`${line} is not on the list`)
    return row
  }, PATIENTLY)

/** Waits until so many turns of a task have ended, and gives all that its agent said. */
export const afterTurns = async (world: World, id: string, turns: number) => {
  await vi.waitFor(async () => expect((await world.eventsOf(id)).filter(isEnd)).toHaveLength(turns), PATIENTLY)
  return wordsOf(world, id)
}

/** How something that was set aside stands now. */
export const stateOf = async ({ client }: World, { decisionId }: BotAside): Promise<Decision['aside']> =>
  (await client().request('decision.list', {})).find(({ id }) => id === decisionId)?.aside

/** A task whose agent wanted this line, which stands on the list now. */
export const aside = async (world: World, name: string, line: string) => {
  const made = await world.task(name, `run ${line}`)
  await world.has(name, 'finished')
  return { ...made, row: await rowOf(world, line.split(' — ')[0] ?? '') }
}
