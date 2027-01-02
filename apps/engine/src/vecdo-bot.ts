import { createHash, randomUUID } from 'node:crypto'
import {
  type Account,
  awayWords,
  BOT_DEFAULTS,
  type BotAction,
  type BotAway,
  type BotBoard,
  type BotGoal,
  type BotMemoryChanged,
  type BotNote,
  type BotSettings,
  type BotTask,
  type Change,
  type Chat,
  type ChatEvent,
  computerSays,
  type Decision,
  FAMILY_NAMES,
  type Holding,
  handedEverythingSubject,
  holdingOf,
  isHeld,
  isPaused,
  lasted,
  leftNow,
  looksAround,
  type Manages,
  MOST_HANDED_MS,
  notAnswered,
  type Params,
  type Project,
  RESUME_ALL,
  RequestError,
  type Result,
  type Resumed,
  type TaskState,
  type Turn,
  type TurnEvent,
  troubleCount,
  troubleWords,
  type VecdoBot as VecdoBotState,
  type Woke,
  type Workspace,
  wokeLine,
} from '@vecdo/protocol'
import {
  type Answered,
  type AsksLeft,
  asksSinceBack,
  asksText,
  dropLeft,
  forgetLog,
  handedBack,
  leftIn,
  noteAsks,
  openAsks,
} from './asks.ts'
import { type Authority, isScript, triedBefore } from './authority.ts'
import { BotAfter, JUST_MERGED_MS } from './bot-after.ts'
import { BotGoals, type GoalsKnown, STEP_LETTERS } from './bot-goals.ts'
import { BotMemories } from './bot-memory.ts'
import { BotNotes, type NoteEdit, noteNamed, type OfTurn } from './bot-notes.ts'
import { BotRounds, byTask, type OpenThing, openText } from './bot-rounds.ts'
import { BotWaits, waitsText, waitWords } from './bot-waits.ts'
import type { Cards } from './cards.ts'
import type { Computer } from './computer.ts'
import { ENDED_THERE, STOPPED_THERE } from './enough-words.ts'
import type { GitHub } from './github.ts'
import { cameWords } from './goal-stands.ts'
import { isHere, lastAway } from './here.ts'
import { type BotRules, ownerRepliedTo } from './instructions.ts'
import { type LeftSteps, stepsForBot } from './left-steps.ts'
import type { LetDo } from './let-do.ts'
import { inOneForm } from './letters.ts'
import { isUnderWay, type Main, type Member, mainOf, managesOf, membersOf, notWoken } from './managing.ts'
import { withoutSecrets } from './masking.ts'
import { orderNow } from './order.ts'
import type { Pauses } from './pauses.ts'
import { PullMoves } from './pull-moves.ts'
import { loginName, type Named, namedIn, namedShort, namedText } from './references.ts'
import type { Runner } from './runner.ts'
import type { Skills } from './skills.ts'
import { stoodOf } from './stands-words.ts'
import type { KnownGoal, KnownPull, OfPhone, Store, Wake } from './store.ts'
import { BOT, type Round, ToAndFro } from './to-and-fro.ts'
import {
  authorityText,
  BOT_LIMITS,
  boardText,
  clock,
  commandText,
  cutTo,
  dayStart,
  fitRules,
  fitting,
  hasOpenSteps,
  isOpenStep,
  lacksReason,
  makeBoard,
  marksText,
  personTime,
  placesSaid,
  readTodo,
  saysSomething,
  todoText,
  tokensOf,
} from './vecdo-bot-board.ts'
import { computerLine } from './vecdo-bot-computer.ts'
import { addedShort } from './vecdo-bot-files.ts'
import { count, inLine, shortId, upperFirst } from './vecdo-bot-lines.ts'
import { type BotPulls, isPast, pullWake } from './vecdo-bot-pulls.ts'
import {
  atWorkForBot,
  botOpensAgainAt,
  botRules,
  botSettings,
  botWorker,
  lendable,
  taskModelOf,
  workerName,
  workingForBot,
} from './vecdo-bot-rules.ts'
import {
  answeringText,
  BOT_WAKE_STATUS,
  botInstructions,
  handedText,
  heldNote,
  NOBODY_WRITES,
  pausedNote,
  ROUND_NOTE,
  stateText,
  untrusted,
} from './vecdo-bot-words.ts'
import { type BotWakes, botRow, isOfAgent, type Looked, type Ready, type Wakes } from './wakes.ts'
import { whileAway } from './while-away.ts'
import { isTheirs } from './whose-goals.ts'
import { isOwners, mayAsk, phoneOf } from './whose-words.ts'
import type { Left } from './work-left.ts'
import type { Workspaces } from './workspaces.ts'

// Vecdo Bot, as the owner decided on 2026-12-19: one chat of This computer that leads tasks in every project and
// changes no code itself. It is off until the user turns it on. It does not loop: the engine wakes it on what happened,
// through the wake queue (wakes.ts), and now and then while work is open, each time in a new session that reads what
// the engine made from its database (vecdo-bot-board.ts). Nothing limits how often it is woken, as the owner
// decided on 2026-12-23. Its brakes, how many agents work at once and how many tasks it starts a day, are counted from
// what is written down before it happens (`bot_log`), so they hold when the engine ends in the middle or the clock
// jumps, and only the user changes them. An agent that only waits does not count as one that works (bot-places.ts). One
// button stops it and pauses everything that it started.

const HOUR_MS = 60 * 60_000

/** How long Vecdo Bot waits for what. Shorter in tests. */
export interface BotDelays {
  /** How often it looks at the clock, and after how long without a look the computer must have slept. */
  tickMs: number
  sleptMs: number
  /** For how long nothing ran, before the bot is told about it. A lid that was closed for a minute is nothing to tell. */
  awayMs: number
  /** How often it looks at the open work by itself, when nothing happened, and at what was left open (bot-rounds.ts). */
  heartbeatMs: number
  /** How long the bot is not woken for what was left open while this computer is too busy or too hot for more. */
  crowdedMs: number
  /** For how long nothing has moved in a task that works, before the bot looks at it. */
  stuckMs: number
  /** How long something of its own kinds gathers with the rest, and how long it waits for a login or a new day. */
  soonMs: number
  laterMs: number
  /** How often the engine asks GitHub about the pull requests of its tasks. */
  pullsMs: number
  /** How long changes of the board gather before clients are told. */
  boardMs: number
  /** How long a wake-up waits until it is known how the computer is, and for how long that is new enough to be told. */
  measureMs: number
  measuredMs: number
}

const DELAYS: BotDelays = {
  ...{ tickMs: 30_000, sleptMs: 90_000, awayMs: 10 * 60_000, heartbeatMs: 30 * 60_000, stuckMs: 20 * 60_000 },
  ...{ soonMs: 5_000, laterMs: 5 * 60_000, pullsMs: 5 * 60_000, boardMs: 1_000 },
  ...{ crowdedMs: 60 * 60_000, measureMs: 1_500, measuredMs: 60_000 },
}

/** How often a tick writes down that the engine runs, so that it knows later for how long it did not. */
const SEEN_MS = 5 * 60_000
/** What it did is kept this long. */
const LOG_MS = 90 * 24 * HOUR_MS
/** How long the engine can prove that the user wrote a message, a day longer than their words stand (in-their-place.ts). */
const WORDS_MS = 8 * 24 * HOUR_MS
/** What it needs of the gate that its answers go through (authority.ts). */
type GateHere = Pick<
  Authority,
  'isAnswering' | 'switched' | 'release' | 'tick' | 'isBusy' | 'learned' | 'reads' | 'filesOf' | 'shows'
>

/** How old what a login has left may be, before its CLI is asked again for a new task. */
const FRESH_MS = 5 * 60_000
/** The bot asks for it itself before it begins, but not again so soon when nobody could say it. */
const ASKS_AGAIN_MS = 10 * 60_000
/** Whether so many more are more than the user allows. Where they chose no number, nothing is. */
const isOver = ({ used, of }: { used: number; of: number | null }, more: number): boolean =>
  of !== null && used + more > of
/** When a task failed this often in a row, who starts it again is told so. It holds nothing back (`failsNote`). */
export const FAILS_TOLD = 2

/** Something that the bot can do something about, said to it as the result of its tool. */
export class BotRefused extends Error {}

/** At most this many of its turns are looked at for the last words of the owner and of the bot. */
const SAID_TURNS = 40
/** One of them: what stands of it before the bot, and whether words of the owner and of the bot are in it. */
interface Said {
  turnId: string
  byOwner: boolean
  byBot: boolean
  part: string
}

/** What the last words say of a message that its turn left without an answer, with the number by which it answers that. */
const leftOf = (id: string, waits: ReadonlySet<string>): string[] =>
  waits.has(id) ? [`message ${shortId(id)}, not answered yet`] : []

/** Words of more than one line in what the bot reads again. */
const indented = (text: string) => text.replace(/\r\n?|\n/g, '\n  ')

type Refused = ReturnType<Store['getBot']>['refused']

