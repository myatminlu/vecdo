import {
  asksWords,
  type Chat,
  type ChatEvent,
  type Decision,
  ENDED_HERE,
  type FollowUp,
  GOES_ON_SOON,
  goesOnWithAll,
  MARKED_DONE,
  notesIn,
  pullIs,
  RESTS_HERE,
  STATE_NAMES,
  stoppedBy,
  type TaskIs,
  type TaskPull,
  type TaskState,
  type Turn,
  type TurnEvent,
  type WaitsFor,
  type Workspace,
} from '@vecdo/protocol'
import { asksLeft, isLooked, isLookedAt, LOOKS_MS, type Standing, standing, withoutChoices } from './asks.ts'
import { TO_HEAR, unheard } from './closed-now.ts'
import type { EndedPulls } from './ended-pulls.ts'
import type { Late } from './late-asks.ts'
import { firstOfMoves, type Moves, PullMoves, pullWords } from './pull-moves.ts'
import { LOOKS_FIRST } from './stands-words.ts'
import type { KnownPull, Store, Wake } from './store.ts'
import { count, inLine, lowerFirst, upperFirst, withoutUnseen } from './vecdo-bot-lines.ts'
import { type BotPulls, endOf, isOver, nameOf, pullWake } from './vecdo-bot-pulls.ts'
import { botRules } from './vecdo-bot-rules.ts'
import { against, endedAs, GOES_ON_CHOSEN, overWith, readBy, STILL_MS, WAITS_AT_LIMIT } from './while-away.ts'
import { isAllIn, type Left, leftWords, type WorkLeft } from './work-left.ts'

// How each task stands (`TaskState` in the protocol), in one place for all that shows it, as the owner asked on
// 2026-12-30: "Done" only said that the turn of an agent had ended. A task is done only when nothing in it is open, by what
// the engine knows itself: what its last answer asks and nobody answered, what was set aside, its checks and its review,
// its pull request as GitHub says it, the tasks that it split off, and what it planned for later. What an agent claims
// counts only against "done", never for it.
//
// It is worked out from the database each time, and nothing of it is stored: so tasks from before stand where they belong
// at once. Clients are told of a task again only when its state changed. Nothing that decides a permission reads it.

/** What goes on by itself at a time, like when a limit resets, has so long for it, also after the computer woke up. */
const LATE_MS = 10 * 60_000
/** So long GitHub may take to say what became of the pull request of a turn that ended. Then what is known counts. */
const ASKS_GITHUB_MS = 2 * 60_000
/**
 * While GitHub gives no answer, what became of work that was pushed meanwhile is not known. For so long its task waits for
 * that: then nobody knows when it answers again, and what is known counts.
 */
const SILENT_MS = 24 * 60 * 60_000
/** A turn that ended so shortly before the first round without an answer may not have been asked about either. */
const ROUND_MS = 10 * 60_000
/** What GitHub said longer ago than this is told with when it said so. */
const OLD_MS = 60 * 60_000
/**
 * What was to be looked at again and has to wait for something first, like an account with something left, has so long for
 * it: a limit of a week resets by then.
 */
const WAITS_MS = 8 * 24 * 60 * 60_000
/** What a task could not look at again is told for so long. */
const LOST_MS = 14 * 24 * 60 * 60_000
/** After so long without a look the computer slept. */
const SLEPT_MS = 90_000
/** Between two looks at all tasks for what changed it rests so many times as long as the last one took, for all else. */
const RESTS = 10
const DETAIL_LETTERS = 300

/** What only the engine that runs knows of its tasks. */
export interface StatesParts {
  store: Store
  pulls: Pick<BotPulls, 'known' | 'of' | 'askedAt' | 'isOnGitHub' | 'hasPushed' | 'finds' | 'lookAt'>
  /** What became of the pull requests that ended, for the chats that still link to them. */
  ended?: Pick<EndedPulls, 'of'> | undefined
  /** What did not go in of the work of a task whose pull requests are all over (work-left.ts). */
  left?: Pick<WorkLeft, 'of'> | undefined
  /** When something moved last in a turn that works, once that is too long ago. `null`: it moves (vecdo-bot.ts). */
  stands: (turnId: string) => number | null
  /** Whether Vecdo goes on with a task by itself, or still finds that out (going-on.ts). */
  goesOn: (chatId: string) => 'yes' | 'finding' | 'no'
  /** When a chat goes on with what its agent recommends of what it asks, and why the rest waits (late-asks.ts). */
  late?: ((chat: Chat, log: ReadonlyMap<string, Standing>) => Late | null) | undefined
  /** How often it looks at all tasks, and how long what changed gathers before it does. */
  delays?: { tickMs?: number | undefined; soonMs?: number | undefined } | undefined
  now?: (() => number) | undefined
}

export class TaskStates {
  readonly #parts: StatesParts
  readonly #store: Store
  readonly #now: () => number
  /** The states as clients know them, by the chat, and all that they know with it. */
  readonly #states = new Map<string, TaskState>()
  readonly #told = new Map<string, string>()
  /** The chats of the tasks that a main chat split off, by its id. */
  #below: ReadonlyMap<string, string[]> = new Map()
  /** The address of the open pull request by which each task stands, by the id of the task. */
  readonly #first = new Map<string, string>()
  /** What says how an ended turn ended, by its chat, until something more was written there. */
  readonly #ends = new Map<string, { seq: number; events: TurnEvent[] }>()
  readonly #listeners: ((chat: Chat) => void)[] = []
  /** Something changed since the last look at all tasks, so what it found may not be so any more. */
  #isBehind = false
  #timer: NodeJS.Timeout | null = null
  #soon: NodeJS.Timeout | null = null
  #last = 0
  #took = 0
  #awakeSince = 0
  #beganAt = 0
  #closed = false