export class VecdoBot implements BotWakes {
  readonly notes: BotNotes
  /** The same entry by entry, as the user reads and changes them. */
  readonly memories: BotMemories
  /** New tasks that are being made, which the log does not count yet. */
  #startingTasks = 0
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #runner: Runner
  /** Who of its tasks works now, and the places of agents that are being started, of which the database has no chat yet. */
  readonly #places: Runner['botPlaces']
  readonly #pauses: Pauses
  readonly #skills: Pick<Skills, 'list'>
  readonly #rules: () => BotRules
  readonly #pulls: BotPulls
  readonly #looked: (now: number) => Promise<void>
  readonly #stateOf: (chat: Chat) => TaskState | undefined
  readonly #stateBy: (chat: Chat, pull: KnownPull) => TaskState | undefined
  readonly #left: (chat: Chat, pulls: readonly KnownPull[]) => Left | null
  /** How the goals of its todo list go on (bot-goals.ts). */
  readonly #goals: BotGoals
  readonly #computer: Pick<Computer, 'looks' | 'now' | 'recent'>
  readonly #rounds: BotRounds
  /** What became of the merges and releases of its tasks (bot-after.ts), and what it waits for (bot-waits.ts). */
  readonly #after: BotAfter
  readonly #waits: BotWaits
  /** What waited while its tasks were held goes on: limits that reset, the Decider, and the wake queue. */
  readonly #released: () => void
  readonly #delays: BotDelays
  readonly #now: () => number
  #wakes: Wakes | null = null
  #letDo: Pick<LetDo, 'tick'> | null = null
  #gate: GateHere | null = null
  #cards: Pick<Cards, 'tool' | 'tick' | 'endAll' | 'told'> | null = null
  #steps: Pick<LeftSteps, 'open'> | null = null
  #timer: NodeJS.Timeout | null = null
  #telling: NodeJS.Timeout | null = null
  /** The last state that clients were told, without its time, so that they are told only what changed. */
  #told = ''
  /** Whether the list of the user has something, also of tasks of their own: told also while the bot has no chat. */
  #lists = false
  #last = 0
  #lookedAtPulls = 0
  /** When it looked last for what was left open, when the bot was told of it last, and since when that waits for room. */
  #lookedAround = 0
  #wentAround = 0
  #crowdedSince: number | null = null
  /** What the turn of the bot tells it of that. It counts as told once its agent has read it. */
  #tellsOpen: { turnId: string; things: OpenThing[] } | null = null
  /** The todo list and its goals as they were when a turn began, so that no step counts that the bot wrote in it. */
  #todoAt: { turnId: string; todo: string; goals: readonly KnownGoal[] } | null = null
  /** Since when the computer is awake, so that a task is not taken for stuck because all of it slept. */
  #awakeSince = 0
  /** When it was last stopped, or everything paused: its goals do not stand still because of that. */
  #heldAt = 0
  /** Who writes to whom, so that it is told when tasks write to each other on and on. */
  readonly #toAndFro = new ToAndFro()
  /** The wake-up that is due waited for the look at the computer already. */
  #measured = false
  /** The messages of the user in the turn that runs now which came from a terminal while an app of theirs is known. */
  #switching: Promise<unknown> = Promise.resolve()
  #closed = false
  /** When the bot asked last what its logins have left before it begins, and whether it still does. */
  #freshened = Number.NEGATIVE_INFINITY
  #freshening = false

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    runner: Runner
    pauses: Pauses
    skills: Pick<Skills, 'list'>
    /** The folder of all notes of Vecdo. */
    notes: string
    /** What the user wrote down for agents, as it is now. */
    rules: () => BotRules
    pulls: BotPulls
    /** What the engine does with what GitHub said, after each look, like settling what a task asked (settled-asks.ts). */
    looked?: ((now: number) => Promise<void>) | undefined
    /** How the task of a chat stands, by which it is on the board (task-states.ts). */
    stateOf?: ((chat: Chat) => TaskState | undefined) | undefined
    /** The same by one of its pull requests, for what waits for that one. */
    stateBy: (chat: Chat, pull: KnownPull) => TaskState | undefined
    /** What of the work of a task did not go in, once its pull requests are over (work-left.ts). */
    left: (chat: Chat, pulls: readonly KnownPull[]) => Left | null
    /** What it only reads there of merges, releases and what it waits for. */
    github: Pick<GitHub, 'pullRequestOf' | 'ci' | 'commitOf' | 'releases'>
    /** Whether Vecdo goes on with a task by itself, or still finds out (going-on.ts). */
    goesOn: (chatId: string) => boolean
    computer: Pick<Computer, 'looks' | 'now' | 'recent'>
    released: () => void
    delays?: Partial<BotDelays> | undefined
    now?: (() => number) | undefined
  }) {
    this.#now = parts.now ?? Date.now
    this.notes = new BotNotes(parts.notes, parts.store, () => this.#now())
    this.memories = new BotMemories(parts.store, this.notes, () => this.#now())
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#runner = parts.runner
    this.#places = parts.runner.botPlaces
    this.#pauses = parts.pauses
    this.#skills = parts.skills
    this.#rules = parts.rules
    this.#pulls = parts.pulls
    this.#looked = parts.looked ?? (async () => {})
    this.#stateOf = parts.stateOf ?? (() => undefined)
    this.#stateBy = parts.stateBy
    this.#left = parts.left
    this.#goals = new BotGoals(parts.store)
    this.#rounds = new BotRounds(parts.store, () => {
      const moves = new PullMoves(parts.store, this.#pulls.known(), this.#now())
      const how = { moves, stateOf: this.#stateOf, left: this.#left }
      return { pulls: this.pulls(), goesOn: parts.goesOn, ...how, todo: this.notes.todo }
    })
    const { store, github } = parts
    this.#after = new BotAfter({
      ...{ store, github },
      tells: ({ id, kind, chatId, what }) =>
        this.#wake(kind, id, chatId, { trouble: what }, this.#now() + this.#delays.soonMs),
    })
    this.#waits = new BotWaits({
      ...{ store, github },
      tells: (wait, what) => {
        const { id, why, steps = [] } = wait
        const { chatId } = this.#store.getBot()
        const dueAt = this.#now() + this.#delays.soonMs
        this.#goals.came(steps, cameWords(wait, what, this.#now()), this.#now())
        if (chatId) this.#wake('bot.waited', `waited:${id}`, chatId, { waited: { what, why } }, dueAt)
      },
    })
    this.#computer = parts.computer
    this.#released = parts.released
    this.#delays = { ...DELAYS, ...parts.delays }
  }

  useWakes(wakes: Wakes): void {
    this.#wakes = wakes
  }

  /** What the user let tasks do from their list (let-do.ts). */
  useLetDo(letDo: Pick<LetDo, 'tick'>): void {
    this.#letDo = letDo
  }

  /** The gate that its answers go through (authority.ts), which hears when they end. */
  useGate(gate: GateHere): void {
    this.#gate = gate
  }

  /** The cards that it prepares for the user (cards.ts), which end when it is turned off. */
  useCards(cards: Pick<Cards, 'tool' | 'tick' | 'endAll' | 'told'>): void {
    this.#cards = cards
  }

  /** What was left out and shown to the user in its chat, to which they may say yes (left-steps.ts). */
  useSteps(steps: Pick<LeftSteps, 'open'>): void {
    this.#steps = steps
  }

  /** When the engine has started, before the wake queue does. */
  begin(): void {
    const now = this.#now()
    this.#last = now
    this.#awakeSince = now
    forgetLog(this.#store, now - LOG_MS)
    this.notes.tidy()
    this.#store.forgetWords(now - WORDS_MS)
    this.#store.onChange((change) => this.#heardChange(change))
    this.#lists = this.#store.listAside(1).length > 0
    this.#store.onDecision(({ aside }) => {
      if (!aside) return
      this.#lists = true
      this.#touch()
    })
    const { chatId, seenAt, stopped } = this.#store.getBot()
    // An engine before 2026-12-23 stopped it itself when it was woken often. What the user stopped stays stopped.
    if (stopped?.by === 'vecdo') this.#store.changeBot({ stopped: null })
    this.#goals.begin(this.notes.todo, this.#goalsKnown(now), now)
    if (chatId && this.#isOn()) {
      if (seenAt !== null && now - seenAt >= this.#delays.awayMs + SEEN_MS) {
        this.#nothingRan(seenAt, now, 'off')
        this.#away(seenAt, now, 'off')
      }
      const last = this.#store.findChat(chatId)?.lastTurn
      if (last?.status === 'interrupted') this.#cutOff(last.id)
      this.#store.changeBot({ seenAt: now })
    }
    this.#timer = setInterval(() => this.tick(), this.#delays.tickMs)
    this.#timer.unref()
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
    if (this.#telling) clearTimeout(this.#telling)
    this.#after.close()
    this.#waits.close()
    if (this.#store.getBot().chatId && this.#isOn()) this.#store.changeBot({ seenAt: this.#now() })
  }

  // ---- What clients see and do ----

  /** Whether a chat is the one of Vecdo Bot. */
  is(chatId: string): boolean {
    return this.#store.getBot().chatId === chatId
  }

  /** Whether Vecdo Bot leads the task of a chat. */
  leads(chatId: string): boolean {
    return this.#store.ledByBot(chatId)
  }

  get(): VecdoBotState {
    const { vecdoBot = BOT_DEFAULTS } = this.#store.getSettings()
    const { chatId, workspaceId, stopped, halted } = this.#store.getBot()
    const now = this.#now()
    const place = workspaceId ? this.#store.findWorkspace(workspaceId) : undefined
    const worker = botWorker(this.#store, { now })
    const next = botWorker(this.#store, { byUser: true, now })
    const brakes = this.#brakes(vecdoBot, now)
    const problem = vecdoBot.on && 'problem' in worker ? worker.problem : null
    const { time, told } = this.#store.getAway()
    const paused = (stopped?.chatIds ?? []).filter((id) => this.#store.findChat(id)?.lastTurn?.status === 'paused')
    const { todo } = this.notes
    const waits = this.#waits.list().map(({ id, since, for: what, why }) => {
      return { id, since, why, ...('at' in what ? { at: what.at, what: null } : { at: null, what: waitWords(what) }) }
    })
    const pulls = this.#pulls.list(dayStart(now), this.#hearsOf())
    const board = makeBoard(this.#store, { pulls, brakes, todo, waits, stateOf: this.#stateOf }, now)
    const tasks = [...board.goals.flatMap(({ steps }) => steps.flatMap(({ task }) => task ?? [])), ...listed(board)]
    return {
      on: vecdoBot.on,
      projectId: place?.projectId ?? null,
      workspaceId: place ? workspaceId : null,
      chatId: place ? chatId : null,
      stopped: stopped && {
        ...{ at: stopped.at, by: stopped.by, tasks: paused.length },
        kept: paused.reduce((sum, id) => sum + this.#store.heldDecisions(id).length, 0),
        events: chatId ? this.#store.listWakes({ chatId, status: ['waiting'] }).length : 0,
      },
      answering: this.#gate?.isAnswering() ?? false,
      halted,
      everything: this.#store.handedEverything(now),
      order: orderNow(this.#store, now)?.at ?? null,
      // While that lasts, by own-merges.ts.
      merges: true,
      worksOn: 'problem' in worker ? null : { accountId: worker.account.id, model: worker.model },
      next: 'problem' in next ? null : { accountId: next.account.id, model: next.model, effort: next.effort },
      instead: insteadWords(worker, next),
      problem,
      board: { ...board, goals: this.#goals.board(todo, tasks, this.#goalsKnown(now, brakes), now) },
      ...(this.#gate ? { learned: this.#gate.learned.get() } : {}),
      away: time && { from: time.from, to: time.to, back: time.here?.back ?? null },
      told,
      goalNews: this.#store.getGoals()?.news ?? null,
      notes: this.notes.mark,
    }
  }

  /** What only the engine that runs knows of its goals. */
  #goalsKnown(now: number, brakes = this.#brakes(botSettings(this.#store.getSettings()), now)): GoalsKnown {
    const { chatId, stopped } = this.#store.getBot()
    const { all } = this.#store.getPause()
    const held = !this.#isOn()
      ? { what: 'Vecdo Bot is turned off', at: null }
      : stopped
        ? { what: 'You stopped Vecdo Bot, until you resume it', at: stopped.at }
        : all !== null
          ? { what: 'You paused everything, until you resume it', at: all }
          : null
    const problem = held ? null : this.#noLogin(now)
    const status = chatId ? this.#store.findChat(chatId)?.status : undefined
    const isWoken = () => chatId !== null && this.#store.listWakes({ chatId, status: ['waiting'] }).length > 0
    return {
      ...{ pulls: this.#pulls.known(), askedAt: (id) => this.#pulls.askedAt(id), brakes, held, stateOf: this.#stateOf },
      ...{ stands: (turnId) => this.#stands(turnId, now), waitsToCheck: (id) => this.#runner.waitsToCheck(id) },
      ...{ stateBy: this.#stateBy, left: this.#left },
      problem:
        problem === null
          ? null
          : { what: 'Vecdo Bot has no account to work on', until: botOpensAgainAt(this.#store, now) },
      // Without a login it stays woken and does nothing.
      busy: status === 'running' || status === 'waiting' || (problem === null && isWoken()),
      awakeSince: this.#awake(now),
      ...{ stuckMs: this.#delays.stuckMs, tellStuckMs: this.#delays.stuckMs + this.#delays.heartbeatMs },
    }
  }

  /**
   * Since when the computer is awake and the user lets it go on. Something may change right after a sleep, before the clock
   * itself is looked at. What was written down of it while the clock was ahead counts from the first look after it was put
   * right.
   */
  #awake(now: number): number {
    this.#awakeSince = this.#wokeAt(now)
    this.#heldAt = Math.min(this.#heldAt, now)
    return Math.max(this.#awakeSince, this.#heldAt)
  }

  #wokeAt = (now: number): number => (now - this.#last > this.#delays.sleptMs ? now : Math.min(this.#awakeSince, now))

  /**
   * Its goals for the bot itself. While it looks at them nobody else is told that nothing goes on there, but it has to hear
   * that, so that it goes on or says why before the user is called. Nor does it begin anew with each sleep of the computer
   * and each start of the engine, or it would be woken for the same thing after every one of them. `goals`: those of its
   * board, which have the task of a step also when the board lists it no more, like one that was over yesterday.
   */
  #goalsForBot(goals: readonly BotGoal[] = []): BotGoal[] {
    const now = this.#now()
    const tasks = goals.flatMap(({ steps }) => steps.flatMap(({ task }) => task ?? []))
    return this.#goals.board(this.notes.todo, tasks, { ...this.#goalsKnown(now), busy: false, awakeSince: 0 }, now)
  }

  /** The chats whose tasks were put away: a step of its list may still name one, which no list of the board has. */
  #putAway(): string[] {
    const away = new Set(this.#store.listWorkspaces().flatMap(({ id, archivedAt }) => (archivedAt === null ? [] : id)))
    return this.#store.listChats().flatMap(({ id, workspaceId }) => (away.has(workspaceId) ? id : []))
  }

  /**
   * Says in its chat what is new in its goals: that steps are done, that nothing goes on any more, and what came out of
   * one. Not while it works, when it is about to change them, and only what was written down as told before.
   */
  #followGoals(now: number): void {
    const { chatId } = this.#store.getBot()
    const chat = chatId ? this.#store.findChat(chatId) : undefined
    if (!chat?.lastTurn || !this.#isOn() || chat.status === 'running' || chat.status === 'waiting') return
    try {
      const wroteAt = () => this.#store.ownerWords(chat.id, 1).at(-1)?.at ?? null
      const { say, ask } = this.#goals.follow(this.notes.todo, this.#goalsKnown(now), now, wroteAt)
      for (const event of say) if (event.type === 'goal' && this.#say(event)) this.#log('goal', event.text)
      if (ask.length > 0) void this.#pulls.look(ask, now).then(() => this.#touch())
    } catch (error) {
      // What it says never holds up what it does.
      console.error('Vecdo could not say how the goals of Vecdo Bot go on', error)
    }
  }

  /**
   * What happened while everything was handed over, counted now: of when the user was away last, where their app says when
   * they are there (here.ts). `null`: there is nothing that they have not seen.
   */
  away(): BotAway | null {
    const now = this.#now()
    const here = this.#store.getAway().time?.here
    const last = here && lastAway(here, now)
    return this.#whileAway(now, last?.from, last?.to)?.away ?? null
  }

  /** The user does something in an app. Clients hear of it only when they came back. */
  userIsHere(): Record<string, never> {
    const { time } = this.#store.getAway()
    if (!time) return {}
    const { chatId } = this.#store.getBot()
    const before = Math.max(time.from, chatId ? this.#store.lastWordAt(chatId) : 0)
    const here = isHere(time.here, this.#now(), before)
    this.#store.changeAway({ time: { ...time, here } })
    if (here.back !== time.here?.back) this.#touch()
    return {}
  }

  #whileAway(now: number, since?: number, until?: number): ReturnType<typeof whileAway> {
    const pulls = { pulls: this.#pulls.known(), pullsOf: (id: string) => this.#pulls.of(id) }
    const known = { ...pulls, stateOf: this.#stateOf, left: this.#left, problem: this.#noLogin(now) }
    return whileAway(this.#store, known, now, since, until)
  }

  /** Why it has no login to work on by itself, `null` while it has one. */
  #noLogin(now: number): string | null {
    const worker = botWorker(this.#store, { now })
    return 'problem' in worker ? worker.problem : null
  }

  /** "Got it": the user has seen what happened until then. Asked again it does nothing, nor for a time that is seen. */
  awaySeen({ to }: Params<'bot.awaySeen'>): VecdoBotState {
    const { time } = this.#store.getAway()
    const seen = Math.min(to, this.#now())
    if (!time || seen <= time.from) return this.get()
    const isOver = time.to !== null && seen >= time.to
    const rest = { ...time, from: seen, since: seen, off: time.off.filter((one) => one.to > seen) }
    this.#store.changeAway({ time: isOver ? null : rest })
    this.#touch()
    return this.get()
  }

  /** What the task of a chat asks the user now, which "Drop" takes away: the check is told of just that. */
  leftIn(chatId: string): AsksLeft | null {
    const chat = this.#store.findChat(chatId)
    return chat ? leftIn(this.#store, chat, this.#now()) : null
  }

  /**
   * "Drop" on the list of what tasks asked and the user has not answered, as they saw it there at that time (asks.ts).
   * Asked again it does nothing.
   */
  dropLeft({ chatId, at }: Params<'bot.dropLeft'>): VecdoBotState {
    const chat = this.#store.findChat(chatId)
    if (chat && !dropLeft(this.#store, chat, at, this.#now()))
      throw new RequestError('invalid', 'Its task asks you something else by now. Look at it again.')
    this.#touch()
    return this.get()
  }

  /** The user hands over what they allowed again and again, which their app signed (learned.ts). */
  handOver(params: Params<'bot.handOver'>): VecdoBotState {
    this.#gate?.learned.handOver(params)
    return this.get()
  }

  /** The user is asked again, or goes on being asked. */
  takeBack(params: Params<'bot.takeBack'>): VecdoBotState {
    this.#gate?.learned.takeBack(params)
    return this.get()
  }

  /** Turns it on or off. One request after the other, so that two of them never make two chats. */
  switch(params: Params<'bot.switch'>): Promise<VecdoBotState> {
    const switching = this.#switching.then(() => (params.on ? this.#turnOn(params) : this.#turnOff()))
    this.#switching = switching.catch(() => {})
    return switching
  }

  async #turnOn({ projectId, workspaceId, chatId, answers }: Params<'bot.switch'>): Promise<VecdoBotState> {
    const known = this.#store.getBot()
    const place = known.workspaceId ? this.#store.findWorkspace(known.workspaceId) : undefined
    if (place && place.archivedAt !== null) await this.#workspaces.restore(place.id)
    if (!place || !known.chatId || !this.#store.findChat(known.chatId)) {
      const project = await this.#workspaces.computer(projectId)
      // Before it is made, so that the store knows whose it is: nobody used This computer now.
      this.#store.changeBot({ workspaceId, chatId: null })
      const workspace = await this.#workspaces.create({ id: workspaceId, projectId: project.id, name: 'Vecdo Bot' })
      const chat = this.#store.createChat({ id: chatId, workspaceId: workspace.id, title: 'Vecdo Bot' }, null, true)
      this.#store.changeBot({ chatId: chat.id, workspaceId: workspace.id, stopped: null, lookedAt: null, saw: null })
    }
    const now = this.#now()
    if (!this.#isOn()) {
      this.#store.changeBot({ stopped: null, seenAt: now, lookedAt: now })
      this.#store.switchBot(true, answers)
      this.#log('on', 'You turned it on.')
      if (answers !== undefined) this.answersSwitched(answers)
      // What still waits for a main chat whose tasks it manages again goes to it.
      this.#settle()
      // The questions of its tasks that wait now, which it was not told: what waited in its queue was dropped when it was
      // turned off, and while it was off nobody was told of them. One that it was told of is not told twice.
      const led = new Set(this.#led())
      for (const { id, chatId: asking, turnId } of this.#store.listDecisions({ status: 'waiting' })) {
        if (!led.has(asking)) continue
        const { leadChatId } = this.#store.getWorkspace(this.#store.getChat(asking).workspaceId)
        const row = leadChatId === this.#store.getBot().chatId ? `asks:${id}` : botRow(`asks:${id}`)
        this.#wake('task.asks', row, asking, { turnId, decisionId: id }, now + this.#delays.soonMs, true)
      }
    } else if (answers !== undefined && answers !== this.#store.botRow().answers) {
      this.#store.switchBot(true, answers)
      this.answersSwitched(answers)
    }
    this.#awakeSince = now
    return this.get()
  }

  /** Nothing wakes it any more, and what it does now ends. Its tasks work on, as tasks of the user. */
  async #turnOff(): Promise<VecdoBotState> {
    // By its row: the word of the device that turns it off counts before this runs (`devices.ts`), so it no longer
    // counts as on here, and a row that says on without such a word is put right too.
    if (!this.#store.botRow().on) return this.get()
    this.#store.switchBot(false)
    // What the user lent it is theirs again, also when they turn it on later, and so is everything that they handed over
    // at once: the most that it can have never comes back with a switch that does not say it.
    for (const id of this.#store.lentLogins().keys()) this.#store.setLent(id, null)
    const everything = this.#store.handedEverything(this.#now())
    this.#givesBack(() => this.#endForUser(this.#now()))
    this.#log('off', everything ? 'You turned it off, and took everything back with that.' : 'You turned it off.')
    this.#gate?.release()
    this.#cards?.endAll('Vecdo Bot was turned off.')
    const { chatId } = this.#store.getBot()
    if (chatId) {
      // The main chats hear again of their tasks: of what still waits for the bot, before that is dropped, and of what
      // only the bot was told of. Those that it led only with everything are no longer among the ones that it manages.
      if (everything) this.#settle()
      for (const main of this.#managed()) this.#handsOver(main)
      const waiting = this.#store.listWakes({ chatId, status: ['waiting'] })
      const dropped = { status: 'dropped' as const, reason: 'Vecdo Bot was turned off.', endedAt: this.#now() }
      this.#store.changeWakes(
        waiting.map(({ id }) => id),
        dropped,
      )
      const last = this.#store.findChat(chatId)?.lastTurn
      if (last?.status === 'running') await this.#runner.stop(last.id, 'user')
    }
    // Its stop ends with it: what it paused stays paused, and the user goes on with each task themselves. Nor does it hear
    // of room for what it wanted once, when it is on again one day.
    this.#store.changeBot({ stopped: null, refused: {} })
    return this.get()
  }

  /** The user let it answer the questions of its tasks, or took that away, which counts at once. */
  answersSwitched(answers: boolean): void {
    this.catchUp()
    // With everything handed over they are not asked, because it answers. Who takes that away wants to be asked again.
    if (!answers && this.#store.handedEverything(this.#now())) {
      this.#givesBack(() => this.#endForUser(this.#now()))
      const text = 'You took the answering away, so everything that you handed over is yours again, and asks you again.'
      this.#log('ended', text)
      this.#sayOfAll('ended', text)
      this.#settle()
    }
    this.#gate?.switched(answers)
    this.#touch()
  }

  /** The one button: it is not woken, and all that it started pauses at a safe point. */
  stop({ id }: Params<'bot.stop'>): VecdoBotState {
    const { chatId, stopped } = this.#store.getBot()
    if (!chatId || !this.#isOn()) throw new RequestError('invalid', 'Vecdo Bot is off')
    // The same request again, like of a client whose connection broke, also when the bot goes on by now.
    if (this.#store.didBot(id)) return this.get()
    // Pressed while its resume is still at work, this one counts: what has gone on pauses again, and the rest stays.
    const before = stopped?.by === 'user' ? stopped.chatIds : []
    if (stopped?.by === 'user' && this.#resuming === 0) return this.get()
    this.#stops++
    const { pausing } = this.#store.getPause()
    // What the user is pausing themselves stays theirs, also when the bot goes on.
    // With those that wait for their turn to go on by themselves.
    const soon = this.#led().filter((id) => this.#store.findChat(id)?.lined)
    const now = [...this.#working(), ...soon].filter((id) => pausing[id]?.by !== 'user')
    const chatIds = [...new Set([...before, ...now])]
    // Written down before anything stops: from here on nothing of it starts, whatever comes first.
    this.#store.changeBot({ stopped: { at: this.#now(), by: 'user', chatIds } })
    this.#log('stopped', `You stopped it and ${count(chatIds.length, 'task')}.`, null, id)
    this.#gate?.release()
    const own = this.#store.findChat(chatId)?.lastTurn
    // It only has tools of Vecdo, so nothing half done is left when its turn just ends.
    if (own?.status === 'running') void this.#runner.stop(own.id, 'user').catch(() => {})
    this.#pauses.start({ id, chatIds }, true)
    return this.get()
  }

  /** It goes on, with the tasks that its stop paused, and is told once what happened meanwhile. */
  async resume({ id, keys, offline }: Params<'bot.resume'>): Promise<Result<'bot.resume'>> {
    const { chatId, stopped } = this.#store.getBot()
    if (!chatId || !this.#isOn()) throw new RequestError('invalid', 'Vecdo Bot is off')
    const nothing = { resumed: [], offline: false, keys: [], failed: [], pause: this.#pauses.state() }
    if (this.#store.didBot(id)) return { bot: this.get(), resumed: nothing }
    const chatIds = stopped?.chatIds.filter((one) => this.#store.findChat(one)) ?? []
    const asked = { id, chatIds, ...(keys === undefined ? {} : { keys }), ...(offline ? { offline } : {}) }
    // After "Pause all" too, only its own stop ends here: its tasks go on when the user resumes everything.
    const everything = this.#store.getPause().all !== null
    const stops = this.#stops
    this.#resuming++
    // Nobody chose the accounts for this one by one: one that the user paused since is not gone on with.
    const resumed = await (everything
      ? Promise.resolve({ ...nothing, failed: this.#waitForAll(chatIds) })
      : this.#pauses.resume(asked, { chosen: false })
    ).finally(() => this.#resuming--)
    if (!stopped || resumed.offline || (resumed.keys.length > 0 && keys === undefined)) {
      return { bot: this.get(), resumed }
    }
    // The user stopped it once more meanwhile, and that counts.
    if (this.#stops !== stops) return { bot: this.get(), resumed }
    const now = this.#now()
    this.#store.changeBot({ stopped: null, lookedAt: now })
    this.#awakeSince = now
    this.#log('resumed', `You resumed it and ${count(resumed.resumed.length, 'task')}.`, null, id)
    const about = { chatId, turnId: '', away: { from: stopped.at, to: now, why: 'off' as const } }
    const wake = { id: `resumed:${stopped.at}`, chatId, kind: 'bot.resumed', about, dueAt: now + this.#delays.soonMs }
    this.#store.addWake(wake)
    this.#released()
    return { bot: this.get(), resumed }
  }

  /** How often the user has stopped it since the engine began, and how many requests to resume it are at work. */
  #stops = 0
  #resuming = 0

  /** Its paused tasks, which "Pause all" still holds after its own stop has ended. */
  #waitForAll(chatIds: readonly string[]): Resumed['failed'] {
    return chatIds.flatMap((chatId) => {
      const chat = this.#store.findChat(chatId)
      if (chat?.status !== 'paused') return []
      return [
        { chatId, title: chat.title, reason: 'all', why: `Everything is paused. It goes on with "${RESUME_ALL}".` },
      ]
    })
  }

  /**
   * "Hand to Vecdo Bot", until a time or until the user takes it back. Asked again with another time, only that changes.
   * After a time it is theirs, also in a project that the bot leads, unless they handed that over after it.
   */
  hand({ workspaceId, to, until = null }: Params<'bot.hand'>): Workspace {
    const workspace = this.#store.getWorkspace(workspaceId)
    const { workspaceId: own } = this.#store.getBot()
    const botId = this.#known()
    if (workspaceId === own) throw new RequestError('invalid', 'This is Vecdo Bot itself')
    if (!to) return this.#takeBack(workspace, botId)
    this.#mayBeHanded(until)
    if (workspace.archivedAt !== null) throw new RequestError('invalid', `"${workspace.name}" is archived`)
    // One that the bot started is its own already, without an end.
    if (workspace.leadChatId === botId) return workspace
    const { handedAt, handedUntil = null, keptAt = null } = workspace
    if (handedAt && handedUntil === until && keptAt === until) return workspace
    const chat = this.#store.listChats(workspaceId).at(-1)
    this.#log('handed', `You handed over "${inLine(workspace.name, 80)}"${untilWords(until)}.`, chat?.id)
    const now = this.#now()
    const since = this.#store.handedSince('task', workspaceId, now)
    const handed = this.#store.setHanded(workspaceId, since ?? now, until)
    if (since !== null) return handed
    this.#settle()
    // Somebody who hands over one task often hands over more, so it waits a little and is told of them together.
    if (chat) this.#wake('task.handed', `handed:${workspaceId}:${now}`, chat.id, {}, now + 6 * this.#delays.soonMs)
    return handed
  }

  /** "Take back from Vecdo Bot": the task is the user's again, now, whatever made it the bot's. */
  #takeBack(workspace: Workspace, botId: string): Workspace {
    if (!this.#store.handedOver(this.#now()).has(workspace.id)) return workspace
    this.#log('taken', `You took back "${inLine(workspace.name, 80)}".`)
    this.#givesBack(() => this.#release([workspace], botId))
    return this.#store.getWorkspace(workspace.id)
  }

  /**
   * Ends all that makes tasks the bot's. One that was handed over goes back to its own main chat, which it never left.
   * One that the bot would still lead, with its project or with its main chat, the user keeps from now on.
   */
  #release(tasks: Workspace[], botId: string): void {
    for (const { id, handedAt, leadChatId } of tasks) {
      if (handedAt) this.#store.setHanded(id, null)
      if (leadChatId === botId) this.#store.setLead(id, null)
    }
    const now = this.#now()
    const still = this.#store.handedOver(now)
    // The oldest first: what it split off is the user's with it, and needs no word of its own.
    for (const { id } of tasks) {
      if (!still.has(id) || !this.#store.handedOver(now).has(id)) continue
      this.#store.setKept(id, now)
      this.#store.keepOfEverything(id, true)
    }
    this.#settle()
    // What it looked at there is the user's again, now.
    this.#gate?.tick()
  }

  /**
   * The same for a whole project, with the tasks that begin in it later. Handed over anew, it is all of them, also those
   * that the user had kept there. Taken back, it is none, also of those that the bot started or that came one by one.
   */
  handProject({ projectId, to, until = null }: Params<'bot.handProject'>): Project {
    const project = this.#store.getProject(projectId)
    const botId = this.#known()
    if (project.computer) {
      throw new RequestError('invalid', `${project.name} is handed over task by task, not as a whole`)
    }
    const name = inLine(project.name, 80)
    const now = this.#now()
    const tasks = this.#store.listWorkspaces(projectId)
    if (!to) {
      const led = this.#store.handedOver(now)
      const its = tasks.filter(({ id }) => led.has(id))
      if (!this.#store.leadsProject(project) && its.length === 0) return project
      this.#log('taken', `You took back the project "${name}", with all its tasks.`)
      return this.#givesBack(() => {
        const taken = project.handedAt ? this.#store.setProjectHanded(projectId, null) : project
        this.#store.keepOfEverything(projectId, true)
        this.#release(its, botId)
        return taken
      })
    }
    this.#mayBeHanded(until)
    if (project.handedAt && (project.handedUntil ?? null) === until) return project
    this.#log('handed', `You handed over the project "${name}"${untilWords(until)}.`)
    const since = this.#store.handedSince('project', projectId, now)
    const handed = this.#store.setProjectHanded(projectId, since ?? now, until)
    if (since !== null) return handed
    for (const { id, keptAt } of tasks) {
      if (keptAt) this.#store.setKept(id, null)
      this.#store.keepOfEverything(id, false)
    }
    this.#settle()
    this.#wake('bot.project', `project:${projectId}:${now}`, botId, { projectId }, now + 6 * this.#delays.soonMs)
    return handed
  }

  /**
   * "Hand over everything, and stop asking me", as the owner chose on 2026-12-24: every project but This computer, with
   * what begins there later, until a time or until they take it back. What they had handed over one by one stays so, and
   * goes on when this is over. "Take everything back" ends all of it, but what the bot started itself. The apps hear of it
   * before the answer, so that none of them says for a moment that it is not so.
   */
  handEverything(asked: Params<'bot.handEverything'>): VecdoBotState {
    this.#handEverything(asked)
    this.#tell()
    return this.get()
  }

  #handEverything({ to, until = null }: Params<'bot.handEverything'>): void {
    const botId = this.#known()
    const now = this.#now()
    // For a request that hands over the server does it, before the new signature takes the place of the old one.
    if (!to) this.catchUp()
    // By its row, whose signature is that of this request already, see `Store.handedSince`.
    const { everything: before } = this.#store.getBot()
    if (!to) {
      const projects = this.#store.handedProjects(now)
      const tasks = this.#store.listWorkspaces().filter(({ handedAt }) => handedAt)
      if (!before && projects.length + tasks.length === 0) return
      this.#log('taken', 'You took everything back.')
      this.#givesBack(() => {
        this.#endForUser(now)
        for (const { id } of projects) this.#store.setProjectHanded(id, null)
        for (const { id } of tasks) this.#store.setHanded(id, null)
      })
      this.#settle()
      // What it looked at there is the user's again, now.
      this.#gate?.tick()
      return
    }
    this.#mayBeHanded(until)
    if (before && before.until === until) return
    // Its card begins anew with a new time. What the one before still told, and they never put away, stays in the chat.
    const { time } = this.#store.getAway()
    if (!before && time?.unsaid) this.#saySummary(time.unsaid)
    this.#log('handed', `You handed over everything${untilWords(until)}, and are not asked meanwhile.`)
    this.#store.setEverything({ at: before?.at ?? now, until, kept: before?.kept ?? [] })
    if (before) return
    this.#settle()
    // They want all of it to go on, also when it had stopped itself before.
    if (this.#store.getBot().halted) this.#gate?.switched(true)
    this.#wake('bot.everything', `everything:${now}`, botId, {}, now + this.#delays.soonMs)
    // What waits in those tasks waits for them no more.
    this.#gate?.tick()
  }

  /** The chat of the bot, once the user has turned it on. */
  #known(): string {
    const { chatId, workspaceId } = this.#store.getBot()
    if (!chatId || !workspaceId) throw new RequestError('invalid', 'Turn on Vecdo Bot in Settings first')
    return chatId
  }

  /** Throws when nothing can be handed over now, or not until then. */
  #mayBeHanded(until: number | null): void {
    if (!this.#isOn()) throw new RequestError('invalid', 'Vecdo Bot is off. Turn it on in Settings first.')
    if (until === null) return
    const now = this.#now()
    if (until <= now) throw new RequestError('invalid', 'That time is over already. Choose a later one.')
    if (until - now > MOST_HANDED_MS + DRIFT_MS)
      throw new RequestError('invalid', 'At most seven days, or until you take it back.')
  }

  /** "Use it until 08:00", and "Take back": one login also below what is kept for the user, until its limit resets. */
  lend({ accountId, until }: Params<'bot.lend'>): VecdoBotState {
    const account = this.#store.getAccount(accountId)
    const now = this.#now()
    const lent = this.#store.lentLogins(now).get(accountId)
    if (until === null) {
      this.#store.setLent(accountId, null, now)
      if (lent) this.#log('unlent', `You took back what is kept for you on ${loginName(account)}.`)
      return this.get()
    }
    if (lent === until) return this.get()
    if (!this.#isOn()) throw new RequestError('invalid', 'Vecdo Bot is off. Turn it on in Settings first.')
    // By what the engine knows now, whatever the card showed: never longer than until the limit resets.
    const offer = lendable(account, taskModelOf(this.#store, account), botRules(this.#store, now), now)
    if ('why' in offer)
      throw new RequestError('invalid', `${loginName(account)} ${offer.why}, so there is nothing to lend`)
    if (until <= now || Math.abs(until - offer.until) > DRIFT_MS) {
      throw new RequestError('invalid', 'Its limit resets at another time by now. Look at the card again.')
    }
    this.#store.setLent(accountId, until, now)
    this.#log('lent', `You lent it all of ${loginName(account)} until ${personTime(until)}.`)
    const { chatId } = this.#store.getBot()
    if (chatId) this.#wake('bot.lent', `lent:${accountId}:${now}`, chatId, {}, now + this.#delays.soonMs)
    return this.get()
  }

  /** The user says who manages the tasks of a main chat that the bot leads (managing.ts). What they chose stands. */
  manage({ workspaceId, who }: Params<'bot.manage'>): Workspace {
    const workspace = this.#store.getWorkspace(workspaceId)
    const chat = this.#store.listChats(workspaceId).at(-1)
    if (!chat || !this.leads(chat.id)) throw new RequestError('invalid', 'Vecdo Bot does not lead this task')
    if (mainOf(this.#store, workspace))
      throw new RequestError('invalid', 'This is a task of a main chat, where you say who manages its tasks')
    const main = { chat, workspace }
    const { manager } = workspace
    if (manager?.by === 'user' && manager.who === who) return workspace
    const why = who === 'main' ? notWoken(this.#store, main) : null
    if (why) throw new RequestError('invalid', `This chat cannot manage its tasks: ${why}`)
    const name = `"${inLine(workspace.name, 80)}"`
    const words = who === 'bot' ? `You let it manage the tasks of ${name}.` : `You let ${name} manage its own tasks.`
    this.#log('manage', words, chat.id)
    const changed = managesOf(this.#store, main) !== who
    const now = this.#now()
    const managed = this.#managedBy(main, { who, by: 'user', at: now })
    // It looks at them once, also when nothing happens there.
    if (changed && who === 'bot')
      this.#wake('task.managed', `managed:${workspaceId}:${now}`, chat.id, {}, now + this.#delays.soonMs)
    return managed
  }

  /** The bot takes over the tasks of a main chat, or gives them back, and the main chat is told why. */
  manageTasks(main: Main, who: Manages, why: string): string {
    const { chat, workspace } = main
    const name = `"${inLine(workspace.name, 80)}"`
    this.mayAct()
    if (membersOf(this.#store, chat.id).length === 0) throw new BotRefused(`${name} has no tasks of its own.`)
    if (workspace.archivedAt !== null) throw new BotRefused(`${name} is archived.`)
    const now = managesOf(this.#store, main)
    if (now === who) return who === 'bot' ? `You manage the tasks of ${name} already.` : `${name} does that already.`
    if (workspace.manager?.by === 'user')
      throw new BotRefused(`The owner chose who manages the tasks of ${name}, and only they change it.`)
    const cannot = who === 'main' ? notWoken(this.#store, main) : null
    if (cannot) throw new BotRefused(`${name} cannot manage its tasks: ${cannot}. So you do.`)
    if (chat.status === 'paused' || this.#store.held(chat.id)) throw new BotRefused(pausedNote(name))
    this.#log(
      'manage',
      `${who === 'bot' ? `Took over the tasks of ${name}` : `Gave ${name} its tasks back`}: ${why}`,
      chat.id,
    )
    this.#managedBy(main, { who, by: 'bot', at: this.#now() }, why)
    return who === 'bot'
      ? `You manage the tasks of ${name} now: you are told of each at once, and it is not woken for them. Vecdo told it.`
      : `${name} manages its tasks again, and hears how each stands. Vecdo told it.`
  }

  /** Writes down who manages the tasks of a main chat, says it there, and passes on what waited for the other one. */
  #managedBy(main: Main, manager: NonNullable<Workspace['manager']>, why = ''): Workspace {
    const { workspace } = main
    const before = managesOf(this.#store, main)
    const since = workspace.manager?.who === 'bot' ? workspace.manager.at : null
    const managed = this.#store.setManager(workspace.id, manager)
    if (before === manager.who) return managed
    this.tellMain(
      main,
      `${
        manager.who === 'bot'
          ? 'Vecdo Bot manages the tasks of this chat directly now: it is told of each, and this chat is not woken for them.'
          : 'This chat manages its own tasks again: it is told of each, and Vecdo Bot only when nobody solves something.'
      }${manager.by === 'user' ? ' You chose it.' : why && ` Vecdo Bot: ${why}`}`,
    )
    this.#handsOver(main, manager.who === 'main' ? since : null)
    return managed
  }

  /** What waits about the tasks of a main chat goes to who is told of them now. */
  #handsOver({ chat, workspace }: Main, since = workspace.manager?.at ?? null): void {
    const tasks = membersOf(this.#store, chat.id).map((member) => member.chat.id)
    this.#wakes?.passOn(tasks, since)
  }

  /**
   * The main chats whose tasks it manages itself, because someone chose it. Also while it is off, when it leads nothing:
   * the word of the user that turns it off counts before anything is passed on.
   */
  #managed(): Main[] {
    const led = this.#store.handedOver(this.#now())
    return this.#store.listWorkspaces().flatMap((workspace) => {
      if (workspace.manager?.who !== 'bot' || !led.has(workspace.id)) return []
      const chat = this.#store.listChats(workspace.id).at(-1)
      return chat ? [{ chat, workspace }] : []
    })
  }

  /**
   * The user handed something over or took it back, its time is over, or the bot is turned on. Where it managed the tasks
   * of a main chat, what waits about those that it leads goes to it. The main chat hears of those that are the user's,
   * also what only the bot was told of. Of a main chat that it no longer leads nobody has chosen anything any more.
   */
  #settle(): void {
    const led = this.#store.handedOver(this.#now())
    for (const workspace of this.#store.listWorkspaces()) {
      const { id, manager } = workspace
      if (!manager) continue
      const chat = this.#store.listChats(id).at(-1)
      if (!led.has(id)) this.#store.setManager(id, null)
      if (!chat || manager.who !== 'bot') continue
      const isBots = ({ workspace: task }: Member) => led.has(id) && led.has(task.id)
      const members = membersOf(this.#store, chat.id)
      const chatsOf = (some: Member[]) => some.map((member) => member.chat.id)
      this.#wakes?.passOn(chatsOf(members.filter(isBots)), null)
      this.#wakes?.passOn(chatsOf(members.filter((member) => !isBots(member))), manager.at)
    }
  }

  /** A line of Vecdo in a main chat about what the bot did with its tasks. */
  tellMain({ chat }: Main, text: string): void {
    if (chat.lastTurn) this.#runner.notice(chat.lastTurn.id, text)
  }

  log(limit = 100, some: Omit<Params<'bot.log'>, 'limit'> = {}): BotAction[] {
    return this.#store.listBotLog(limit, some)
  }

  /** The user changes a note of the bot, which it reads at its next turn. */
  writeNote({ name, text }: Params<'bot.note'>): BotNote[] {
    this.changes(() => {
      this.notes.write(name, text)
      return []
    })
    return this.notes.list()
  }

  /** The user changes its notes, or their orders for it (bot-memory.ts). `change` gives the ids that take it back. */
  changes(change: () => string[]): BotMemoryChanged {
    const { todo } = this.notes
    const ids = change()
    if (this.notes.todo !== todo) this.#goals.wrote(this.notes.todo, this.#now(), { user: true })
    this.#touch()
    return { memory: this.memories.all(), ids }
  }

  /**
   * The user writes to Vecdo Bot. It answers at once, on the login that the engine chooses, by what the user set for it
   * (`BotSettings.worksOn`): the login and model of the message are not looked at, so that a client never makes it work
   * with another model or with a key. What happened meanwhile and was not told yet comes along, and so does what the
   * user chose from the lists of "@" and "/" (references.ts). `phone`: the phone that they wrote it on.
   */
  say(params: Omit<Params<'turn.start'>, 'accountId' | 'model'>, phone: OfPhone | null = null): Turn {
    const { chatId } = params
    const known = this.#store.findTurn(params.id) ?? this.#store.findMessage(chatId, params.id)
    if (known) return known
    if (!this.#isOn())
      throw new RequestError('invalid', 'Vecdo Bot is off. Turn it on in Settings › Vecdo Bot to write to it.')
    const last = this.#store.getChat(chatId).lastTurn
    const named = namedText(this.#named(params))
    const start = (work: Params<'turn.start'>, note: string) =>
      this.#runner.start(work, 'user', note, [], null, true, null, [], undefined, phone)
    if (last?.status === 'running') {
      const { accountId, model } = last
      return start({ ...params, accountId, model }, named)
    }
    const worker = botWorker(this.#store, { byUser: true, now: this.#now() })
    if ('problem' in worker) throw new RequestError('invalid', worker.problem)
    // While the user holds it, it only answers: what happened is told when it goes on. So no words of tasks come with
    // their message either, which could make it doubtful that they themselves asked for something (vecdo-bot-owner.ts).
    const waiting = isHeld(this.holding()) ? [] : (this.#wakes?.ready(chatId) ?? [])
    // What was left open is for a turn of its own, after the one that answers them.
    const ready = waiting.filter(({ news }) => news.kind !== 'bot.round')
    const { account, model, effort } = worker
    this.#store.changeBot({ lookedAt: this.#now() })
    const said = this.#untrusted(ready)
    const turn = start(
      { ...params, accountId: account.id, model, effort },
      // The runner puts the files of the message and then its words after it.
      this.#state(params.id, ready, account, named, said.text),
    )
    this.#tellInstead(turn, last, worker)
    this.#begins(turn.id, said)
    const told = { status: 'sent' as const, turnId: turn.id, endedAt: this.#now() }
    this.#store.changeWakes(
      ready.map(({ wake }) => wake.id),
      told,
    )
    return turn
  }

  /**
   * Says in the chat that a turn works on something else than the user chose for the bot, and why. Once, where that
   * begins: not again while the turns after it stay there.
   */
  #tellInstead(
    turn: Turn | undefined,
    before: Turn | null,
    worker: Exclude<ReturnType<typeof botWorker>, { problem: string }>,
  ) {
    const same = before?.accountId === worker.account.id && before.model === worker.model
    if (!turn || !worker.instead || same) return
    this.#store.append(turn, {
      type: 'notice',
      text: `${worker.instead} So this works on ${workerName(worker)}. Your choice stays, and counts again when it can.`,
    })
  }

  /** What the user chose from the lists in a message of theirs. */
  #named(message: Parameters<typeof namedIn>[0]): Named[] {
    return namedIn(message, { store: this.#store, skills: this.#skills, stateOf: this.#stateOf })
  }

  // ---- What the engine asks ----

  /** What the agent of the bot is told before its turn. The same each time, but for the rules of the user. */
  instructions(): string {
    const unasked = this.#store.handedEverything(this.#now()) !== null && this.isAwake() && !this.#store.held()
    const cards = Boolean(this.#cards?.tool)
    const rules = this.#rules()
    return botInstructions({
      ...{ ...rules, ...fitRules(rules.projects), orders: this.notes.orders },
      ...{ answers: this.#gate?.isAnswering() ?? false, unasked, cards },
    })
  }

  isAnswering(chatId: string): boolean {
    return this.#gate?.isAnswering(chatId) ?? false
  }

  /** Whether Vecdo may wake it now. */
  isAwake(): boolean {
    return this.#isOn() && this.#store.getBot().stopped === null
  }

  /** Every event the engine has stored, before the wake queue hears it. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (this.#closed) return
    if (!this.is(chatId)) return
    if (this.#tellsOpen?.turnId === turnId && isOfAgent(event)) {
      this.#rounds.told(this.#tellsOpen.things, this.#now())
      this.#tellsOpen = null
    }
    const ended = event.type === 'turn.finished' || event.type === 'turn.failed' || event.type === 'turn.stopped'
    if (ended) {
      // While nothing works, it looks once at the steps that are open, and then not again at the same ones.
      const looked = this.#store.listWakes({ turnId }).some(({ kind }) => kind === 'bot.heartbeat')
      const idle = looked && this.#working().length === 0
      this.#store.changeBot({ lookedAt: this.#now(), saw: this.#fingerprint(idle) })
    }
    // Cut off in the middle: it looks again at what it was doing, once for each turn. After an error that no try could
    // get over, it does so only for a limit, because then another login or the reset helps.
    if (event.type === 'turn.paused' || (event.type === 'turn.failed' && event.reason === 'limit'))
      this.#cutOff(turnId, event.type === 'turn.failed' ? this.#delays.laterMs : this.#delays.soonMs)
  }

  #cutOff(turnId: string, inMs = this.#delays.soonMs): void {
    const { chatId } = this.#store.getBot()
    if (!chatId || !this.#isOn()) return
    const about = { chatId, turnId }
    this.#store.addWake({ id: `cut:${turnId}`, chatId, kind: 'bot.cut', about, dueAt: this.#now() + inMs })
    this.#wakes?.plan(chatId)
  }

  /** What is so now of a row of its own kinds, see `Wakes`. `null`: one that the queue itself knows. */
  look(wake: Wake, now: number): Looked | null {
    const { chatId, turnId, away, pull, decisionId, round } = wake.about
    // The engine answers it by a rule of the user, and only checks it first: the bot is told when that did not let it go.
    if (wake.kind === 'task.asks' && decisionId && this.#gate?.isBusy(decisionId)) return { later: true }
    // It read every question that waited when its last turn began, so it may have prepared this one before it was told.
    const asked = wake.kind === 'task.asks' && decisionId ? this.#store.findDecision(decisionId) : undefined
    if (asked && triedBefore(asked)) return { gone: 'Vecdo Bot has left it to the user already.' }
    if (wake.kind === 'bot.lent') {
      const lent = [...this.#store.lentLogins(now)].map(
        ([id, until]) => `${loginName(this.#store.getAccount(id))} until ${clock(until)}`,
      )
      if (lent.length === 0) return { gone: 'It was taken back.' }
      const detail = lent.join(', ')
      return { ready: { kind: wake.kind, name: '', chatId, workspaceId: '', branch: '', detail, said: null } }
    }
    if (wake.kind === 'bot.project') {
      const project = this.#store.handedProjects(now).find(({ id }) => id === wake.about.projectId)
      if (!project) return { gone: 'It was taken back, or its time is over.' }
      const { name, handedUntil = null } = project
      const detail = `${count(this.#ledIn(project.id).length, 'task')} now, ${endWords(handedUntil)}`
      return { ready: { kind: wake.kind, name, chatId, workspaceId: '', branch: '', detail, said: null } }
    }
    if (wake.kind === 'bot.everything') {
      const everything = this.#store.handedEverything(now)
      if (!everything) return { gone: 'It was taken back, or its time is over.' }
      const detail = `${this.#ledNow()} now, ${endWords(everything.until)}`
      return { ready: { kind: wake.kind, name: '', chatId, workspaceId: '', branch: '', detail, said: null } }
    }
    if (wake.kind === 'bot.card') {
      const detail = wake.about.cardId ? this.#store.findCard(wake.about.cardId)?.tells : null
      if (!detail) return { gone: 'There is nothing to tell of this card.' }
      return { ready: { kind: wake.kind, name: '', chatId, workspaceId: '', branch: '', detail, said: null } }
    }
    if (wake.kind === 'bot.round' && (!this.#looksAround() || this.#rounds.due(now).things.length === 0))
      return { gone: 'Nothing is open any more that it was not told, or it does not look around by itself.' }
    if (wake.kind === 'bot.place') {
      if (!this.#mayAskAgain(chatId)) return { gone: 'Its task was put away, stopped or taken back.' }
      if (this.#roomFor(chatId) <= 0) {
        this.#noteRefused(chatId, { agents: 1, room: 0 })
        return { gone: 'As many agents work again as the user allows.' }
      }
      const name = this.is(chatId) ? '' : this.#nameOf(chatId)
      return { ready: { kind: wake.kind, name, chatId, workspaceId: '', branch: '', detail: null, said: null } }
    }
    if (wake.kind === 'bot.waited') {
      const { what: detail, why: note } = wake.about.waited ?? { what: '', why: '' }
      return { ready: { kind: wake.kind, name: '', chatId, workspaceId: '', branch: '', detail, said: null, note } }
    }
    if (wake.kind.startsWith('bot.')) {
      const detail = away ? `${clock(away.from)} – ${clock(away.to)}` : null
      return { ready: { kind: wake.kind, name: '', chatId, workspaceId: '', branch: '', detail, said: null } }
    }
    const chat = this.#store.findChat(chatId)
    const task = chat && this.#store.getWorkspace(chat.workspaceId)
    // What became of a merge or a release counts also when its task was put away since.
    const isAfter = wake.kind === 'main.red' || wake.kind === 'release.red'
    if (!chat || !task || (task.archivedAt !== null && !isAfter)) return { gone: 'Its task is gone or put away.' }
    // Taken back by the user since: it is told nothing more of it.
    if (task.archivedAt === null && !this.leads(chatId)) return { gone: 'Vecdo Bot does not lead it any more.' }
    if (isAfter && !this.#looksAround()) return { gone: 'It does not look around by itself.' }
    const ready = (detail: string | null, note?: string) => ({
      ready: {
        ...{ kind: wake.kind, name: task.name, chatId, workspaceId: task.id, branch: task.branch },
        ...{ detail, said: null, ...(note ? { note } : {}) },
      },
    })
    if (wake.kind === 'task.handed' || wake.kind === 'task.managed') return ready(null)
    if (isAfter) return ready(wake.about.trouble ?? null)
    // Where the user stopped the work, nothing that is left is news (enough.ts). That they ended it for good is, once, where
    // the bot goes on with something else after it.
    const isEnded = this.#store.isAtRest(chatId)
    if (isEnded ? !(wake.kind === 'task.finished' && this.#goesOnWithout(chat, task)) : this.#store.isStopped(chatId))
      return { gone: isEnded ? ENDED_THERE : STOPPED_THERE }
    if (wake.kind === 'task.left') {
      const asked = this.#store.withoutAsking(chatId) && chat.status === 'running' ? openAsks(this.#store, chat) : null
      const isSo = asked !== null && wake.id.endsWith(`left:${turnId}:${asked.at}`)
      return isSo ? ready(null) : { gone: 'It was answered, its task went on, or the user is asked again.' }
    }
    // The end of a main chat whose tasks still go on: it is woken for them and ends again. The bot is told once, then.
    if (
      wake.kind === 'task.finished' &&
      chat.lastTurn?.id === turnId &&
      isUnderWay(this.#store, { chat, workspace: task })
    )
      return { later: true, inMs: this.#delays.laterMs }
    if (wake.kind === 'task.stuck') {
      const stands = chat.lastTurn?.id === turnId && chat.status === 'running' && this.#standstill(turnId, now)
      return stands === wake.id ? ready(null) : { gone: 'It moved.' }
    }
    if (wake.kind === 'task.round') {
      // Not whether one of them works now: a main chat rests until it is woken with the end of the task that it wrote to.
      if (!round || round.chatIds.some((id) => (this.#store.userWroteTo(id) ?? 0) > wake.createdAt))
        return { gone: 'The user wrote there since.' }
      return ready(this.#roundWords(round), `${this.#roundWords(round, true)}. ${ROUND_NOTE}`)
    }
    if (wake.kind === 'pull.red' || wake.kind === 'pull.green') {
      if (pull && isPast(wake.id, pull.url, this.#pulls.of(task.id))) return { gone: 'It stands otherwise by now.' }
      return ready(pull ? `#${pull.number} ${pull.url}` : null)
    }
    return null
  }

  /**
   * Wakes the bot once for all that waits, when a login of it may work. `null` when it was woken, else in how many
   * milliseconds to look again.
   */
  tell(chatId: string, ready: Ready[]): number | null {
    const now = this.#now()
    if (!this.isAwake()) return this.#delays.laterMs
    if (this.#asksFirst(now)) return this.#delays.soonMs
    const worker = botWorker(this.#store, { now })
    if ('problem' in worker) {
      // What waits for its answer is the user's meanwhile.
      this.#gate?.tick()
      this.#touch()
      return this.#delays.laterMs
    }
    if (this.#measures()) return this.#delays.measureMs
    const { account, model, effort } = worker
    const before = this.#store.getChat(chatId).lastTurn
    const turnId = randomUUID()
    const round = ready.some(({ news }) => news.kind === 'bot.round') ? this.#rounds.due(now) : null
    const tasks = [
      ...ready
        .filter(({ news }) => !news.kind.startsWith('bot.'))
        .map(({ news: { kind, workspaceId, chatId: id, name, detail } }) => {
          return { kind, workspaceId, chatId: id, name, detail }
        }),
      ...byTask(round?.things ?? []).map(({ chatId: id, workspaceId, name, things }) => {
        // For the owner themselves, who reads it in the chat.
        const detail = things.map(({ what }) => what.replaceAll('the owner', 'you')).join('; ')
        return { kind: 'task.open', workspaceId, chatId: id, name, detail }
      }),
    ]
    const away = ready.find(({ wake }) => wake.kind === 'bot.away')?.wake.about.away
    const projects = ready.flatMap(({ news }) => (news.kind === 'bot.project' ? [news.name] : []))
    const everything = ready.some(({ news }) => news.kind === 'bot.everything')
    const waited = ready.flatMap(({ news }) => (news.kind === 'bot.waited' && news.detail ? [news.detail] : []))
    const heartbeat = tasks.length + waited.length + projects.length === 0 && !away && !everything
    const woke: Woke = {
      tasks,
      ...(waited.length > 0 ? { waited } : {}),
      ...(away ? { away: { ...away, ...this.#meanwhile(away) } } : {}),
      ...(projects.length > 0 ? { projects } : {}),
      ...(everything ? { everything } : {}),
      ...(heartbeat ? { heartbeat } : {}),
    }
    // Written down before the turn, so that it counts whatever becomes of it.
    this.#log('wake', wakeWords(ready, woke))
    this.#store.changeBot({ lookedAt: now })
    const rows = ready.map(({ wake }) => wake.id)
    this.#store.changeWakes(rows, { turnId })
    const said = this.#untrusted(ready, round?.things)
    this.#begins(turnId, said)
    this.#tellsOpen = round && { turnId, things: round.things }
    try {
      this.#runner.start(
        {
          id: turnId,
          chatId,
          accountId: account.id,
          model,
          effort,
          text: newsText(ready, this.#meanwhileOf(away), round),
        },
        'vecdo',
        // What happened comes last, as the words of this turn, which the chat keeps.
        this.#state(turnId, [], account, NOBODY_WRITES, said.text),
        [],
        woke,
      )
    } catch (error) {
      console.error('Vecdo could not wake Vecdo Bot', error)
      this.#store.changeWakes(rows, { turnId: null })
      return this.#delays.laterMs
    }
    this.#tellInstead(this.#store.findTurn(turnId), before, worker)
    this.#store.changeWakes(rows, { status: 'sent', endedAt: now })
    if (round) this.#wentAround = now
    return null
  }

  /**
   * Whether the wake-up waits a moment until it is known how the computer is. Once: when that is not known then, like on
   * a computer that is too busy to say it, it goes on without.
   */
  #measures(): boolean {
    const known = !this.#computer.looks || this.#computer.recent(this.#delays.measuredMs) !== null
    this.#measured = !known && !this.#measured
    if (this.#measured) this.#computer.now().catch(() => {})
    return this.#measured
  }

  // ---- Its brakes ----

  get #ownChat(): string {
    return this.#store.getBot().chatId ?? ''
  }

  /**
   * A place for the agents of new work, taken at once so that two calls never take the same one. Throws what is in the
   * way. Give it back with what it returns, once the database has the work or it did not start. `chatId`: who starts it,
   * the bot itself or a main chat that it leads.
   */
  reserve(agents: number, tasks: number, chatId = this.#ownChat): () => void {
    this.mayStart(agents, tasks, chatId)
    const leave = this.#places.reserve(agents)
    const more = agents > 0 ? (this.#refused[chatId]?.agents ?? 0) - agents : 0
    const room = this.#room()
    // Where the user took the number away since, there is room for all of it, which is news too.
    if (more > 0) this.#noteRefused(chatId, { agents: more, room: Number.isFinite(room) ? Math.max(0, room) : 0 })
    else if (agents > 0) this.#noteRefused(chatId, null)
    this.#startingTasks += tasks
    let open = true
    return () => {
      if (!open) return
      open = false
      leave()
      this.#startingTasks -= tasks
    }
  }

  /** Throws when so much new work cannot start now, with which brake holds. */
  mayStart(agents: number, tasks: number, chatId = this.#ownChat): void {
    this.mayAct()
    const settings = botSettings(this.#store.getSettings())
    const brakes = this.#brakes(settings, this.#now())
    const room = Math.max(0, this.#room())
    if (agents > room) {
      this.#noteRefused(chatId, { agents: Math.max(agents, this.#refused[chatId]?.agents ?? 0), room })
      const { used, of } = brakes.agents
      const waits = this.#waiting(brakes)
      // It tells the owner what stands here, who sees on the Board how many work.
      const now = waits === 0 ? `${used} agents work now` : `${used} agents have a place: ${placesSaid(used, waits)}`
      const what =
        room > 0 ? `There is room for ${room} more, not for ${agents}. Start ${room} and put the rest` : 'Put it'
      throw new BotRefused(
        `${now}, and the owner allows ${of} at once. One that only waits does not count, but while its tests run. ${what} into the todo list: you are woken when there is room for one more.`,
      )
    }
    if (tasks > 0 && isOver(brakes.tasks, tasks)) {
      throw new BotRefused(
        `${brakes.tasks.used} tasks were started today, and the owner allows ${brakes.tasks.of} a day. Put it into the todo list for tomorrow, or write to a task that is there.`,
      )
    }
  }

  /**
   * How many more agents may begin by the number that the user chose. Who has worked before and needs a place again comes
   * before a new one, and since they may choose a smaller number at any time, it can be less than none.
   */
  #room(): number {
    const { agents } = botSettings(this.#store.getSettings())
    if (agents === null) return Number.POSITIVE_INFINITY
    return agents - atWorkForBot(this.#store).length - this.#places.reserved
  }

  /**
   * For how many more there is room when a chat that was refused them goes on. A main chat that rests meanwhile needs a
   * place itself: without that one it would be woken by its own end, and refused again, for ever.
   */
  #roomFor(chatId: string): number {
    const counts = this.is(chatId) || atWorkForBot(this.#store).some(({ id }) => id === chatId)
    return this.#room() - (counts ? 0 : 1)
  }

  get #refused(): Refused {
    return this.#store.getBot().refused
  }

  /** What a chat was refused and the bot is to hear of, `null` for nothing. In the database, so that no restart forgets it. */
  #noteRefused(chatId: string, refused: Refused[string] | null): void {
    const { [chatId]: before, ...others } = this.#refused
    if (refused || before) this.#store.changeBot({ refused: refused ? { ...others, [chatId]: refused } : others })
  }

  /** Whether a chat that was refused new agents may still start some: it was not put away, stopped or taken back since. */
  #mayAskAgain(chatId: string): boolean {
    if (this.is(chatId)) return true
    const chat = this.#store.findChat(chatId)
    const isThere = chat !== undefined && this.#store.getWorkspace(chat.workspaceId).archivedAt === null
    return isThere && this.leads(chatId) && !this.#store.isStopped(chatId)
  }

  /** Whether it looks around by itself, which the user can turn off (`BotSettings.looksAround`). */
  #looksAround(): boolean {
    return looksAround(botSettings(this.#store.getSettings()))
  }

  /** All that is open in its tasks, as `list_open` shows it. */
  open(): OpenThing[] {
    return this.#rounds.open(this.#now())
  }

  /** What it waits for (bot-waits.ts), for its tool. */
  get waits(): Pick<BotWaits, 'list' | 'add' | 'drop' | 'back'> {
    return this.#waits
  }

  /**
   * Whether something of the bot goes on without a task in which the user ended the work: another step of the same goal is
   * open, or the other tasks of a main chat that it manages.
   */
  #goesOnWithout(chat: Chat, workspace: Workspace): boolean {
    const main = mainOf(this.#store, workspace)
    if (main && managesOf(this.#store, main) === 'bot' && !this.#store.isStopped(main.chat.id)) return true
    const stopped = this.#store.chatsStopped()
    const goals = readTodo(this.notes.todo).filter(({ steps }) =>
      steps.some(({ task }) => task !== null && chat.id.startsWith(task)),
    )
    return goals.some(({ steps }) => steps.some((step) => isOpenStep(step, stopped)))
  }

  /** Whether something of its todo list is still to be done, but for what the user stopped themselves. */
  #hasOpenSteps(): boolean {
    return hasOpenSteps(this.notes.todo, this.#store.chatsStopped())
  }

  /** The pull requests of what it leads and of its goals, for what it waits for. The engine knows those of all tasks. */
  pulls(): KnownPull[] {
    const tasks = this.#hearsOf()
    return this.#pulls.known().list.filter(({ workspaceId }) => tasks.has(workspaceId))
  }

  /** The tasks of whose pull requests it hears, by their workspaces: those that it leads, and those of its goals. */
  #hearsOf(): Set<string> {
    return this.#store.placesOf(new Set([...this.#store.ledChats(), ...this.#goals.chats()]))
  }

  /**
   * The step of its todo list that some words name: one that is open, and that stood there before this turn began, so
   * that nothing which it reads now makes a step of its own, under a goal of the user. `null`: there is none.
   */
  stepBefore(turnId: string, words: string): string | null {
    const same = (text: string) => inLine(inOneForm(text), 400).toLowerCase()
    const wanted = same(words)
    const { todo, goals } = this.#todoAt?.turnId === turnId ? this.#todoAt : { todo: '', goals: [] }
    const stopped = this.#store.chatsStopped()
    const steps = readTodo(todo).flatMap(({ title, steps: written }) =>
      written.filter(
        (step) =>
          isOpenStep(step, stopped) && isTheirs(this.#store, goals, title, { text: step.unmarked, plain: step.plain }),
      ),
    )
    const isIt = (text: string) =>
      same(text) === wanted || (wanted.length >= STEP_LETTERS && same(text).startsWith(wanted))
    return steps.find(({ text, plain }) => isIt(text) || isIt(plain))?.plain ?? null
  }

  /** It has looked at these, and nothing is to be done there. What it names that is not open is given back. */
  putAway(ids: string[], why: string): { away: OpenThing[]; unknown: string[] } {
    const away: OpenThing[] = []
    const unknown: string[] = []
    for (const id of ids) {
      const thing = this.#rounds.putAway(id, this.#now())
      if (!thing) unknown.push(id)
      else {
        away.push(thing)
        this.#log('putAway', `Left "${inLine(thing.name, 80)}" as it is, which ${thing.what}: ${why}`, thing.chatId)
      }
    }
    return { away, unknown }
  }

  /** Throws while the bot may do nothing to tasks, because the user stopped it or turned it off. */
  mayAct(): void {
    if (!this.#isOn()) throw new BotRefused('The owner has turned Vecdo Bot off.')
    const holding = this.holding()
    if (isHeld(holding)) throw new BotRefused(heldNote(holding))
  }

  /** What holds it and its tasks now, as the app shows it too: "Pause all", the stop of the user, or both. */
  holding(): Holding {
    return holdingOf(this.#store.getPause(), this.#store.getBot())
  }

  /**
   * What the bot or a task hears when it starts one again that failed several times in a row. No number of failures holds
   * it back, as the owner asked on 2026-12-26, but the same once more would most often fail in the same way. `''`: it
   * did not.
   */
  failsNote(chatId: string): string {
    const { workspaceId } = this.#store.getChat(chatId)
    const turns = this.#store.listTurns(workspaceId).filter((turn) => turn.chatId === chatId)
    const fails = turns.length - 1 - turns.findLastIndex(({ status }) => status !== 'failed')
    if (fails < FAILS_TOLD) return ''
    return ` It failed ${fails} times in a row before this. When it fails again, find out why first, with read_task, and change what it is told, its account or its model. Tell the owner when only they can solve it.`
  }

  /**
   * One task wrote to another, or the bot did (`from: null`). No message is held back by how many there were, as the
   * owner decided on 2026-12-26. When they go round and round, or one writes on and on, the bot is told, which looks and
   * decides (to-and-fro.ts): it is woken, or where it wrote itself, this returns what it hears of it at once.
   */
  wrote(from: string | null, to: string): string {
    const now = this.#now()
    const { chatId: botId } = this.#store.getBot()
    const wroteTo = (id: string) => this.#store.userWroteTo(id === BOT ? (botId ?? id) : id)
    const round = this.#toAndFro.wrote(from ?? BOT, to, now, wroteTo)
    // Of a task that the user leads it is not told, but where one of its own is in it.
    const chatId = round && [from ?? to, ...round.chatIds].find((id) => this.leads(id))
    if (!round || !chatId) return ''
    this.#log('round', `${this.#roundWords(round)}. Nothing was held back.`, chatId)
    if (from !== null) {
      this.#wake('task.round', `round:${randomUUID()}`, chatId, { round }, now + this.#delays.soonMs)
      return ''
    }
    return ` You wrote to it ${count(round.times, 'time')} since the owner last wrote to one of you. Nothing is held back for that. When it does not get on, do not write the same again: change the plan, or tell the owner what is wrong there.`
  }

  /** Who writes to whom on and on, and how often. `ids`: with the ids that its tools take. */
  #roundWords({ is, times, chatIds }: Round, ids = false): string {
    const names = chatIds.map((id) => {
      const name = id === BOT ? 'Vecdo Bot' : `"${inLine(this.#nameOf(id), 70)}"`
      return ids && id !== BOT ? `${name} (${shortId(id)})` : name
    })
    if (is === 'oneWay') return `${names[0]} wrote to ${names[1]} ${times} times`
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)} wrote to each other, ${times} rounds`
  }

  /** Of the agents that have a place, how many wait: their tests still run, or somebody looks at what they ask first. */
  #waiting({ agents: { chatIds = [] } }: VecdoBotState['board']['brakes']): number {
    return chatIds.filter((id) => stoodOf(this.#store.getChat(id), this.#stateOf).is !== 'works').length
  }

  #brakes(settings: BotSettings, now: number): VecdoBotState['board']['brakes'] {
    const today = dayStart(now)
    const works = atWorkForBot(this.#store).filter(({ lastTurn }) => !lastTurn || !this.#places.lacks(lastTurn.id))
    const chatIds = works.map(({ id }) => id)
    return {
      agents: { used: chatIds.length + this.#places.reserved, of: settings.agents, chatIds },
      tasks: { used: this.#store.countBotLog(['start'], today) + this.#startingTasks, of: settings.tasksADay },
      wakes: { used: this.#store.countBotLog(['wake'], today), of: null },
    }
  }

  /**
   * Whether the bot waits a moment until the CLIs have said what is left, where the last word of them is old: an account
   * that rested is asked by nobody else while no app is open. Once for a while, so that a provider that says nothing
   * neither holds it up nor is asked again and again.
   */
  #asksFirst(now: number): boolean {
    if (this.#freshening) return true
    const isOld = this.#old().some((account) => !leftNow(account, null, now).sure)
    if (!isOld || Math.abs(now - this.#freshened) < ASKS_AGAIN_MS) return false
    this.#freshened = now
    this.#freshening = true
    void this.freshen().finally(() => {
      this.#freshening = false
    })
    return true
  }

  /** Asks the CLIs of the ticked logins what is left, when that was said too long ago to start something on it. */
  async freshen(): Promise<void> {
    await Promise.all(this.#old().map(({ id }) => this.#runner.check(id).catch(() => null)))
  }

  /** The ticked logins of which it was said too long ago. */
  #old(): Account[] {
    const { logins } = botSettings(this.#store.getSettings())
    const now = this.#now()
    return this.#store.listAccounts().filter((account) => {
      if (!logins.includes(account.id) || account.kind !== 'login' || isPaused(account, now)) return false
      const { sure, at } = leftNow(account, null, now)
      return !sure || (at !== null && now - at > FRESH_MS)
    })
  }

  /** Something of it has changed, so the board may look different. */
  changed(): void {
    this.#touch()
  }

  /** What its message to a task leaves to the user of what the task asks them, all at one time (asks.ts). */
  noteAsks(chatId: string, asked: Answered): void {
    noteAsks(this.#store, chatId, asked, this.#now())
    this.#touch()
  }

  /** What it reads of its own notes: one of them, what has some words, or which there are (bot-notes.ts). */
  readNotes(turnId: string, { note, find, from }: { note: string; find: string; from: number }): string {
    if (find) return this.notes.find(turnId, find, note && noteNamed(note))
    if (!note) return this.notes.index()
    return this.notes.read(turnId, noteNamed(note), from, (todo) => this.#todoSays(this.get().board)(todo))
  }

  /** It changes entries of a note, or writes it anew (`text`). Returns what it hears of it. */
  writes(turnId: string, which: string, how: { text: string } | { changes: readonly NoteEdit[] }): string {
    const name = noteNamed(which)
    const events = this.#store.eventsOf(turnId)
    const said = events.flatMap(({ chatId, seq, event }) =>
      isOwners(event) ? [{ chatId, seq, text: event.text }] : [],
    )
    // Words from a phone do not let it change what they wrote or took out there themselves.
    const by: OfTurn = { turnId, askedAt: events.findLast(({ event }) => mayAsk(event))?.at ?? null, said }
    const did = 'text' in how ? this.notes.rewrite(by, name, how.text) : this.notes.change(by, name, how.changes)
    this.#touch()
    if (name !== 'todo') return did
    return `${did} The owner sees it, with how each step really stands. ${this.#wroteTodo(turnId)}`.trim()
  }

  /**
   * It wrote its todo list, in this turn. Where they wrote nothing in it, that may be for what stood before it again. What
   * it should hear of it at once, `''` for nothing.
   */
  #wroteTodo(turnId: string): string {
    const { todo } = this.notes
    const now = this.#now()
    const wordsOf = (id: string) => this.#store.readTurn(id).filter(isOwners)
    const words = wordsOf(turnId)
    const asked = words.length > 0
    const said = asked ? words : this.#lastSaid(BOT_LIMITS.said, turnId).flatMap((one) => wordsOf(one.turnId))
    const phones = [...new Set(said.flatMap((event) => phoneOf(event) ?? []))]
    const before = this.#todoAt?.turnId === turnId ? this.#todoAt.goals : []
    this.#goals.wrote(todo, now, { asked, phones, before })
    return marksText(readTodo(todo), this.#goals.board(todo, [], this.#goalsKnown(now), now))
  }

  /** The open step of its todo list that some words name, for what it waits for. */
  stepOf(words: string): ReturnType<BotGoals['stepOf']> {
    this.#goals.wrote(this.notes.todo, this.#now())
    return this.#goals.stepOf(words)
  }

  /** Writes down what the bot does. Before it does it, see `bot_log`. `decisionId`: the question that it is about. */
  noteAction(kind: string, text: string, chatId?: string, decisionId?: string): void {
    this.#log(kind, text, chatId, randomUUID(), decisionId)
  }

  /** The user pressed a card of it, after which it goes on with something, as the kind of the card says (`tells`). */
  cardTells(cardId: string): void {
    const { chatId } = this.#store.getBot()
    if (chatId) this.#wake('bot.card', `card:${cardId}`, chatId, { cardId }, this.#now() + this.#delays.soonMs)
  }

  // ---- The clock ----

  /**
   * What the clock has not seen yet: that the computer slept, and which time is over. Also before the user changes for what
   * they are not asked, so that neither is lost with that. It answers nothing and tells nobody of the day.
   */
  catchUp(now = this.#now()): void {
    if (this.#closed) return
    const before = this.#last
    this.#last = now
    const slept = now - before > this.#delays.sleptMs
    // Before anything is over by now, so that it counts to the time in which everything was handed over, and so that what
    // could not move while the computer slept does not stand still in its summary.
    if (slept) this.#awakeSince = now
    const isNews = slept && now - before >= this.#delays.awayMs
    if (isNews) this.#nothingRan(before, now, 'slept')
    this.#endHandOvers(now)
    if (isNews && this.#store.getBot().chatId && this.#isOn()) this.#away(before, now, 'slept')
  }

  /** Looks at the clock: whether the computer slept, what stands still, and whether it is time to look by itself. */
  tick(): void {
    if (this.#closed) return
    const now = this.#now()
    this.catchUp(now)
    this.#cards?.tick()
    asksSinceBack(this.#store, now)
    this.#letDo?.tick()
    // Also at once after a clock that was ahead is put right.
    if (Math.abs(now - this.#lookedAtPulls) >= this.#delays.pullsMs) {
      this.#lookedAtPulls = now
      this.#lookAtPulls(now).catch((error) => console.error('Vecdo could not look at GitHub', error))
    }
    const { chatId, seenAt, stopped, lookedAt, saw } = this.#store.getBot()
    if (!chatId || !this.#isOn()) return
    this.#remind(now)
    this.#gate?.tick()
    if (seenAt === null || Math.abs(now - seenAt) >= SEEN_MS) this.#store.changeBot({ seenAt: now })
    if (stopped || this.#store.held()) {
      this.#heldAt = now
      return
    }
    this.#sumUp(now)
    this.#followGoals(now)
    // How long something stands still is told by the clock, and by nothing that changes.
    this.#touch()
    this.#waits.tick(now)
    // An agent that began to wait gives its place away without an end that the bot would hear of.
    for (const [id, refused] of Object.entries(this.#refused)) {
      const isOver = !this.#mayAskAgain(id)
      const room = Math.max(0, this.#roomFor(id))
      if (!isOver && room <= refused.room) {
        // Others took what there was meanwhile, so that the next one is news.
        if (room < refused.room) this.#noteRefused(id, { ...refused, room })
        continue
      }
      this.#noteRefused(id, null)
      if (!isOver) this.#wake('bot.place', `place:${id}:${now}`, id, {}, now + this.#delays.soonMs)
    }
    for (const id of this.#working()) {
      const chat = this.#store.findChat(id)
      const turnId = chat?.lastTurn?.id
      const stands = turnId && chat.status === 'running' ? this.#standstill(turnId, now) : null
      // Again, when it could not be told and was dropped, like while the computer slept, and still stands.
      if (turnId && stands) this.#wake('task.stuck', stands, id, { turnId }, now, true)
    }
    const looksNow = now - this.#lookedAround >= this.#delays.pullsMs && now - this.#awakeSince >= this.#delays.pullsMs
    if (looksNow && this.#looksAround()) {
      this.#lookedAround = now
      this.#goAround(chatId, now).catch((error) => console.error('Vecdo Bot could not look for what is open', error))
    }
    // Only while work is open, and only when something is different from when it last looked: a night in which
    // everything waits for the user costs nothing.
    if (now - (lookedAt ?? 0) < this.#delays.heartbeatMs || this.#store.findChat(chatId)?.status === 'running') return
    const working = this.#working().length > 0
    // Also where it ticked all of a goal although the engine knows that something in it is not done.
    if (!working && !this.#hasOpenSteps() && !this.#goals.isOpen(this.#goalsKnown(now), now)) return
    if (this.#fingerprint(!working) === saw) return
    this.#store.changeBot({ lookedAt: now })
    this.#wake('bot.heartbeat', `beat:${now}`, chatId, {}, now)
  }

  /**
   * Asks GitHub about the pull requests of all tasks, also while the bot is off, stopped or paused, because how each task
   * stands goes by them (task-states.ts). What became of its merges, and what it waits for, only while it works. One
   * after the other, because each asks GitHub.
   */
  async #lookAtPulls(now: number): Promise<void> {
    const { chatId } = this.#store.getBot()
    const tasks = this.#store.listChats().flatMap(({ id }) => (id === chatId ? [] : id))
    await this.#pulls.look(tasks, now)
    if (!this.#closed) await this.#looked(now)
    this.#touch()
    if (this.#closed || !this.isAwake() || this.#store.held()) return
    if (this.#looksAround()) await this.#after.look(this.pulls(), now)
    if (!this.#closed) await this.#waits.look(now)
  }

  /**
   * Wakes the bot for what was left open in its tasks and what nothing else tells it (bot-rounds.ts). Only when there is
   * something that it was not told yet, and never while it works. While the computer is too busy or too hot it waits, for
   * an hour at most: nothing of it is urgent, and what it would start had to wait anyway.
   */
  async #goAround(botId: string, now: number): Promise<void> {
    const isDue =
      now - this.#wentAround >= this.#delays.heartbeatMs &&
      this.#store.findChat(botId)?.status !== 'running' &&
      !this.#store.listWakes({ chatId: botId, status: ['waiting'] }).some(({ kind }) => kind === 'bot.round') &&
      this.#rounds.due(now).things.length > 0
    if (!isDue) {
      this.#crowdedSince = null
      return
    }
    this.#crowdedSince ??= now
    if (this.#computer.looks && now - this.#crowdedSince < this.#delays.crowdedMs) {
      const computer = await this.#computer.now().catch(() => null)
      if (computer && computerSays(computer).level === 'over') return
      // The user may have stopped it while the computer was looked at.
      if (this.#closed || !this.isAwake() || this.#store.held() || !this.#looksAround()) return
    }
    this.#crowdedSince = null
    this.#wake('bot.round', `round:${now}`, botId, {}, now + this.#delays.soonMs)
  }

  /**
   * The time of everything that was handed over at once is over, or nearly, which its chat says. What the user handed over
   * one by one goes on, as before it. Whether it is over now.
   */
  #endEverything(now: number): boolean {
    const { everything } = this.#store.getBot()
    if (!everything) return false
    const { at, until } = everything
    // By its signature for that time, which goes with the row. One that no longer counts, like that of an app that was
    // removed, ends it too: they are asked since, so that is not a time of which they are told when they come back.
    if (!this.#store.isGranted(handedEverythingSubject(until))) {
      this.#givesBack(() => this.#endForUser(now))
      this.#settle()
      return false
    }
    if (until === null) return false
    if (until > now) {
      const soon = until - SOON_OVER_MS
      if (now < soon || until - at < 2 * SOON_OVER_MS) return false
      if ((this.#store.lastBotLog(['soon']) ?? 0) >= soon) return false
      const text = `Everything that you handed over is yours again at ${personTime(until)}, and asks you again then.`
      if (this.#sayOfAll('soon', text)) this.#log('soon', text)
      return false
    }
    this.#givesBack(() => this.#store.setEverything(null, now, { problem: this.#noLogin(now) }))
    const left = this.#led().length
    const rest = left > 0 ? ` It still leads ${count(left, 'task')} that it started or that came one by one.` : ''
    const text = `The time is over for which you handed everything to Vecdo Bot. All of it is yours again, and asks you again.${rest}`
    this.#log('ended', text)
    this.#sayOfAll('ended', text)
    // The last one, also when that was not in the morning.
    this.#sum(now)
    return true
  }

  /**
   * One summary a day, in the morning, as long as everything is handed over and the user is not asked: what happened since
   * the last one, or since they last looked themselves. None for a day in which nothing did, none right after the other,
   * and none twice, also after a restart.
   */
  #sumUp(now: number): void {
    const everything = this.#store.handedEverything(now)
    const { time, day } = this.#store.getAway()
    if (!everything || !time) return
    const morning = new Date(now)
    morning.setHours(TOLD_AT, 0, 0, 0)
    if (morning.getTime() > now) morning.setDate(morning.getDate() - 1)
    const due = morning.getTime()
    if ((day !== null && day >= due) || due - this.#toldSince() < TOLD_APART_MS) return
    if (everything.until !== null && everything.until - now < TOLD_APART_MS) return
    // After the computer slept, once it is known again how the tasks and their pull requests are.
    if (now - this.#awakeSince < this.#delays.pullsMs) return
    // Written down before it is told, so that an end of the engine in between never tells it twice.
    this.#store.changeAway({ day: due })
    this.#sum(now)
  }

  /** Until when the user knows what happened: they were told, or put the card away. */
  #toldSince(): number {
    const { time, told } = this.#store.getAway()
    return Math.max(time?.from ?? 0, told?.at ?? 0)
  }

  /**
   * Tells what happened since the user was told last, if anything did: in its chat, where it names what went wrong, and to
   * the apps, which show it as a notification, only in numbers and words of Vecdo.
   */
  #sum(now: number): void {
    const sum = this.#summary(now)
    if (!sum || (!sum.news && sum.working === 0)) return
    this.#store.changeAway({ told: { at: now, title: sum.title, text: sum.text } })
    this.#saySummary(sum.line('the last '))
  }

  #saySummary(text: string): void {
    this.#say({ type: 'handed', did: 'day', text, projectIds: [], workspaceIds: [] })
    this.#log('day', text)
  }

  /** What happened since the user was told last, in words. `null`: there is nothing to say of it. */
  #summary(now: number) {
    let sum: ReturnType<typeof whileAway>
    try {
      sum = this.#whileAway(now, this.#toldSince())
    } catch (error) {
      // What it says never holds up what it does.
      console.error('Vecdo could not sum up what happened while the user was not asked', error)
      return null
    }
    const words = sum ? awayWords(sum.away) : []
    if (!sum || words.length === 0) return null
    const { from, to, trouble, troubles, working } = sum.away
    const hours = Math.round((to - from) / HOUR_MS)
    const lasts = hours > 0 ? `${hours} h` : lasted(to - from)
    const wrong = troubleWords(troubles)
    const names = trouble.slice(0, NAMED).map(({ name, what }) => `“${name}”: ${what}`)
    const all = troubleCount(troubles)
    const more = all > names.length ? [`and ${all - names.length} more`] : []
    const which = names.length > 0 ? ` ${[...names, ...more].join('; ')}.` : ''
    return {
      ...{ news: sum.news, working, title: `Vecdo Bot: ${wrong || `the last ${lasts}`}` },
      text: upperFirst(words.filter((one) => one !== wrong).join(', ')),
      line: (last = '') =>
        `What happened in ${last}${lasts} while you were not asked, from ${personTime(from)} to ${personTime(to)}: ${words.join(', ')}.${which}`,
    }
  }

  /**
   * Everything is the user's again before its time, as they want it now. They see its card, so nothing more is said. What
   * no summary has told yet is kept as it stands now, for when they hand everything over again and never put it away.
   */
  #endForUser(now: number): void {
    const sum = this.#store.getBot().everything ? this.#summary(now) : null
    this.#store.setEverything(null, now, { unsaid: sum?.news ? sum.line() : null, problem: this.#noLogin(now) })
  }

  /** Does what makes tasks the user's again, so that nothing of what these ask gets lost with it (asks.ts). */
  #givesBack<T>(ends: () => T): T {
    return handedBack(this.#store, this.#now(), ends)
  }

  /** What was handed over until a time that has come is the user's again, also while the bot is off, and its chat says so. */
  #endHandOvers(now: number): void {
    const isAllOver = this.#endEverything(now)
    const ended = this.#store.endHandOvers(now)
    if (!isAllOver && ended.projects.length + ended.tasks.length === 0) return
    this.#settle()
    // Without those that it still leads, with a project that the user handed over after them, or with everything.
    const projects = ended.projects.filter((project) => !this.#store.leadsProject(project))
    const still = this.#store.handedOver(now)
    const theirs = ended.tasks.filter(({ id, archivedAt }) => archivedAt === null && !still.has(id))
    const names = [
      ...projects.map(({ name }) => `the project “${inLine(name, 80)}”`),
      ...theirs.map(({ name }) => `“${inLine(name, 80)}”`),
    ]
    if (names.length === 0) return
    const more = names.length > NAMED ? ` and ${names.length - NAMED} more` : ''
    const what = `${names.slice(0, NAMED).join(', ')}${more}`
    // Those that it started, or that came one by one with a later end or with none.
    const left = projects.reduce((sum, { id }) => sum + this.#ledIn(id).length, 0)
    const rest = left > 0 ? ` It still leads ${count(left, 'task')} there that it started or that came one by one.` : ''
    const text = `The time is over for which you handed ${what} to Vecdo Bot. ${names.length === 1 ? 'It is' : 'They are'} yours again.${rest}`
    this.#log('ended', text)
    const about = { projectIds: projects.map(({ id }) => id), workspaceIds: theirs.map(({ id }) => id) }
    this.#say({ type: 'handed', did: 'ended', text, ...about })
  }

  /** Every seven days its chat says what is handed over without an end, everything or whole projects, so that none is forgotten. */
  #remind(now: number): void {
    const everything = this.#store.handedEverything(now)
    const all = everything?.until === null ? everything : null
    const open = this.#store.handedProjects(now).filter(({ handedUntil }) => !handedUntil)
    const since = Math.max(all?.at ?? open[0]?.handedAt ?? now, this.#store.lastBotLog(['reminded']) ?? 0)
    if (now - since < MOST_HANDED_MS) return
    if (all) {
      const text = `Vecdo Bot still leads everything for you, until you take it back: since ${personTime(all.at)}, with ${this.#ledNow()} now, and none of them asks you.`
      if (this.#sayOfAll('week', text)) this.#log('reminded', text)
      return
    }
    const each = open.map(({ id, name, handedAt }) => {
      const tasks = count(this.#ledIn(id).length, 'task')
      return `“${inLine(name, 80)}” since ${personTime(handedAt ?? now)}, with ${tasks} now`
    })
    const text = `Vecdo Bot still leads for you, until you take ${each.length === 1 ? 'it' : 'them'} back: ${each.join('; ')}.`
    const about = { projectIds: open.map(({ id }) => id), workspaceIds: [] }
    if (this.#say({ type: 'handed', did: 'week', text, ...about })) this.#log('reminded', text)
  }

  /** Says something in its chat of everything that was handed over at once. */
  #sayOfAll(did: 'ended' | 'soon' | 'week', text: string): boolean {
    return this.#say({ type: 'handed', did, text, projectIds: [], workspaceIds: [], everything: true })
  }

  /** What stood on the list of the user is left out now, once full permission holds there (set-aside.ts). */
  saysLeftOut(text: string): void {
    this.#say({ type: 'handed', did: 'left', text, projectIds: [], workspaceIds: [] })
    this.#log('leftOut', text)
  }

  /** Says in its chat what the user ordered it, as the engine understood it (standing-order.ts). */
  says(text: string): void {
    this.#say({ type: 'handed', did: 'soon', text, projectIds: [], workspaceIds: [] })
  }

  /** Says something in its chat as Vecdo, beside its last turn. Whether there is a place for it: none before its first. */
  #say(event: TurnEvent): boolean {
    const { chatId } = this.#store.getBot()
    const turn = chatId && this.#isOn() ? this.#store.findChat(chatId)?.lastTurn : null
    if (!turn) return false
    this.#store.append(turn, event)
    return true
  }

  /**
   * That nothing moves in a turn for too long, as the id of this standstill in the wake queue: with when something moved
   * last, so that one which ended before the bot was told never stands for the next one, and so that after a sleep of
   * the computer the same standstill is no new one. `null`: it moves. Each time that the bot was told of the turn, the
   * next standstill has to last twice as long, so that a turn that moves every 21 minutes does not wake it all day.
   */
  #standstill(turnId: string, now: number): string | null {
    const moved = this.#stands(turnId, now)
    if (moved === null) return null
    const told = this.#store.countWakes('task.stuck', turnId)
    const stood = now - Math.max(moved, this.#awakeSince)
    return stood >= this.#delays.stuckMs * 2 ** told ? `stuck:${turnId}:${moved}` : null
  }

  /** When something moved last in a turn that works, once that is too long ago. `null`: it moves. */
  stands(turnId: string): number | null {
    return this.#stands(turnId, this.#now())
  }

  #stands(turnId: string, now: number): number | null {
    const last = this.#store.lastEventAt(turnId)
    // The end of a wait for room is no event of the turn, and only then its agent began.
    const moved = last === null ? null : Math.max(last, this.#runner.begunAt(turnId) ?? 0)
    // How a task stands may be asked right after a sleep, in which nothing could move, before the clock is looked at.
    if (moved === null || now - Math.max(moved, this.#wokeAt(now)) < this.#delays.stuckMs) return null
    // Its checks or a command wait for those of other tasks (check-queue.ts), its agent for room (start-line.ts) or for
    // its place (bot-places.ts): all of these go on by themselves.
    const waits =
      this.#runner.waitsToCheck(turnId) || this.#runner.waitsForRoom(turnId) || this.#runner.waitsToRun(turnId)
    return waits ? null : moved
  }

  /** Nothing ran for a while although work was open: the user is told when they come back, if everything was handed over. */
  #nothingRan(from: number, to: number, why: 'slept' | 'off'): void {
    const { time } = this.#store.getAway()
    const { stopped } = this.#store.getBot()
    if (!time || time.to !== null || to <= time.from || stopped || this.#store.held()) return
    if (!this.#led(from).some((id) => this.#goesOn(id)) && !this.#hasOpenSteps()) return
    // A computer that sleeps wakes for moments, in which nothing gets done either.
    const last = time.off.at(-1)
    const goesOn = last?.why === why && from - last.to < this.#delays.awayMs
    const off = goesOn
      ? [...time.off.slice(0, -1), { ...last, to }]
      : [...time.off, { from: Math.max(from, time.from), to, why }]
    this.#store.changeAway({ time: { ...time, off: off.slice(-MOST_OFF) } })
  }

  /** Nothing ran for a while: the bot is told once, and no heartbeat that was missed is made up for. */
  #away(from: number, to: number, why: 'slept' | 'off'): void {
    const { chatId, stopped } = this.#store.getBot()
    if (!chatId) return
    this.#store.changeBot({ lookedAt: to })
    const open = this.#led().some((id) => this.#isOpen(id)) || this.#hasOpenSteps()
    if (stopped || (!open && this.#store.listWakes({ chatId, status: ['waiting'] }).length === 0)) return
    // A moment later, so that what went on and which limits have reset is known when it is told.
    this.#wake('bot.away', `away:${from}`, chatId, { away: { from, to, why } }, to + 2 * this.#delays.soonMs)
  }

  /** The checks of a pull request ended, or it was merged or closed. Only of what it leads and of its goals. */
  pullEnded(pull: KnownPull, chatId: string): void {
    if (!this.#hearsOf().has(pull.workspaceId)) return
    const { repo, base, since } = pull
    // One that is seen for the first time may have gone in long ago, of which nobody has to hear any more.
    if (pull.state === 'merged' && repo && base && this.#looksAround() && this.#now() - since <= JUST_MERGED_MS)
      this.#after.merged(repo, base, { number: pull.number, chatId }, this.#now())
    if (pull.state !== 'red' && pull.state !== 'green') return
    const { number, title, url, state } = pull
    // Green ones gather like tasks that finish. A red one waits for someone.
    const inMs = state === 'red' ? this.#delays.soonMs : 12 * this.#delays.soonMs
    this.#wake(`pull.${state}`, pullWake(pull), chatId, { pull: { number, title, url } }, this.#now() + inMs)
  }

  /** Puts something of its own kinds into the queue of the bot. `again`: also when it was dropped before. */
  #wake(kind: string, id: string, chatId: string, about: Partial<Wake['about']>, dueAt: number, again = false): void {
    const { chatId: botId } = this.#store.getBot()
    if (!botId || !this.#isOn()) return
    const wake = { id, chatId: botId, kind, about: { chatId, turnId: '', ...about }, dueAt }
    if (this.#store.addWake(wake, again)) this.#wakes?.plan(botId)
  }

  // ---- What it reads ----

  /**
   * All that the bot reads before its turn, each part within its limit. `turnId`: that turn, in which it knows then what
   * it has read of its notes. `ready`: what happened, when its user writes. `ends`: how it ends, like with what the user
   * chose in their message. `said`: what tasks said (`#untrusted`).
   */
  #state(turnId: string, ready: Ready[], account: Account, ends: string, said: string): string {
    const bot = this.get()
    const { board } = bot
    const holding = this.holding()
    const { keysAtLimit } = botSettings(this.#store.getSettings())
    const { board: boardTokens, said: words, news } = BOT_LIMITS
    const { memory, todo } = this.notes.told(turnId, this.#todoSays(board))
    const happened = ready.length > 0 ? cutTo(newsText(ready), news) : ''
    const computer = this.#computer.recent(2 * this.#delays.measuredMs)
    const state = stateText({
      at: clock(board.at),
      news: [isHeld(holding) && heldNote(holding), happened].filter(Boolean).join('\n'),
      authority: [
        authorityText(
          board,
          `${account.label} (${FAMILY_NAMES[account.family]})`,
          keysAtLimit === true,
          this.#waiting(board.brakes),
        ),
        answeringText(bot, bot.order ? clock(bot.order) : null),
        handedText(this.#handed()),
        this.#cards?.told(),
        stepsForBot(this.#store, bot.chatId ? (this.#steps?.open(bot.chatId) ?? []) : []),
        waitsText(this.#waits.list()),
        computer && computerLine(computer),
      ]
        .filter(Boolean)
        .join('\n'),
      board: boardText(board, boardTokens),
      ...{ memory, todo, plans: this.notes.newestPlans() },
      said: this.#said(words),
      untrusted: said,
    })
    return `${state}\n\n${ends}`
  }

  /** Its todo list as it reads it, with how each step stands on a board. */
  #todoSays(board: BotBoard): (todo: string) => string {
    const all = [...listed(board), ...(board.lined ?? [])]
    const away = this.#putAway()
    const isPutAway = (id: string) => away.some((chatId) => chatId.startsWith(id))
    return (todo) => todoText(todo, all, this.#goalsForBot(board.goals), isPutAway)
  }

  /** What the user handed to it all at once, as a whole or only for a time. The other tasks that it leads stand on the board. */
  #handed(): Parameters<typeof handedText>[0] {
    const now = this.#now()
    const tasks = this.#store
      .listWorkspaces()
      .filter(({ handedAt, handedUntil, archivedAt }) => handedAt && handedUntil && archivedAt === null)
    const ends = (until: number | null | undefined) => (until ? clock(until) : null)
    const everything = this.#store.handedEverything(now)
    return [
      ...(everything ? [{ what: 'everything, in every project', until: ends(everything.until) }] : []),
      ...this.#store.handedProjects(now).map(({ name, handedUntil }) => {
        return { what: `the whole project "${inLine(name, 70)}"`, until: ends(handedUntil) }
      }),
      ...tasks.map(({ id, name, handedUntil }) => {
        const chat = this.#store.listChats(id).at(-1)
        return { what: `${chat ? `${shortId(chat.id)} ` : ''}"${inLine(name, 70)}"`, until: ends(handedUntil) }
      }),
    ]
  }

  /**
   * The turns in which it said what stood before it in one of its turns, the newest first, and whether the owner wrote in
   * them: what it says there may be what it read then. Of the others only words of the owner stand there.
   */
  recalls({ id }: Pick<Turn, 'id'>): { turnId: string; byOwner: boolean }[] {
    const said = this.#lastSaid(BOT_LIMITS.said, id).filter(({ byBot }) => byBot)
    return said.map(({ turnId, byOwner }) => ({ turnId, byOwner }))
  }

  /** The last words of the owner and of the bot, word for word, the oldest first, as many as fit. */
  #said(tokens: number): string {
    const parts = this.#lastSaid(tokens).map(({ part }) => part)
    return parts.toReversed().join('\n\n')
  }

  /** The same, each turn by itself, the newest first. `until`: only those before this one. */
  #lastSaid(tokens: number, until?: string): Said[] {
    const { chatId } = this.#store.getBot()
    if (!chatId) return []
    const turns = this.#store.lastTurns(chatId, SAID_TURNS, until)
    const parts: Said[] = []
    let used = 0
    /** Whether it has come to the end of a turn since the one that is looked at, so that what was left there is no news. */
    let wentOn = false
    for (const turn of turns) {
      const all = this.#store.eventsOf(turn.id)
      const events = all.map(({ event }) => event)
      const waits = new Set(wentOn ? [] : notAnswered(all).map(({ id }) => id))
      wentOn ||= turn.status === 'finished'
      const [started] = events
      const words = [
        ...(started?.type === 'turn.started' && !started.byVecdo && !started.byTask ? [started] : []),
        ...events.flatMap((event) => (event.type === 'message.added' && !event.byTask ? [event] : [])),
      ]
      const answer = turn.result?.trim()
      // A wake-up that only ended with a short word is nothing that was said between the two.
      if (words.length === 0 && !saysSomething(turn.result)) continue
      const part = [
        ...words.flatMap((message) => [
          // Later lines stand in, so that none that was pasted begins like a heading of Vecdo.
          `OWNER (${[
            clock(turn.createdAt),
            ...(mayAsk(message) ? [] : ['on their phone']),
            ...leftOf(message.type === 'message.added' ? message.id : turn.id, waits),
          ].join(', ')}): ${indented(message.text)}`,
          ...ownerRepliedTo(message.quote),
          ...namedShort(this.#named(message)),
          ...addedShort(message),
        ]),
        ...(answer ? [`YOU: ${indented(answer)}`] : []),
      ].join('\n')
      used += tokensOf(part)
      const byBot = Boolean(answer) || words.some(({ quote }) => quote && quote.who !== 'user' && !quote.steps)
      const its = { turnId: turn.id, byOwner: words.length > 0, byBot }
      if (used > tokens) {
        // The newest exchange is never left out, only cut.
        if (parts.length === 0) parts.push({ ...its, part: cutTo(part, tokens) })
        break
      }
      parts.push({ ...its, part })
    }
    return parts
  }

  /**
   * What tasks said: the questions that wait, why one failed and how its last answer ended, and what was left `open`,
   * each quoted as content, and `from` which chats. `asks`: the questions among it, which it has to its end. A task that
   * read text from outside says nothing of what it left: that would mark all others that the bot writes to in its round
   * (`Authority.spreads`), so read_task shows it.
   */
  #untrusted(ready: Ready[], open: OpenThing[] = []): { text: string; from: string[]; asks: string[] } {
    const asked = new Set(ready.flatMap(({ news }) => (news.kind === 'task.asks' ? [news.chatId] : [])))
    const told = ready
      // Of these the task has said nothing new.
      .filter(({ news }) => !/^(?:bot|pull|main|release)\./.test(news.kind))
      .flatMap(({ news: { kind, chatId, name, detail, command, said } }) => {
        // All that it asks at the end of its answer, with the numbers that message_task takes, before how that ended. Also
        // when it was cut off after that.
        const chat = kind === 'task.asks' ? undefined : this.#store.findChat(chatId)
        const open = chat && this.#store.withoutAsking(chatId) ? openAsks(this.#store, chat) : null
        const parts = [
          // Who writes to whom the engine says itself, in what happened.
          ...(kind === 'task.asks' || kind === 'task.round' ? [] : [detail]),
          ...(open
            ? [
                `It asks the owner, at the end of its answer:\n${asksText(open, orderNow(this.#store, this.#now()) !== null)}`,
              ]
            : []),
          ...(command ? [`The command: ${inLine(command, 400)}`] : []),
          ...(said ? [end(said, 900)] : []),
        ].filter((text): text is string => Boolean(text))
        if (parts.length === 0) return []
        const text = `${shortId(chatId)} "${inLine(name, 70)}" said last:\n${untrusted(withoutSecrets(parts.join('\n')))}`
        return [{ chatId, text }]
      })
    const isSaid = ({ kind, chatId, detail }: OpenThing) =>
      detail !== null && kind !== 'asks' && this.#store.outsideOf(chatId, 'said') === null
    const lefts = byTask(open.filter(isSaid)).map(({ chatId, name, things }) => {
      const said = withoutSecrets(things.map(({ detail }) => detail).join('\n'))
      return { chatId, text: `${shortId(chatId)} "${inLine(name, 70)}" left this:\n${untrusted(start(said, 600))}` }
    })
    const questions = this.#store
      .listDecisions({ status: 'waiting' })
      .filter(({ chatId }) => asked.has(chatId) || this.leads(chatId))
      // Those that are the user's by now last, so that they never take the room of one that it can still answer.
      .sort((one, other) => Number(triedBefore(one)) - Number(triedBefore(other)))
      .map((decision) => {
        const answering = this.#gate?.isAnswering(decision.chatId) === true && this.leads(decision.chatId)
        const files = this.#gate?.filesOf(decision) ?? ''
        const text = questionText(decision, this.#nameOf(decision.chatId), { answering, files })
        return { id: decision.id, chatId: decision.chatId, answering, text }
      })
    const textOf = ({ text }: { text: string }) => text
    const asks = fitting(questions.map(textOf), BOT_LIMITS.questions)
    const all = [...told, ...lefts]
    const says = fitting(all.map(textOf), BOT_LIMITS.untrusted)
    const left = asks.left + says.left
    const asking = questions.slice(0, asks.lines.length)
    const shown = [...asking, ...all.slice(0, says.lines.length)]
    return {
      text: [...shown.map(textOf), ...(left > 0 ? [`… and ${left} more, which read_task shows.`] : [])].join('\n\n'),
      from: shown.map(({ chatId }) => chatId),
      // Without the command and its files where it answered nothing yet, see `questionText`.
      asks: asking.flatMap(({ id, answering }) => (answering ? [id] : [])),
    }
  }

  /** What the gate has to know of a turn of the bot: whose words it has before it, and which questions. */
  #begins(turnId: string, { from, asks }: { from: string[]; asks: string[] }): void {
    // It reads on its board that there is room, so nothing has to tell it what it was refused itself.
    if (this.#room() > (this.#refused[this.#ownChat]?.room ?? 0)) this.#noteRefused(this.#ownChat, null)
    this.#gate?.reads(turnId, from)
    this.#gate?.shows(turnId, asks)
    this.#todoAt = { turnId, todo: this.notes.todo, goals: this.#store.getGoals()?.list ?? [] }
  }

  #nameOf(chatId: string): string {
    const chat = this.#store.findChat(chatId)
    return chat ? this.#store.getWorkspace(chat.workspaceId).name : ''
  }

  /** What went on by itself after nothing had run for a while, from the database. */
  #meanwhile({ from, to }: { from: number; to: number }): { limits: string[]; wentOn: number } {
    const { logins } = botSettings(this.#store.getSettings())
    const limits = this.#store
      .listAccounts()
      .filter(({ id, info }) => {
        if (!logins.includes(id)) return false
        return (info?.limits ?? []).some(({ resetsAt, minutes }) => {
          // Asked since, the CLI says the next reset: this one was a whole period before it.
          const reset = resetsAt !== null && resetsAt > to && minutes !== null ? resetsAt - minutes * 60_000 : resetsAt
          return reset !== null && reset >= from && reset <= to
        })
      })
      .map(({ label }) => label)
    const wentOn = this.#led().filter((id) => {
      const last = this.#store.findChat(id)?.lastTurn
      return last && (last.status === 'running' || last.createdAt >= to)
    }).length
    return { limits, wentOn }
  }

  #meanwhileOf(away: { from: number; to: number; why: 'slept' | 'off' } | undefined) {
    return away ? { ...away, ...this.#meanwhile(away) } : undefined
  }

  // ---- Small things ----

  #isOn(): boolean {
    return this.#store.botIsOn()
  }

  /** The chats of the tasks that it leads, which are not archived, or that it led at another time. */
  #led(at?: number): string[] {
    const led = this.#store.ledChats(at)
    const open = this.#store.listWorkspaces().filter(({ archivedAt }) => archivedAt === null)
    const places = new Set(open.map(({ id }) => id))
    return this.#store
      .listChats()
      .flatMap(({ id, workspaceId }) => (led.has(id) && places.has(workspaceId) ? [id] : []))
  }

  /** The tasks of a project that it leads now, without those that were put away. */
  #ledIn(projectId: string): Workspace[] {
    const led = this.#store.ledChats()
    const places = new Set(this.#store.listChats().flatMap((chat) => (led.has(chat.id) ? [chat.workspaceId] : [])))
    return this.#store.listWorkspaces(projectId).filter(({ id, archivedAt }) => archivedAt === null && places.has(id))
  }

  /** All that it leads now, like "103 tasks in 16 projects". */
  #ledNow(): string {
    const led = this.#led().map((id) => this.#store.getWorkspace(this.#store.getChat(id).workspaceId))
    const places = new Set(led.map(({ projectId }) => projectId))
    return `${count(new Set(led.map(({ id }) => id)).size, 'task')} in ${count(places.size, 'project')}`
  }

  /** Those of its tasks whose agent has a turn now, also while it waits for the user. */
  #working(): string[] {
    return workingForBot(this.#store)
  }

  #isOpen(chatId: string): boolean {
    const isFailed = this.#store.findChat(chatId)?.status === 'failed' && !this.#store.isStopped(chatId)
    return isFailed || this.#goesOn(chatId)
  }

  /**
   * Whether something would go on in a task by itself while the engine runs: not in one that only failed, nor where the
   * user stopped the work.
   */
  #goesOn(chatId: string): boolean {
    if (this.#store.isStopped(chatId)) return false
    const chat = this.#store.findChat(chatId)
    if (chat?.status === 'failed') return chat.lastTurn?.failure?.reason === 'limit'
    return chat?.status === 'running' || chat?.status === 'waiting' || chat?.status === 'interrupted'
  }

  /** What its work looks like, so that a heartbeat can tell whether anything is different. */
  #fingerprint(idle: boolean): string {
    const { board } = this.get()
    const of = (tasks: typeof board.working) =>
      tasks.filter(({ led }) => led).map(({ chatId, status }) => chatId + status)
    const looks = [
      ...[board.working, board.waiting, board.failed, board.paused, board.finished, board.watching ?? []].map(of),
      [...board.logins, ...(board.keys ?? [])].map(({ accountId, closed }) => accountId + (closed === null)),
      board.pulls.map(({ url, state }) => url + state),
      this.#goalsForBot().flatMap((goal) => (lacksReason(goal) ? (goal.now?.id ?? []) : [])),
      dayStart(board.at),
      idle,
    ]
    return createHash('sha256').update(JSON.stringify(looks)).digest('hex').slice(0, 16)
  }

  /** `id`: that of the request of a client that asked for it, so that the same one again does nothing. */
  #log(
    kind: string,
    text: string,
    chatId: string | null = null,
    id: string = randomUUID(),
    decisionId: string | null = null,
  ): void {
    this.#store.logBot({ id, kind, text: withoutSecrets(text), chatId, decisionId, at: this.#now() })
    this.#touch()
  }

  #heardChange({ kind }: Change): void {
    if (kind !== 'bot') this.#touch()
  }

  /** Clients hear how it is now, once for all that changed in a moment, and only when something did. */
  #touch(): void {
    if (this.#closed || this.#telling || !(this.#lists || this.#store.getBot().chatId)) return
    this.#telling = setTimeout(() => {
      this.#telling = null
      this.#tell()
    }, this.#delays.boardMs)
    this.#telling.unref()
  }

  /** Clients hear it now. */
  #tell(): void {
    if (this.#closed) return
    asksSinceBack(this.#store, this.#now())
    // Before its own state, so that what the user took back waits for them again in the same moment.
    for (const chatId of this.#store.asksPassOn()) this.#wakes?.leaves(chatId)
    this.#followGoals(this.#now())
    const bot = this.get()
    this.#lists = (bot.board.aside?.length ?? 0) > 0
    const now = JSON.stringify({ ...bot, board: { ...bot.board, at: 0 } })
    if (now === this.#told) return
    this.#told = now
    this.#store.botChanged(bot)
  }
}

/** All that is in the lists of the board, but what only waits for its turn. */
const listed = ({ working, waiting, failed, watching = [], paused, finished }: VecdoBotState['board']): BotTask[] =>
  [working, waiting, failed, watching, paused, finished].flat()

/** So many of what ended together are named in its chat, and the others counted. */
const NAMED = 5

const end = (text: string, most: number) => (text.length > most ? `…${text.slice(-most)}` : text)
const start = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text)

/** How far a time may be from the one that the engine counts with: that of a reset, or of another clock. */
const DRIFT_MS = 10 * 60_000

/** Until when something is handed over, after what it is. */
const untilWords = (until: number | null) => (until === null ? '' : ` until ${personTime(until)}`)
/** The same as the bot reads it. */
const endWords = (until: number | null) => (until === null ? 'until they take it back' : `until ${clock(until)}`)

/** So long before the end of everything its chat says that it is nearly over, unless it was handed over for so little. */
const SOON_OVER_MS = HOUR_MS

/** The hour of the day at which the user is told what happened while they are not asked, in the time of this computer. */
const TOLD_AT = 9
/** Not so soon after they were told, or looked themselves, nor so soon before the end, which tells it too. */
const TOLD_APART_MS = 3 * HOUR_MS
/** So many times in which nothing ran are kept until the user has seen them. */
const MOST_OFF = 200

/** What only the bot itself is woken for, besides its tasks and the time when nothing ran. */
const OWN_REASONS: Record<string, string> = {
  'bot.resumed': 'you resumed it',
  'bot.lent': 'you lent it an account',
  'bot.card': 'you pressed a card that it had prepared',
  'bot.cut': 'its last turn was cut off',
  'bot.place': 'there is room for another agent again',
}

/** What a wake-up was for, in a line for the log, with the same words as in its chat. */
function wakeWords(ready: Ready[], woke: Woke): string {
  const own = ready.flatMap(({ news }) => OWN_REASONS[news.kind] ?? [])
  const more = woke.tasks.length > 0 || woke.waited || woke.away || woke.projects || woke.everything
  const only = own.length > 0 && !more
  const rest = only ? [] : [wokeLine(woke).replace(/^[^:]*: /, '')]
  return `Vecdo woke it: ${[...own, ...rest].join(', ')}.`
}

/**
 * The question or permission of a task, as content of it, with what the bot can do about it, as the engine knows it.
 * `answering`: whether it answers for the user now, in this task. `files`: what the line runs, where it has to read that.
 */
function questionText(
  decision: Decision,
  name: string,
  { answering, files }: { answering: boolean; files: string },
): string {
  const { title, detail, options, category, chatId } = decision
  const permission = category !== 'question'
  const asks = answering
    ? mayAnswer(decision)
    : permission
      ? 'asks the owner for a permission, which you cannot suggest anything for'
      : 'asks the owner a question, for which you can suggest an answer'
  const lines = [
    inLine(title, 400),
    // The whole of what it would allow. One that is too long for that it cannot allow (`Authority.answer`).
    ...(detail && (!permission || answering) ? [permission ? commandText(detail) : inLine(detail, 500)] : []),
    ...(answering ? decision.also.map((other) => `also: ${inLine(other.title, 200)}`) : []),
    ...(answering && decision.about ? [`what its agent says of it: ${inLine(decision.about, 300)}`] : []),
    ...(permission ? [] : options.map(({ label }) => `- ${inLine(label, 120)}`)),
  ]
  const text = `${shortId(chatId)} "${inLine(name, 70)}" ${asks}:\n${untrusted(lines.join('\n'))}`
  return answering && files ? `${text}\n${files}` : text
}

/** What the bot may do about a question of a task that it leads, with the id that it answers it by. */
function mayAnswer(decision: Decision): string {
  const { id, category, authority } = decision
  const which = `(decision ${shortId(id)}, ${category === 'question' ? 'a question' : `a permission of the kind "${category}"`})`
  if (triedBefore(decision)) return `asks something that is the owner's now, and they see it: leave it to them ${which}`
  const { class: is, why } = authority ?? { class: 'C', why: 'Vecdo does not know what it is about.' }
  if (is === 'N') return `asks something that only the owner ever answers: leave it to them ${which}. ${why}`
  if (is === 'C') return `asks for what only the owner decides: prepare it for them with answer_task ${which}. ${why}`
  if (is === 'B')
    return `asks for what you may allow once, or not: Vecdo has it checked and keeps what goes first ${which}. ${why}`
  if (isScript(decision))
    return `asks for what you may allow once, or not ${which}. Vecdo cannot read first what it runs, but all of that stands here, and only what it starts besides does not, like tests, modules and settings of the project: read the line and each file to the end, and each file as it is once the line has changed it. Allow it only when you can tell what all of it does, no file gets text that you do not see, it is a step of the work that the owner asked for, it sends nothing out, and it deletes nothing that they would miss. An independent check reads it after you`
  return category === 'question'
    ? `asks a question that you may answer ${which}`
    : `asks for what you may allow once, or not ${which}. ${why}`
}

/** What happened, as the engine knows it. What tasks said about it stands apart, see `#untrusted`. */
export function newsText(
  ready: Ready[],
  meanwhile?: { limits: string[]; wentOn: number },
  round: ReturnType<BotRounds['due']> | null = null,
): string {
  const lines = ready.map(({ wake, news }) => {
    const { kind, chatId, name, detail, note } = news
    if (kind === 'bot.away') {
      const { from, to, why } = wake.about.away ?? { from: 0, to: 0, why: 'off' }
      const hours = Math.floor((to - from) / HOUR_MS)
      const minutes = Math.round(((to - from) % HOUR_MS) / 60_000)
      const went = meanwhile ? ` ${count(meanwhile.wentOn, 'task')} went on since.` : ''
      const reset = meanwhile?.limits.length ? ` Limits that reset meanwhile: ${meanwhile.limits.join(', ')}.` : ''
      return `- While you were away: ${why === 'slept' ? 'the computer slept' : 'Vecdo did not run'} from ${clock(from)} to ${clock(to)}, so nothing ran for ${hours} h ${minutes} min.${went}${reset} Tell the owner in short what that means for the work.`
    }
    if (kind === 'bot.resumed')
      return `- The owner had stopped you and your tasks (${detail}), and pressed Resume now. Go on where things stand.`
    if (kind === 'bot.lent')
      return `- The owner lent you what is kept for them: ${detail}. Until then you and your tasks may use all that is left there, and only there. Go on with what waited for it.`
    if (kind === 'bot.card') return `- The owner pressed a card that you had prepared. ${detail}`
    if (kind === 'bot.everything')
      return `- The owner handed you everything at once, ${detail}. You lead every task in every project from now on, also those that begin later, but none that they take back, and nobody asks them anything there meanwhile. Look at those that wait, failed or stand still, and go on with what can go on. What the finished ones left open Vecdo looks up and tells you by itself.`
    if (kind === 'bot.project')
      return `- The owner handed you the whole project "${inLine(name, 70)}", with ${detail}. You lead all its tasks from now on, also those that begin there later, but none that they keep for themselves. Look at those that wait, failed or stand still, and go on with what can go on. What the finished ones left open Vecdo looks up and tells you by itself.`
    if (kind === 'bot.cut')
      return '- Your last turn was cut off before its end. Look at what it was doing, in the last words, on the board and with list_open, and do what is left of it.'
    if (kind === 'bot.place') {
      const who = name ? ` It was wanted by the task ${shortId(chatId)} "${inLine(name, 70)}": tell it.` : ''
      return `- There is room for another agent now. One was refused before, because as many worked as the owner allows.${who || ' Go on with what waits for that in your todo list.'}`
    }
    if (kind === 'bot.round') return roundText(round ?? { things: [], more: 0 })
    if (kind === 'bot.waited')
      return `- What you waited for: ${detail}. You wrote then why: "${inLine(note ?? '', 400)}". Vecdo looked itself, and tells it once. Go on with it as things stand now, or let it be when it needs nothing any more.`
    if (kind === 'main.red' || kind === 'release.red')
      return `- ${detail}. The task that went in last is ${shortId(chatId)} "${inLine(name, 70)}". Vecdo looked there itself and tells it once. Have somebody find out why, that task or a new one that goes on with it, and say in a line to the owner what is wrong. Merging and releasing again stay as they are asked for.`
    if (kind === 'bot.heartbeat')
      return '- Nothing happened. This is the look at the open work that you get now and then: see whether something can go on that nobody started, and end your turn when there is nothing.'
    const status = BOT_WAKE_STATUS[kind] ?? 'has news'
    const pull = kind.startsWith('pull.') && detail ? `: ${inLine(detail, 160)}` : ''
    return `- ${shortId(chatId)} "${inLine(name, 70)}" ${status}${pull}.${note ? ` ${note}` : ''}`
  })
  return lines.join('\n')
}

/** What was left open in its tasks, and what to do about it. */
function roundText({ things, more }: { things: OpenThing[]; more: number }): string {
  const next = more > 0 ? `\n${count(more, 'more thing')} of this kind come next. list_open shows all of them now.` : ''
  return `- This was left open in the tasks that you lead. Vecdo found it in its database, and nothing else tells you of it:
${openText(things)}${next}
Go through all of it now, by yourself. read_task says more of a task, where you cannot tell from here.
- What the owner asked for there and can go on: message_task, with what is left and what you chose for it.
- What is done by now, also in another task, or needs nothing: put_away with its id.
- What only the owner can do: leave it, and say it to them once.
- What waits for a day, a pull request or a release: wake_me_when, and put it away.
- An idea of your own, which nobody asked for: tell it to the owner in a line, and start nothing for it.
Begin with what matters most. What you do nothing about comes again, each time later.`
}

/**
 * Why the bot does not work with what the user chose for it, and with what instead. What is kept of a login is kept for
 * the user, so their own messages may still go to it while nothing wakes the bot there.
 */
function insteadWords(wakes: ReturnType<typeof botWorker>, own: ReturnType<typeof botWorker>): string | null {
  if (!('problem' in own) && own.instead) return `${own.instead} Until that changes, it works on ${workerName(own)}.`
  if ('problem' in wakes || !wakes.instead) return null
  return `${wakes.instead} It still answers your messages there. When Vecdo wakes it, it works on ${workerName(wakes)}.`
}