  constructor(parts: StatesParts) {
    this.#parts = parts
    this.#store = parts.store
    this.#now = parts.now ?? Date.now
  }

  begin(): void {
    const now = this.#now()
    this.#last = this.#awakeSince = this.#beganAt = now
    this.#timer = setInterval(() => this.tick(), this.#parts.delays?.tickMs ?? 30_000)
    this.#timer.unref()
    this.#store.onChange(({ kind }) => {
      if (['workspace', 'settings', 'pause', 'followup', 'decider'].includes(kind)) this.lookSoon()
    })
    this.#store.onDecision(() => this.lookSoon())
    this.look()
    // The engine before this one may have ended before GitHub said what became of these.
    for (const { id, lastTurn } of this.#store.listChats())
      if (now - (lastTurn?.endedAt ?? 0) <= ASKS_GITHUB_MS) this.#asks(id)
  }

  close(): void {
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
    if (this.#soon) clearTimeout(this.#soon)
  }

  /** Hears which task stands otherwise now, and nothing else of it is new. */
  onChange(listener: (chat: Chat) => void): void {
    this.#listeners.push(listener)
  }

  /** GitHub is asked at once for what an agent did in its turn, so that a pull request that it opened is known soon. */
  heard({ chatId, event }: ChatEvent): void {
    if (event.type === 'turn.started') void this.#parts.pulls.finds(chatId)
    if (/^turn\.(finished|failed|stopped|paused)$/.test(event.type)) this.#asks(chatId)
  }

  #asks(chatId: string): void {
    const looks = this.#parts.pulls.lookAt(chatId, this.#now()).then(() => this.lookSoon())
    // It is asked again at the next round, so nothing ends because it could not be written down now.
    looks.catch((error) => console.error('The pull requests of a task', error))
  }

  /** A chat as clients get it: with how its task stands, and with the pull requests of that. */
  withState(chat: Chat): Chat {
    const task = this.#taskOf(chat)
    if (!task) return this.#withPulls(this.#isAsked(chat))
    const look = new Look(this.#facts([chat]))
    const state = look.of(chat)
    this.#setFirst(chat, look)
    const told = this.#withPulls(this.#isAsked(chat))
    // What its main chat shows changes with it.
    if (this.#keep(told, state) && task.leadChatId) this.lookSoon()
    return { ...told, state }
  }

  /** The same for a list. Who else watches hears what changed. */
  withStates(chats: Chat[]): Chat[] {
    this.look()
    const { silent } = this.#parts.pulls.known()
    return chats.map((chat) => {
      const state = this.#states.get(chat.id)
      return { ...this.#withPulls(this.#isAsked(chat), silent), ...(state ? { state } : {}) }
    })
  }

  /** Without the question whether it goes on while the user is not asked: then it is one line of their list. */
  #isAsked(chat: Chat): Chat {
    return chat.goOn && this.#store.unaskedChats().has(chat.id) ? { ...chat, goOn: undefined } : chat
  }

  #setFirst({ workspaceId }: Chat, look: Look): void {
    const pull = look.openPull(workspaceId)
    if (pull) this.#first.set(workspaceId, pull.url)
    else this.#first.delete(workspaceId)
  }

  /**
   * With the pull requests of its task that are known, also when the task was put away. The one by which it stands is
   * first, so that no client shows another one beside what has to be done.
   */
  #withPulls(chat: Chat, silent = this.#parts.pulls.known().silent): Chat {
    const first = this.#first.get(chat.workspaceId)
    const known = this.#parts.pulls
      .of(chat.workspaceId)
      .toSorted((a, b) => Number(b.url === first) - Number(a.url === first))
    const ended = this.#parts.ended?.of(chat.workspaceId, known) ?? []
    if (known.length + ended.length === 0) return chat
    const pulls = known.flatMap((pull): TaskPull | [] => {
      const { number, url, title, since, endedAt } = pull
      if (ended.some((one) => one.url === url)) return []
      return { number, url, title, is: pullIs(pull), at: endedAt ?? since, ...asOf(pull, silent, this.#now()) }
    })
    return { ...chat, pulls: [...pulls, ...ended] }
  }

  /**
   * How the task of a chat stands now, also when something changed a moment ago and nobody looked since. `undefined`: the
   * chat is none of a task, or its task was put away.
   */
  of(chat: Chat): TaskState | undefined {
    this.#catchUp()
    return this.#states.get(chat.id) ?? this.withState(chat).state
  }

  /** Which of these tasks need the user now, or were stopped by a problem, by their newest chat, as every list shows it. */
  heldUp(workspaceIds: readonly string[]): string[] {
    const [first, ...others] = workspaceIds
    // Of several, all chats are read once: to read those of each task would take much longer.
    const chats = first === undefined ? [] : this.#store.listChats(others.length === 0 ? first : undefined)
    const newest = new Map(chats.map((chat) => [chat.workspaceId, chat]))
    return workspaceIds.filter((id) => {
      const chat = newest.get(id)
      const is = chat && this.of(chat)?.is
      return is === 'needs' || is === 'problem'
    })
  }

  /**
   * The same if this one of its pull requests were the one that is shown for it, for what waits for that one. It is nothing
   * that anybody is told.
   */
  by(chat: Chat, pull: KnownPull): TaskState | undefined {
    this.#catchUp()
    return this.#taskOf(chat) ? new Look({ ...this.#facts([chat]), shown: pull }).of(chat) : undefined
  }

  /**
   * What is open in a task, in words that go on in a sentence, like "checks run on #12", worked out anew. `null`: nothing,
   * also of a chat in which nobody ever wrote.
   */
  openIn(workspaceId: string): string | null {
    // How the tasks of a main chat stand it takes from the last look.
    this.#catchUp()
    const chats = this.#store.listChats(workspaceId)
    const look = new Look(this.#facts(chats))
    const open = chats.map((chat) => look.of(chat)).find(({ is }) => is !== 'done' && is !== 'new')
    if (!open) {
      // What the user ended is over as it is, and still a pull request of it that is open keeps it where it is.
      const pull = chats.some(({ enough }) => enough)
        ? this.#parts.pulls.of(workspaceId).find((one) => !isOver(one))
        : null
      return pull ? `${nameOf(pull)} is not merged` : null
    }
    // What there is to do with it is said where that can be done. Here it is why the task is not done.
    const pull = open.is === 'needs' && open.waitsFor === 'pull' ? look.openPull(workspaceId) : undefined
    if (pull) return lowerFirst(pullWords(pull))
    return lowerFirst(open.what ?? (open.is === 'stopped' ? 'It was stopped' : STATE_NAMES[open.is]))
  }

  /** Looks at the clock: what waited for a time may be over, and GitHub may have said something. */
  tick(): void {
    const now = this.#now()
    if (now - this.#last > SLEPT_MS) this.#awakeSince = now
    // What was written down of that while the clock was ahead counts from the first look after it was put right.
    this.#awakeSince = Math.min(this.#awakeSince, now)
    this.#beganAt = Math.min(this.#beganAt, now)
    this.#last = now
    this.look()
  }

  /** Looks at all tasks in a moment, once for all that changes until then. Who asks before that has it looked at once. */
  lookSoon(): void {
    this.#isBehind = true
    if (this.#closed || this.#soon) return
    const run = () => {
      this.#soon = null
      this.look()
    }
    this.#soon = setTimeout(run, Math.max(this.#parts.delays?.soonMs ?? 1_000, this.#took * RESTS))
    this.#soon.unref()
  }

  /** Looks at once where something changed since the last look, once for all who ask. */
  #catchUp(): void {
    if (this.#isBehind) this.look()
  }

  /** Looks at all tasks now, and tells of those that stand otherwise than before. */
  look(): void {
    if (this.#closed) return
    this.#isBehind = false
    const from = performance.now()
    const { chatId: botId } = this.#store.getBot()
    const open = new Map(
      this.#store.listWorkspaces().flatMap((one) => (one.archivedAt === null ? [[one.id, one] as const] : [])),
    )
    const all = this.#store.listChats().filter(({ id }) => id !== botId)
    const chats = all.filter(({ workspaceId }) => open.has(workspaceId))
    const newest = new Map(chats.map((chat) => [chat.workspaceId, chat]))
    const below = new Map<string, string[]>()
    for (const { id, workspaceId } of newest.values()) {
      const lead = open.get(workspaceId)?.leadChatId
      if (lead) below.set(lead, [...(below.get(lead) ?? []), id])
    }
    this.#below = below
    const there = new Set(chats.map(({ id }) => id))
    for (const known of [this.#states, this.#ends]) for (const id of known.keys()) if (!there.has(id)) known.delete(id)
    const kept = new Set(all.map(({ id }) => id))
    for (const id of this.#told.keys()) if (!kept.has(id)) this.#told.delete(id)
    const look = new Look(this.#facts(chats))
    const { silent } = this.#parts.pulls.known()
    for (const id of this.#first.keys()) if (!open.has(id)) this.#first.delete(id)
    for (const chat of chats) {
      const state = look.of(chat)
      this.#setFirst(chat, look)
      const told = this.#withPulls(chat, silent)
      if (this.#keep(told, state)) for (const listener of this.#listeners) listener({ ...told, state })
    }
    // One that was put away stands nowhere any more, but what links to its pull requests shows how those are now.
    for (const chat of all) {
      if (there.has(chat.id)) continue
      const told = this.#withPulls(chat, silent)
      if (this.#tells(told, null) && told.pulls) for (const listener of this.#listeners) listener(told)
    }
    this.#took = performance.now() - from
  }

  /** The task of a chat, but for that of Vecdo Bot and one that was put away. */
  #taskOf({ id, workspaceId }: Chat): Workspace | null {
    if (id === this.#store.getBot().chatId) return null
    const workspace = this.#store.findWorkspace(workspaceId)
    return workspace?.archivedAt === null ? workspace : null
  }

  /** Whether it is otherwise than clients know it. */
  #keep(chat: Chat, state: TaskState): boolean {
    if (!this.#tells(chat, state)) return false
    this.#states.set(chat.id, state)
    return true
  }

  #tells({ id, pulls }: Chat, state: TaskState | null): boolean {
    const now = JSON.stringify([state, pulls])
    if (this.#told.get(id) === now) return false
    this.#told.set(id, now)
    return true
  }

  #facts(chats: Chat[]): Facts {
    return {
      ...{ ...this.#parts, chats, now: this.#now(), awakeSince: this.#awakeSince, beganAt: this.#beganAt },
      ...{ below: this.#below, known: this.#states, ends: () => this.#endsOf(chats) },
    }
  }

  /** What says how the turns of these chats ended, each read once. */
  #endsOf(chats: readonly Chat[]): (chat: Chat) => TurnEvent[] {
    const isKnown = ({ id, lastSeq }: Chat) => this.#ends.get(id)?.seq === lastSeq
    const read = chats.filter((chat) => chat.lastTurn && chat.lastTurn.status !== 'running' && !isKnown(chat))
    const found = this.#store.endsOf(read.flatMap(({ lastTurn }) => lastTurn?.id ?? []))
    for (const { id, lastSeq: seq, lastTurn } of read)
      this.#ends.set(id, { seq, events: found.get(lastTurn?.id ?? '') ?? [] })
    return ({ id }) => this.#ends.get(id)?.events ?? []
  }
}

interface Facts extends Omit<StatesParts, 'delays' | 'now'> {
  /** The chats that are looked at now: all, or only the one that changed. */
  chats: Chat[]
  /** The tasks of each main chat, and how those stood before that are not looked at now. */
  below: ReadonlyMap<string, string[]>
  known: ReadonlyMap<string, TaskState>
  now: number
  awakeSince: number
  /** When the engine began. */
  beganAt: number
  ends: () => (chat: Chat) => TurnEvent[]
  /** By this one of its pull requests a task is looked at, and not by the one that holds it up most. */
  shown?: KnownPull
}

/** Read when somebody first asks for it, and then the same. */
function once<T>(read: () => T): () => T {
  let known: { value: T } | undefined
  return () => {
    known ??= { value: read() }
    return known.value
  }
}

/** One look at how tasks stand. What several of them need is read once, and only when one of them needs it. */
class Look {
  readonly #facts: Facts
  readonly #store: Store
  readonly #found = new Map<string, TaskState>()
  readonly #chats: ReadonlyMap<string, Chat>
  readonly #ends: () => (chat: Chat) => TurnEvent[]
  /** What each main chat has read of its tasks, by its id. */
  readonly #mains = new Map<string, ReturnType<typeof readBy>>()
  readonly #bot = once(() => this.#store.getBot())
  readonly #isHeld = once(() => this.#store.held())
  /** A Decider that never ends, like after a crash, hides no question for longer than this. */
  readonly #first = once(() => this.#store.lookedAtFirst(this.#facts.now - LOOKS_MS))
  readonly #led = once(() => this.#store.ledChats(this.#facts.now))
  readonly #stops = once(() => this.#store.stoppedByAgent(this.#facts.chats))
  readonly #github = once(() => this.#facts.pulls.known())
  readonly #moves = once(() => new PullMoves(this.#store, this.#github(), this.#facts.now))
  readonly #steps = once(() => byChat<Decision>(this.#store.listAside(1_000)))
  readonly #plans = once(() => byChat<FollowUp>(this.#store.listFollowUps()))
  readonly #wakes = once(() => byChat<Wake>(this.#store.listWakes({ status: ['waiting'] })))
  readonly #botsRules = once(() => botRules(this.#store, this.#facts.now))
  readonly #log = once((): Map<string, Standing> => {
    const [chat, ...more] = this.#facts.chats
    return standing(this.#store, this.#facts.now, more.length === 0 ? chat?.id : undefined)
  })

  constructor(facts: Facts) {
    this.#facts = facts
    this.#store = facts.store
    this.#chats = new Map(facts.chats.map((chat) => [chat.id, chat]))
    this.#ends = once(facts.ends)
  }

  /** The pull requests of a task, the one that is shown for it first. */
  #pullsOf(workspaceId: string): readonly KnownPull[] {
    const { shown, pulls } = this.#facts
    return shown?.workspaceId === workspaceId ? [shown] : pulls.of(workspaceId)
  }

  /** The open ones of a task by who brings them on: the one that counts first. `undefined`: none is open. */
  #openOf(pulls: readonly KnownPull[]): { pull: KnownPull; moves: Moves } | undefined {
    const open = pulls.filter((pull) => !isOver(pull))
    return firstOfMoves(open.map((pull) => ({ pull, moves: this.#moves().of(pull) })))
  }

  /** The open one by which a task stands. `undefined`: none is open. */
  openPull(workspaceId: string): KnownPull | undefined {
    return this.#openOf(this.#pullsOf(workspaceId))?.pull
  }

  of(chat: Chat): TaskState {
    const known = this.#found.get(chat.id)
    if (known) return known
    // Tasks that belong to each other in a circle wait for nobody.
    this.#found.set(chat.id, { is: 'done', what: null, detail: null, at: chat.updatedAt })
    const state = this.#stateOf(chat)
    this.#found.set(chat.id, state)
    return state
  }

  #stateOf(chat: Chat): TaskState {
    const { id, status, lastTurn: turn, lined, waitingFor, createdAt, updatedAt } = chat
    const asked = this.#questionsBelow(chat)
    if (status === 'waiting') {
      const own = this.#is('needs', updatedAt, 'Waits for your answer', {
        waitsFor: 'answer',
        detail: waitingFor?.title,
      })
      // They hear of it only once it is left to them, and of what its tasks ask at once.
      const first = this.#first().get(id)
      if (!first) return this.#said(id, own)
      if (asked) return asked
      const who = first === 'bot' ? 'Vecdo Bot' : 'The Decider'
      return this.#said(id, { ...own, is: 'works', what: `${who} looks at what it asks`, waitsFor: first })
    }
    if (asked) return asked
    if (!turn) return this.#is('new', createdAt)
    if (lined) return this.#is('works', lined.since, GOES_ON_SOON)
    if (status === 'running') return this.#markedHere(chat) ?? this.#running(chat, turn)
    const asks = this.#asksWhetherOn(chat)
    if (asks) return asks
    const ended = this.#endedHere(chat)
    if (ended) return ended
    const at = turn.endedAt ?? updatedAt
    if (status === 'stopped') return this.#stopped(chat, at)
    const state = status === 'finished' ? this.#finished(chat, turn, at) : this.#cutShort(chat, turn, at)
    return this.#restsHere(chat, state)
  }

  #is(is: TaskIs, at: number, what: string | null = null, more: Partial<TaskState> = {}): TaskState {
    return { is, what, detail: null, at, ...more }
  }

  /** With what others say of it as one line of plain text, without what its task keeps as secrets. */
  #said(chatId: string, state: TaskState): TaskState {
    if (!state.detail) return state
    const plain = withoutUnseen(this.#store.quoted(chatId, state.detail)).replace(/[*`]+/g, '')
    return { ...state, detail: inLine(plain, DETAIL_LETTERS) || null }
  }

  /** The questions with which its tasks wait for the user, which are answered in a main chat. `null`: none. */
  #questionsBelow(chat: Chat): TaskState | null {
    const asked = this.#tasksOf(chat).filter(
      ({ is, waitsFor, asks }) => is === 'needs' && waitsFor === 'answer' && !asks,
    )
    if (asked.length === 0) return null
    const [first] = asked.toSorted((a, b) => a.at - b.at)
    const what = asked.length === 1 ? 'A question from one of its tasks' : `${asked.length} questions from its tasks`
    return this.#is('needs', first?.at ?? chat.updatedAt, what, { waitsFor: 'answer', detail: first?.detail ?? null })
  }

  /** How the tasks of a main chat stand. */
  #tasksOf({ id }: Chat): TaskState[] {
    return (this.#facts.below.get(id) ?? []).flatMap((task) => {
      const chat = this.#chats.get(task)
      return (chat ? this.of(chat) : this.#facts.known.get(task)) ?? []
    })
  }

  #running(chat: Chat, turn: Turn): TaskState {
    const { rests } = chat
    const asks = rests && this.#asks(chat)
    if (asks) return asks
    const still = this.#facts.stands(turn.id)
    if (still !== null && this.#facts.now - Math.max(still, this.#facts.awakeSince) >= STILL_MS) {
      const what = rests ? 'Its command says nothing any more' : 'Nothing moves in it any more'
      return this.#said(chat.id, this.#is('problem', still, what, { detail: commandsOf(rests) }))
    }
    if (rests) {
      const what = rests.jobs > 1 ? `${rests.jobs} commands still run` : 'A command still runs'
      const how = { waitsFor: 'command' as const, detail: commandsOf(rests) }
      return this.#said(chat.id, this.#is('watches', rests.since, what, how))
    }
    return this.#is('works', turn.createdAt, still === null ? null : 'Nothing moved in it for a while')
  }

  /**
   * One that somebody stopped. It stays that, with what of its work did not go in, until all of it did: then nothing is
   * left that anybody could go on with.
   */
  #stopped(chat: Chat, at: number): TaskState {
    const isIn = this.#wentIn(chat, at)
    if (isIn) return isIn
    const by = this.#stops().get(chat.id)
    const pulls = this.#pullsOf(chat.workspaceId)
    const pull = this.#openOf(pulls)?.pull ?? pulls[0]
    const detail = pull ? leftWords(pull, this.#leftOf(chat, pulls)) : null
    return this.#is('stopped', at, by ? stoppedBy({ byTask: true, byBot: by === 'bot' }) : null, { detail })
  }

  #leftOf(chat: Chat, pulls: readonly KnownPull[]): Left | null {
    return this.#facts.left?.of(chat, pulls) ?? null
  }

  /**
   * One whose turn did not end well, and whose work went in all the same, as GitHub and the git of its folders say
   * (work-left.ts). `from`: only where its last pull request ended after that. `null`: something is left, or nobody knows.
   */
  #wentIn(chat: Chat, at: number, from = 0): TaskState | null {
    const pulls = this.#pullsOf(chat.workspaceId)
    const [last] = pulls
    if (!last || !isOver(last) || endOf(last) < from) return null
    const left = this.#leftOf(chat, pulls)
    // Work that somebody asked for after that is not in it, and nobody sees in the folder that it was not begun.
    if (!left || !isAllIn(left) || left.asked) return null
    return this.#is('done', Math.max(at, endOf(last)), leftWords(last, left))
  }

  /**
   * Something happened for which work that the user stopped would have to go on, and they are asked, once, whether it does
   * (enough.ts). `null`: nothing did, or they are not asked meanwhile, where it is one line of their list.
   */
  #asksWhetherOn({ id, goOn }: Chat): TaskState | null {
    if (!goOn || this.#store.unaskedChats().has(id)) return null
    const how = { waitsFor: 'answer' as const, detail: goOn.why }
    return this.#said(id, this.#is('needs', goOn.at, 'You stopped it. Does it go on?', how))
  }

  /** What is open where the user let the work rest after its turn had ended rests with it. What is done stays done. */
  #restsHere({ enough }: Chat, state: TaskState): TaskState {
    const { is, what, detail, waitsFor, rests } = state
    const isBelow = is === 'watches' && waitsFor === 'tasks' && !rests
    if (!enough?.now || is === 'done' || is === 'paused' || isBelow) return state
    return this.#is('paused', enough.at, RESTS_HERE, { detail: what ?? detail })
  }

  /** One that the user marked as done is that at once, also while its agent or its checks still end by it. */
  #markedHere(chat: Chat): TaskState | null {
    return this.#store.enoughOf(chat.id)?.pressed ? this.#endedHere(chat) : null
  }

  /**
   * One in which the user ended the work (enough.ts): it is over as it is, however its turn ended, and nobody is asked
   * about what was left. What goes on in its tasks is still seen, and that its pull request failed after that, but not
   * where they marked it as done themselves: then only the mark of that pull request says so. `null`: they did not.
   */
  #endedHere(chat: Chat): TaskState | null {
    const { id, workspaceId } = chat
    const enough = this.#store.isAtRest(id) ? chat.enough : undefined
    if (!enough) return null
    const isMarked = this.#store.enoughOf(id)?.pressed === true
    // Its tasks were not meant with it, so they go on, or need the user.
    const below = this.#below(chat, enough.at, {})
    if (below?.is === 'watches') return below
    const pull = this.#pullsOf(workspaceId).find((one) => one.state === 'red' && one.since > enough.at)
    if (pull && !isMarked) {
      const old = asOf(pull, this.#github().silent, this.#facts.now)
      return this.#is('problem', pull.since, `Checks failed on ${nameOf(pull)}`, old)
    }
    const what = isMarked ? MARKED_DONE : ENDED_HERE
    return this.#said(id, this.#is('done', enough.at, what, { detail: enough.left.join('; ') || null, byUser: true }))
  }

  /** One that failed, was cut off or is paused. */
  #cutShort(chat: Chat, turn: Turn, at: number): TaskState {
    const { now, awakeSince } = this.#facts
    const events = this.#ends()(chat)
    // What should have gone on by now has a while for it, and so has a computer that just woke up. What the user holds is
    // never late.
    const isHeld = this.#store.held(chat.id)
    const ended = endedAs(turn, events, at, isHeld || now - awakeSince < LATE_MS ? 0 : now - LATE_MS, isHeld)
    const { is = 'problem', what = 'Failed', until } = ended ?? {}
    // The chat says why it does not go on by itself and what to press.
    const stays = events.findLast((event) => event.type === 'notice' && event.stays)
    const detail = (stays?.type === 'notice' && stays.text) || (ended?.detail ?? null)
    if (is === 'needs' && turn.failure?.reason === 'limit' && this.#facts.goesOn(chat.id) === 'finding')
      return this.#is('watches', at, 'Finds out when its limit resets', { waitsFor: 'limit' })
    if (is === 'watches' && isHeld) return this.#is('paused', at, this.#whyHeld())
    const waits = is === 'needs' ? { waitsFor: 'you' as const } : is === 'watches' ? { waitsFor: 'limit' as const } : {}
    // Beside the time when it goes on, few words say why it waits.
    const why = (until && SHORT[what]) || what
    const state = this.#said(chat.id, this.#is(is, at, why, { ...waits, detail, ...(until ? { until } : {}) }))
    // What it asked before stands also when its turn did not end well.
    const asks = is === 'paused' ? null : this.#asks(chat)
    if (asks?.is === 'needs') return { ...asks, what: `${what}, and asks you something` }
    // Somebody let its work in after that.
    return (is === 'problem' && this.#wentIn(chat, at, at)) || state
  }

  /** Why nothing here goes on by itself now. */
  #whyHeld(): string {
    const all = this.#store.getPause().all !== null
    return `${all ? 'You paused everything' : 'You stopped Vecdo Bot'}, until you resume it`
  }

  #finished(chat: Chat, turn: Turn, at: number): TaskState {
    const { id, workspaceId } = chat
    const asks = this.#asks(chat)
    const notes = notesIn(turn.result) + (asks?.is === 'done' ? (asks.notes ?? 0) : 0)
    const more = notes > 0 ? { notes } : {}
    if (asks && asks.is !== 'done') return { ...asks, ...more }
    const [step, ...others] = this.#steps().get(id) ?? []
    if (step) {
      const what = others.length === 0 ? 'A step waits for your yes' : `${others.length + 1} steps wait for your yes`
      const since = step.aside?.at ?? step.createdAt
      return this.#said(id, this.#is('needs', since, what, { waitsFor: 'step', detail: step.title, ...more }))
    }
    const asked = this.#asksGitHub(workspaceId, at)
    if (asked) return { ...asked, ...more }
    const pulls = this.#pullsOf(workspaceId)
    const open = this.#openOf(pulls)
    const [last] = pulls
    const wrong = overWith(pulls, at) ? [] : against(this.#ends()(chat), pulls)
    const [first] = wrong.filter(({ isOpen }) => isOpen)
    const said = { ...(open ? asOf(open.pull, this.#github().silent, this.#facts.now) : {}), ...more }
    const ofPull = open && this.#ofPull(chat, turn, at, open, said)
    if (ofPull && open.pull.state === 'red') return ofPull
    if (first) return this.#is('problem', at, upperFirst(first.what), said)
    if (ofPull?.is === 'problem') return ofPull
    const planned = this.#planned(chat, turn, more)
    if (planned?.is === 'problem') return planned
    const below = this.#below(chat, at, more)
    // What they have to do with its own pull request is hidden only while not all of its work is there. Then a task below
    // it leads them on, or goes on by itself.
    if (below && (ofPull?.is !== 'needs' || this.#lacksPart(id))) return below
    if (planned) return planned
    if (ofPull) return ofPull
    const [unseen] = wrong
    if (!last) return this.#is('done', at, unseen ? upperFirst(unseen.what) : null, more)
    // What was asked after that is done: this turn ended well.
    const left = last.state === 'closed' ? this.#leftOf(chat, pulls) : null
    return this.#is('done', Math.max(at, endOf(last)), leftWords(last, left && { ...left, asked: false }), more)
  }

  /**
   * How a task whose turn ended well stands by the open pull request of it that counts first: it goes on by itself, or is
   * the user's, once those had a while for it who look at it before them.
   */
  #ofPull(
    chat: Chat,
    turn: Turn,
    at: number,
    { pull, moves }: { pull: KnownPull; moves: Moves },
    said: Partial<TaskState>,
  ): TaskState {
    const { is, what, detail, since, waitsFor, rests } = moves
    // That it is the trouble of its pull request.
    if (is === 'problem') return this.#is('problem', since, what, { waitsFor, ...said })
    if (is === 'waits') {
      // While GitHub says nothing for so long, nobody looks any more whether it went on.
      const { silent } = this.#github()
      const isUnseen = silent !== null && this.#facts.now - silent > SILENT_MS
      const quiet = rests || isUnseen ? { rests: true as const } : {}
      return this.#is('watches', since, what, { waitsFor, ...quiet, ...said, detail })
    }
    const from = Math.max(at, since)
    const who = this.#seesPull(chat, turn.id, from, pull)
    const more = { waitsFor: 'pull' as const, ...said }
    if (who) return this.#is('watches', from, pullWords(pull), { ...more, detail: LOOKS_FIRST[who] })
    return this.#is('needs', from, what, { ...more, detail })
  }

  /** Who looks at an open pull request before the user does, for a while at most. `null`: nobody. */
  #seesPull(chat: Chat, turnId: string, from: number, pull: KnownPull): keyof typeof LOOKS_FIRST | null {
    const [run] = this.#store.listDeciderRuns({ chatId: chat.id, limit: 1 })
    // It looks at all of it itself before it merges, and waits for GitHub as long as that takes (merging.ts).
    if (run?.turnId === turnId && run.merge?.state === 'checking') return 'decider'
    const who = this.#looksFirst(chat, turnId, from)
    if (who && who !== 'passed') return who
    const { chatId: botId, stopped } = this.#bot()
    if (!botId || stopped || this.#isHeld() || this.#facts.now - from > LOOKS_MS) return null
    return this.#led().has(chat.id) && isLookedAt(this.#store, pullWake(pull)) ? 'bot' : null
  }

  /** What it planned for later, or could not do then. */
  #planned(chat: Chat, turn: Turn, more: Partial<TaskState>): TaskState | null {
    const { id } = chat
    const { now, awakeSince } = this.#facts
    const plans = this.#plans().get(id) ?? []
    const lost = plans.findLast(
      ({ status, dueAt }) => status === 'failed' && now - dueAt <= LOST_MS && turn.createdAt <= dueAt,
    )
    if (lost) {
      const detail = lost.reason ? `${lost.title}: ${lost.reason}` : lost.title
      const what = 'Did not look again, as planned'
      return this.#said(id, this.#is('problem', lost.dueAt, what, { detail, ...more }))
    }
    const next = plans.find(({ status }) => status === 'waiting')
    if (next) {
      const { title, reason, createdAt, dueAt } = next
      const time = { waitsFor: 'time' as const, detail: title, until: dueAt, ...more }
      if (dueAt <= now && this.#store.held(id))
        return this.#said(id, this.#is('paused', createdAt, this.#whyHeld(), { detail: title, ...more }))
      if (Math.max(dueAt, awakeSince) + LATE_MS > now || (reason && dueAt + WAITS_MS > now))
        return this.#said(id, this.#is('watches', createdAt, reason ?? 'Looks again later', time))
      const late = { ...time, detail: reason ? `${title}: ${reason}` : title }
      return this.#said(id, this.#is('problem', dueAt, 'Should have looked again by now', late))
    }
    const wake = this.#wakes().get(id)?.[0]
    return wake ? this.#hears(chat, wake, more) : null
  }

  /** A main chat for which news of its tasks waits: it hears that soon, or only once its account can be used again. */
  #hears(chat: Chat, { createdAt }: Wake, more: Partial<TaskState>): TaskState {
    const rules = { botsRules: this.#botsRules, held: () => this.#whyHeld(), now: this.#facts.now }
    const lacks = unheard(this.#store, chat, rules)
    if (!lacks) return this.#is('watches', createdAt, 'Hears soon how its tasks went', { waitsFor: 'tasks', ...more })
    const { is, what, until } = lacks
    const how = { detail: TO_HEAR, ...more }
    if (is === 'paused') return this.#is('paused', createdAt, what, how)
    if (is === 'needs') return this.#is('needs', createdAt, what, { waitsFor: 'you', ...how })
    return this.#is('watches', createdAt, what, { waitsFor: 'limit', ...how, ...(until === null ? {} : { until }) })
  }

  /**
   * What is open in the tasks of a main chat that has ended its own turn, which `waitsFor` says, also where one of them is
   * stopped by a problem. It rests where nothing goes on in any of them until the user does something there. `null`:
   * nothing is open.
   */
  #below(chat: Chat, at: number, more: Partial<TaskState>): TaskState | null {
    const tasks = this.#tasksOf(chat)
    const goesOn = ({ is, rests }: TaskState) => is === 'works' || (is === 'watches' && !rests)
    const open = {
      goOn: tasks.filter(goesOn),
      need: tasks.filter(({ is, rests }) => is === 'needs' || (is === 'watches' && rests)),
      problem: tasks.filter(({ is }) => is === 'problem'),
      paused: tasks.filter(({ is }) => is === 'paused'),
    }
    const all = Object.values(open).flat()
    if (all.length === 0) return null
    const [goOn, need, problem, paused] = [open.goOn, open.need, open.problem, open.paused].map((some) => some.length)
    const of = count(tasks.length, 'task')
    const what = [
      goOn && `${goOn} of its ${of} ${goOn === 1 ? 'goes' : 'go'} on`,
      need && `${need} ${need === 1 ? 'needs' : 'need'} you`,
      problem && `${problem} stopped by a problem`,
      paused && `${paused} paused`,
    ].filter((part) => typeof part === 'string')
    const words = `${goOn ? '' : `Of its ${of}, `}${what.join(', ')}`
    const is = goOn || need ? 'watches' : problem ? 'problem' : 'paused'
    const rests = is === 'watches' && !goOn ? { rests: true as const } : {}
    // Since the last of them stands so, or it has ended its own turn after that.
    const since = Math.max(at, ...(goOn ? open.goOn : all).map((task) => task.at))
    return this.#is(is, since, words, { waitsFor: 'tasks', ...rests, ...more })
  }

  /**
   * Whether a part of the work of a main chat is still to come: a task below it, however deep, goes on, asks something or
   * was stopped by a problem. One whose own pull request is open has done its part, and what is paused leads nobody on.
   */
  #lacksPart(chatId: string, seen = new Set<string>()): boolean {
    seen.add(chatId)
    return (this.#facts.below.get(chatId) ?? []).some((id) => {
      const chat = this.#chats.get(id)
      const state = chat ? this.of(chat) : this.#facts.known.get(id)
      if (!state || seen.has(id)) return false
      const { is, waitsFor, rests } = state
      if (is === 'needs') return waitsFor !== 'pull'
      return is === 'problem' || is === 'works' || (is === 'watches' && !rests) || this.#lacksPart(id, seen)
    })
  }

  /**
   * What it asks the user and nobody has answered: theirs, or somebody else looks at it before them. `null`: nothing.
   * `done`: its main chat has read it and is who passes it on, so that it is only told.
   */
  #asks(chat: Chat): TaskState | null {
    const left = asksLeft(this.#store, chat, this.#log())
    const [first] = left?.asks ?? []
    if (!left || !first) return null
    const { at, asks, turnId, kept, hands } = left
    // What only stands in the log of the bot any more has its choices behind it there.
    const lineOf = ({ text, n } = first) => (n === undefined ? withoutChoices(text) : text)
    const who = kept === 0 && turnId !== null ? this.#looksFirst(chat, turnId, at) : null
    if (who === 'passed') return this.#is('done', at, null, { notes: asks.length })
    if (who) return this.#said(chat.id, this.#is('watches', at, LOOKS_FIRST[who], { waitsFor: who, detail: lineOf() }))
    const what = hands ? 'Waits for something that only you can do' : asksWords(asks.length)
    const waitsFor: WaitsFor = hands ? 'you' : 'answer'
    // They may answer, and nothing stands still until they do, but for what says why it waits. That is said first.
    const late = this.#facts.late?.(chat, this.#log()) ?? {}
    const { goesOn } = late
    const waits = goesOn && asks.find(({ n }) => n === undefined || !goesOn.asks.includes(n))
    const how = { waitsFor, detail: lineOf(waits), asks: { count: asks.length, at }, ...late }
    const until = goesOn && goesOnWithAll(how) ? { until: goesOn.at } : {}
    return this.#said(chat.id, this.#is('needs', at, what, { ...how, ...until }))
  }

  /**
   * Who looks at what a task asks before the user does, for a while at most. `passed`: its main chat did. `null`: nobody.
   */
  #looksFirst(
    { id, workspaceId, status }: Chat,
    turnId: string,
    at: number,
  ): keyof typeof LOOKS_FIRST | 'passed' | null {
    const { chatId: botId, stopped } = this.#bot()
    const lead = status === 'finished' ? this.#store.findWorkspace(workspaceId)?.leadChatId : null
    // One that the user stopped or ended hears nothing of its tasks.
    const main = lead && lead !== botId && !this.#store.stopOf(lead) ? this.#readBy(lead)(turnId) : null
    if (main === 'passed') return main
    if (this.#facts.now - at > LOOKS_MS || this.#isHeld()) return null
    const [run] = this.#store.listDeciderRuns({ chatId: id, limit: 1 })
    // While it only learns it answers nothing, so the user is asked as without it.
    if (run?.turnId === turnId && run.kind === 'next' && run.status === 'thinking' && run.mode === 'on')
      return 'decider'
    if (main) return 'main'
    return !stopped && this.#led().has(id) && isLooked(this.#store, turnId) ? 'bot' : null
  }

  #readBy(leadChatId: string): ReturnType<typeof readBy> {
    const reads = this.#mains.get(leadChatId) ?? readBy(this.#store, leadChatId)
    this.#mains.set(leadChatId, reads)
    return reads
  }

  /**
   * Whether GitHub still has to say what became of the pull request of a turn that ended: a moment ago, or while it gives
   * no answer. Of one that ended before the engine began, what is known counts, so that nobody hears once more after a
   * restart that it is done. `null`: it was asked, or there is nothing to ask.
   */
  #asksGitHub(workspaceId: string, endedAt: number): TaskState | null {
    const { pulls, now, beganAt } = this.#facts
    if (pulls.isOnGitHub(workspaceId) === false || (pulls.askedAt(workspaceId) ?? 0) >= endedAt) return null
    const { silent, list } = this.#github()
    if (silent === null) {
      if (endedAt < beganAt || now - endedAt > ASKS_GITHUB_MS) return null
      return this.#is('watches', endedAt, 'Vecdo asks GitHub about it', { waitsFor: 'github' })
    }
    // Where it never answered, like without a sign-in, nobody waits for it. Nor for a task that pushed nothing, and of one
    // that is open what is known is told with its time.
    const isWaitedFor = endedAt > silent - ROUND_MS && now - endedAt <= SILENT_MS
    if (!isWaitedFor || list.length === 0 || !pulls.hasPushed(workspaceId)) return null
    if (!this.#pullsOf(workspaceId).every(isOver)) return null
    const detail = 'What became of what it pushed is not known yet'
    return this.#is('watches', endedAt, 'GitHub gives no answer', { waitsFor: 'github', detail })
  }
}

/** What is said beside the time when a task goes on, where that says a part of it already. */
const SHORT: Record<string, string> = {
  [WAITS_AT_LIMIT]: 'At its limit',
  [GOES_ON_CHOSEN]: 'With the account that was chosen for it',
}

/** The commands for which an agent waits, as it named them: what they are says more than that they run. */
const commandsOf = (rests: Chat['rests']): string | null =>
  rests?.runs?.map(({ title }) => title.trim()).join('; ') || null

/** When GitHub said how a pull request is, where that was a while ago or it does not answer now. One that ended stays so. */
function asOf(pull: KnownPull, silent: number | null, now: number): Pick<TaskPull, 'asOf'> {
  return !isOver(pull) && (now - pull.at > OLD_MS || silent !== null) ? { asOf: pull.at } : {}
}

function byChat<T extends { chatId: string }>(rows: readonly T[]): Map<string, T[]> {
  const all = new Map<string, T[]>()
  for (const row of rows) all.set(row.chatId, [...(all.get(row.chatId) ?? []), row])
  return all
}
