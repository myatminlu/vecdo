import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Chat, ChatEvent, LeftProgram, TaskState, TurnEvent, Workspace } from '@vecdo/protocol'
import { closesInTime } from './closing.ts'
import { SAME_MS } from './computer.ts'
import type { ComputerEyes } from './computer-look.ts'
import { type EndTimes, type Found, GAP_MS, type Left, LeftPrograms } from './left-programs.ts'
import { inWords, type Named, type Stays } from './left-rules.ts'
import { isInside, realPath } from './platform.ts'
import { type MarkEyes, type Marks, marksOf } from './program-marks.ts'
import type { Store } from './store.ts'

// Stops what the work of a task left running, like a server that its agent started with `nohup`, so that nothing of it
// takes memory and processors for days. What belongs to an agent, a check or a terminal of Vecdo ends with that already.
//
// - Whose something is has to be proven: of a program by its mark (program-marks.ts) and because it began while that chat
//   worked, of a container by the filter of Docker (left-containers.ts). What has no proof, or what Vecdo cannot tell, is
//   never touched, and neither is what left-rules.ts lets stay.
// - Only what others connect to, and only once Vecdo itself has seen for a while that nobody does, that its task does not
//   work and that the user runs no server of their own beside it. What is at work itself stays, and its chat is told once
//   that it still runs.
// - It ends politely, is known by its number and the moment it began right before each signal, and the chat and the log say
//   what it was. Its agent hears of it with the next message, and starts it again when it is needed. A container is only
//   stopped, never removed.
//
// It looks a moment after the engine started, which finds what one before it left, and after each turn that ended, and
// again and again only while something is left. Many servers end each connection at once, so between two looks it also
// asks every few seconds where one has just ended: what nobody saw for half an hour surely was not used.

export interface LeftTimes extends EndTimes {
  /** How long after the start of the engine, and after a turn ended, it looks, and how often again. */
  firstMs: number
  everyMs: number
  /** How often in between it asks where a connection has just ended, which the system keeps for half a minute. */
  watchMs: number
  /** How long nobody used it and its task did not work. */
  restMs: number
  /** Instead of that for what began in a turn that was stopped, and while the computer is short of memory. */
  quickMs: number
  /** How long after the end of its work what the user has not read yet, and may want to look at. */
  unreadMs: number
  /** A task that goes on by itself this soon is at work. */
  soonMs: number
}

const MINUTE = 60_000
export const LEFT_TIMES: LeftTimes = {
  ...{ firstMs: MINUTE, everyMs: 5 * MINUTE, watchMs: 20_000, restMs: 30 * MINUTE, quickMs: 5 * MINUTE },
  ...{ unreadMs: 240 * MINUTE, soonMs: 30 * MINUTE, politeMs: 5_000, endsMs: 15_000, emulatorMs: MINUTE },
}

/** So much of one processor, from one look to the next, is work. A server that nobody uses takes far less. */
const BUSY = 0.25
/** A program of a turn began while it ran, by the same clock. */
const SLACK_MS = 10_000
/** So many of its newest turns say what a task uses. */
const NEWEST_TURNS = 3

/** Nobody watched for longer than this, like while the computer slept: somebody may have used all of it. */
const UNWATCHED_MS = 90_000
/** What nothing but its own end changes is not looked at again and again, nor what would lose its data once that is said. */
const FOR_GOOD: readonly (Stays | null)[] = ['foreign', 'system', 'kept', 'machine', 'elsewhere']
const isOver = ({ left: { stays }, clock: { failed, told } }: Pick<Judged, 'left' | 'clock'>) =>
  failed || FOR_GOOD.includes(stays) || (stays === 'data' && told)
/** How long the end of the engine waits for a look that is in the middle of something. */
const LOOK_ENDS_MS = 5_000

/** What is known of something since it was seen first. */
interface Clock {
  startedAt: number
  ports: readonly number[]
  /** Since when Vecdo has seen that nobody uses it and that its task does not work. */
  since: number
  unread: boolean
  /** Since when it was busy at every look while its task did not work. */
  busySince: number | null
  /** Its chat was told that it still runs, and why Vecdo leaves it. */
  told: boolean
  /** It did not end when it was told to, so it is left alone. */
  failed: boolean
}

/** Something that is left, with all that decides about it. */
interface Judged {
  left: Left
  chat: Chat
  task: Workspace
  clock: Clock
  /** Nobody uses it, it is not at work, and neither are the tasks that it waits for. */
  rests: boolean
  /** Who is connected to it from outside. */
  users: number[]
  dueAt: number
  why: string
  /** The tasks that it waits for, by their ids. */
  of: Set<string>
}

/** What the log says of something that ends. */
type Of = Pick<Judged, 'left' | 'chat'>

type Kept = Pick<
  Store,
  | 'append'
  | 'eventsOf'
  | 'findChat'
  | 'findWorkspace'
  | 'getBot'
  | 'getChat'
  | 'getProject'
  | 'ledByBot'
  | 'listChats'
  | 'listTurns'
  | 'listWorkspaces'
  | 'pass'
  | 'readChat'
  | 'readTurn'
  | 'workingTasks'
>

const span = (ms: number) => {
  const [minutes, hours] = [Math.max(1, Math.floor(ms / MINUTE)), Math.floor(ms / (60 * MINUTE))]
  return hours >= 2 ? `${hours} hours` : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}
const isSame = (one: Left, other: Left) => one.key === other.key && Math.abs(one.startedAt - other.startedAt) <= SAME_MS
const sentence = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`
const isUnread = ({ readSeq = 0, lastSeq }: Chat) => readSeq < lastSeq

/** Those of them that nobody uses but others of them. */
function usedByNobodyElse<T extends { left: Left; users: number[] }>(given: readonly T[]): T[] {
  let all = [...given]
  for (let before = -1; before !== all.length; ) {
    before = all.length
    const ids = new Set(all.flatMap(({ left }) => [...left.ids]))
    all = all.filter(({ users }) => users.every((id) => ids.has(id)))
  }
  return all
}

/** What a part of the computer says is left, like its programs. `null`: nobody can tell. */
export interface LeftSource {
  look(): Promise<Found | null>
}

/** What is left at one moment, of all parts. */
interface Look extends Found {
  /** The folders in which the user runs a server of their own, `null` when nobody can tell. */
  servers: ReadonlySet<string> | null
  /** Every part could be looked at. */
  all: boolean
}
const NOBODY: ReadonlySet<string> = new Set()

export class LeftBehind {
  readonly #eyes: MarkEyes | null
  /** `null`: nothing is left here, like on Windows, or nobody looks, like in most tests. */
  readonly #programs: LeftPrograms | null
  readonly #more: LeftSource[]
  readonly #computer: Pick<ComputerEyes, 'memory'> | null
  readonly #store: Kept
  readonly #marks: Marks
  readonly #stateOf: (chat: Chat) => TaskState | undefined
  readonly #shows: (chatId: string) => boolean
  readonly #now: () => number
  readonly #wait: (ms: number) => Promise<unknown>
  readonly #times: LeftTimes
  /** The folders in which tasks work besides their own: that of Vecdo, and the temporary ones. */
  readonly #places: string[]
  readonly #clocks = new Map<string, Clock>()
  /** What ends now, by its key, so that a look, an archive and the end of the engine never end the same at once. */
  readonly #ending = new Set<string>()
  /** Whether something is left that it watches, and when it last saw where connections had ended. */
  #watches = false
  #watchedAt = 0
  #looking: Promise<void> | null = null
  #timer: NodeJS.Timeout | null = null
  /** When it looks next, and when it does something next. */
  #lookAt = Number.POSITIVE_INFINITY
  #wakeAt = 0
  #closed = false

  constructor(parts: {
    /** `null`: nothing is left here, like on Windows, or nobody looks, like in most tests. */
    eyes: MarkEyes | null
    computer: Pick<ComputerEyes, 'programs' | 'memory'> | null
    /** What else a task can leave, like containers. */
    more?: LeftSource[] | undefined
    store: Kept
    dataDir: string
    stateOf: (chat: Chat) => TaskState | undefined
    /** Whether a client shows a chat right now. */
    shows: (chatId: string) => boolean
    engine?: number | undefined
    now?: (() => number) | undefined
    wait?: ((ms: number) => Promise<unknown>) | undefined
    times?: Partial<LeftTimes> | undefined
  }) {
    const { eyes, computer, dataDir } = parts
    this.#eyes = eyes
    this.#computer = computer
    this.#store = parts.store
    this.#marks = marksOf(dataDir)
    this.#stateOf = parts.stateOf
    this.#shows = parts.shows
    this.#now = parts.now ?? Date.now
    this.#wait = parts.wait ?? ((ms) => sleep(ms))
    this.#times = { ...LEFT_TIMES, ...parts.times }
    this.#places = [dataDir, tmpdir(), '/tmp', '/var/tmp'].flatMap(withReal)
    const programs = {
      ...{ marks: this.#marks, engine: parts.engine ?? process.pid, times: this.#times, wait: this.#wait },
      isPlace: (chatId: string, folder: string) => this.#isPlace(chatId, folder),
      isFromTurn: (chatId: string, started: number) => this.#isFromTurn(chatId, started),
    }
    this.#programs = eyes && computer && new LeftPrograms({ eyes, computer, ...programs })
    this.#more = parts.more ?? []
  }

  /**
   * What the agents and checks of a chat get in their environment, and so all that they start. Nothing in a chat of This
   * computer: what the user has one do there is for the computer, and no work of a task that ends.
   */
  marksFor(chatId: string): Record<string, string> {
    const chat = this.#programs ? this.#store.findChat(chatId) : undefined
    const task = chat && this.#store.findWorkspace(chat.workspaceId)
    return !task || this.#store.getProject(task.projectId).computer ? {} : this.#marks.of(chatId)
  }

  begin(): void {
    this.#plan(this.#times.firstMs)
  }

  /**
   * Before the database closes, and once the agents have ended. `forGood`: nobody looks any more after that, so what
   * nobody uses ends with the engine, whatever the clock says. Else the next engine finds it.
   */
  async close(forGood = false): Promise<void> {
    if (forGood) await this.#quits()
    this.#closed = true
    if (this.#timer) clearTimeout(this.#timer)
    await closesInTime(this.#looking ?? Promise.resolve(), LOOK_ENDS_MS)
  }

  heard({ event }: Pick<ChatEvent, 'event'>): void {
    if (/^turn\.(finished|failed|stopped|paused)$/.test(event.type)) this.#plan(this.#times.firstMs)
  }

  /** Looks in so long, if it does not before. */
  #plan(inMs: number): void {
    this.#lookAt = Math.min(this.#lookAt, this.#now() + inMs)
    this.#setTimer()
  }

  /** For the next look, and before it for where connections ended. */
  #setTimer(): void {
    const now = this.#now()
    const at = this.#watches ? Math.min(this.#lookAt, now + this.#times.watchMs) : this.#lookAt
    if (this.#closed || !this.#programs || at === Number.POSITIVE_INFINITY) return
    if (this.#timer && this.#wakeAt <= at) return
    if (this.#timer) clearTimeout(this.#timer)
    this.#wakeAt = at
    this.#timer = setTimeout(
      () => {
        this.#timer = null
        void this.#wake().finally(() => this.#setTimer())
      },
      Math.max(0, at - now),
    )
    this.#timer.unref()
  }

  async #wake(): Promise<void> {
    if (this.#watches) await this.#watch()
    if (this.#now() >= this.#lookAt) await this.look()
  }

  /** Whose port somebody was connected to until a moment ago is used. */
  async #watch(): Promise<void> {
    const ports = await this.#eyes?.ended().catch(() => null)
    if (!ports || this.#beginsAnew()) return
    const now = this.#now()
    this.#watchedAt = now
    for (const clock of this.#clocks.values()) if (clock.ports.some((port) => ports.has(port))) clock.since = now
  }

  /** Where nobody watched for a while, like while the computer slept, nobody knows what was used: all clocks begin anew. */
  #beginsAnew(): boolean {
    const now = this.#now()
    if (this.#watches && now >= this.#watchedAt && now - this.#watchedAt <= UNWATCHED_MS) return false
    this.#watchedAt = now
    for (const clock of this.#clocks.values()) clock.since = now
    return true
  }

  /** Looks once at what is left, and stops what nobody needs any more. */
  look(): Promise<void> {
    this.#looking ??= this.#lookOnce()
      .catch((error) => console.error('What tasks left running could not be looked at', error))
      .finally(() => {
        this.#looking = null
      })
    return this.#looking
  }

  async #lookOnce(): Promise<void> {
    this.#lookAt = Number.POSITIVE_INFINITY
    this.#beginsAnew()
    const found = await this.#found()
    const isShort = found.left.length > 0 && (await this.#computer?.memory().catch(() => null))?.short === true
    if (this.#closed) return
    const judged = this.#judge(found, isShort)
    // What could not be looked at is not forgotten, but of what ended nothing is kept.
    if (found.all)
      for (const key of this.#clocks.keys()) if (!judged.some(({ left }) => left.key === key)) this.#clocks.delete(key)
    for (const one of judged) this.#tellStays(one)
    const planned = this.#going(judged)
    if (planned.length > 0) {
      // Once more, because the first look is old by now, like when somebody connected meanwhile.
      const again = await this.#found()
      if (this.#closed) return
      const going = this.#going(this.#judge(again, isShort))
      await this.#end(going.filter(({ left }) => planned.some((one) => isSame(one.left, left))))
    }
    const open = judged.filter((one) => !isOver(one))
    this.#watches = open.length > 0 || (!found.all && this.#clocks.size > 0)
    if (!this.#watches && found.all) return
    const now = this.#now()
    const due = open.map(({ dueAt }) => dueAt - now).filter((ms) => ms > 0)
    // Only a second look says how busy something is.
    const isSoon = isShort || open.some(({ left }) => left.cores === null)
    this.#plan(isSoon ? this.#times.firstMs : Math.max(this.#times.firstMs, Math.min(this.#times.everyMs, ...due)))
  }

  async #found(): Promise<Look> {
    const found: (Found | null)[] = []
    // One after the other, and one that fails, like a Docker that does not answer, holds up no other.
    for (const source of this.#programs ? [this.#programs, ...this.#more] : [])
      found.push(await source.look().catch(() => null))
    const seen = found.filter((one) => one !== null)
    const left = seen.flatMap((one) => one.left)
    return {
      ...{ left, apps: new Set(seen.flatMap(({ apps }) => [...apps])), all: seen.length === found.length },
      servers: left.length > 0 ? ((await this.#programs?.servers()) ?? null) : NOBODY,
    }
  }

  /** Each thing that is left, with what speaks for and against it. Its clock begins anew while somebody needs it. */
  #judge({ left, apps, servers }: Look, isShort: boolean): Judged[] {
    if (left.length === 0) return []
    const now = this.#now()
    const { restMs, quickMs, unreadMs } = this.#times
    const chats = new Map(this.#store.listChats().map((chat) => [chat.id, chat]))
    const byTask = Map.groupBy(chats.values(), ({ workspaceId }) => workspaceId)
    const tasks = new Map(this.#store.listWorkspaces().map((task) => [task.id, task]))
    const ids = new Set(left.flatMap((one) => [...one.ids]))
    const shared = new Set(left.filter((one) => one.shared).map(({ chatId }) => chatId))
    return left.flatMap((one): Judged[] => {
      const chat = chats.get(one.chatId)
      const task = chat && tasks.get(chat.workspaceId)
      // Of a task that was deleted, where nobody could be told of it.
      if (!chat || !task) return []
      const all = one.ofProject ? [...tasks.values()].filter(({ projectId }) => projectId === task.projectId) : [task]
      const of = all.filter(({ archivedAt }) => archivedAt === null).map(({ id }) => id)
      const works = of.some((id) => byTask.get(id)?.some((each) => this.#goesOn(each)))
      const own = byTask.get(task.id) ?? []
      const lead = this.#leadOf(task, chats, tasks)
      // The pages in the browser of the app go on in the background, so they count as looked at only on the screen.
      const isShown = [...own, ...(lead ? [lead] : [])].some(({ id }) => this.#shows(id))
      const users = [...one.users].filter((id) => isShown || !apps.has(id))
      // Before a terminal or a window somebody may sit, and they used it until that is gone.
      const isSeen = one.stays === 'terminal' || one.stays === 'window'
      const isUsed =
        isSeen || shared.has(chat.id) || users.some((id) => !ids.has(id)) || this.#isServed(one, task, all, servers)
      const isBusy = (one.cores ?? 0) >= BUSY
      // What a main chat split off it reads itself, and the user reads that one (`#isNamed`).
      const unread = !lead && isUnread(chat) && task.automationId === null && !this.#store.ledByBot(chat.id)

      const clock = this.#clockOf(one, now)
      const rests = !works && !isUsed && !isBusy
      if (!rests || (clock.unread && !unread)) clock.since = now
      clock.unread = unread
      clock.busySince = isBusy && !works ? (clock.busySince ?? now) : null

      const isPut = task.archivedAt !== null
      const isStopped = chat.status === 'stopped' && one.startedAt >= (chat.lastTurn?.createdAt ?? now) - SLACK_MS
      const rested = `nobody had used it for ${span(now - clock.since)}`
      const [wait, why] = isPut
        ? [0, 'because the task is archived']
        : isStopped
          ? [quickMs, 'because the work was stopped']
          : isShort
            ? [unread ? restMs : quickMs, `because this computer is short of memory and ${rested}`]
            : [restMs, `because ${rested}`]
      const notBefore = unread && !isPut && !isStopped && !isShort ? (chat.lastTurn?.endedAt ?? now) + unreadMs : 0
      const dueAt = Math.max(clock.since + wait, notBefore)
      return [{ left: one, chat, task, clock, rests, users, dueAt, why, of: new Set(of) }]
    })
  }

  /** Whether a chat works, waits for its turn, or goes on by itself soon. */
  #goesOn(chat: Chat): boolean {
    if (chat.status === 'running' || chat.status === 'waiting' || chat.lined) return true
    const until = this.#stateOf(chat)?.until
    return until !== undefined && until <= this.#now() + this.#times.soonMs
  }

  /**
   * Whether the user runs a server of their own where these tasks work, or for what a whole project uses in its folders
   * too: that one may need what a task left, like its database, also while it is not connected to it.
   */
  #isServed(
    { ofProject }: Left,
    { projectId }: Workspace,
    tasks: readonly Workspace[],
    servers: Look['servers'],
  ): boolean {
    if (!servers || servers.size === 0) return servers === null
    const { path, repositories } = this.#store.getProject(projectId)
    const places = [...tasks.flatMap(foldersOf), ...(ofProject ? [path, ...repositories].flatMap(withReal) : [])]
    return [...servers].some((folder) => places.some((place) => isInside(place, folder)))
  }

  #clockOf({ key, startedAt, ports }: Left, now: number): Clock {
    const known = this.#clocks.get(key)
    if (known && Math.abs(known.startedAt - startedAt) <= SAME_MS && known.since <= now)
      return Object.assign(known, { ports })
    const clock = { startedAt, ports, since: now, unread: false, busySince: null, told: false, failed: false }
    this.#clocks.set(key, clock)
    return clock
  }

  /** The chat that leads all of the work that a task is a part of, which the user reads. Never that of Vecdo Bot. */
  #leadOf(task: Workspace, chats: ReadonlyMap<string, Chat>, tasks: ReadonlyMap<string, Workspace>): Chat | null {
    const { chatId: bot } = this.#store.getBot()
    let lead: Chat | null = null
    const passed = new Set<string>()
    for (let at: Workspace | undefined = task; at?.leadChatId && at.leadChatId !== bot && !passed.has(at.id); ) {
      passed.add(at.id)
      const up: Chat | undefined = chats.get(at.leadChatId)
      lead = up ?? lead
      at = up && tasks.get(up.workspaceId)
    }
    return lead
  }

  /** Whether the chat worked when a program began. Else somebody else began it, with a mark that it got somehow. */
  #isFromTurn(chatId: string, started: number): boolean {
    const chat = this.#store.findChat(chatId)
    const before = chat
      ? this.#store
          .listTurns(chat.workspaceId)
          .filter((turn) => turn.chatId === chatId && turn.createdAt - SLACK_MS <= started)
      : []
    if (before.some(({ endedAt }) => started <= (endedAt ?? this.#now()) + SLACK_MS)) return true
    // The checks and the review before a merge, which run after the end of its last turn.
    const last = before.at(-1)
    const steps = last ? this.#store.eventsOf(last.id).filter(({ at }) => at <= started + SLACK_MS) : []
    const step = steps.findLast(({ event }) => /^(check|review)\.(started|finished)$/.test(event.type))
    return step !== undefined && (step.event.type.endsWith('.started') || step.at >= started - SLACK_MS)
  }

  #isPlace(chatId: string, folder: string): boolean {
    const chat = this.#store.findChat(chatId)
    const task = chat && this.#store.findWorkspace(chat.workspaceId)
    return [...(task ? foldersOf(task) : []), ...this.#places].some((place) => isInside(place, folder))
  }

  /** Those whose time is over, and of which it is known that they are not at work. `now`: whatever the clock says. */
  #going(judged: readonly Judged[], now = false): Judged[] {
    const at = this.#now()
    const over = judged.filter(
      ({ left: { stays, cores }, rests, clock, dueAt }) =>
        stays === null && cores !== null && rests && !clock.failed && (now || dueAt <= at),
    )
    return usedByNobodyElse(
      over.filter((one) => {
        if (!this.#isNamed(one)) return true
        one.clock.since = at
        return false
      }),
    )
  }

  /**
   * Whether one of its ports, or what only who uses it writes, stands in what another task did lately, which works now and
   * may use it without being connected at the moment of a look, or in what the main chat of its work did, which the user
   * has not read yet and may look at then.
   */
  #isNamed({ left, task, of }: Judged): boolean {
    const ports = left.named.flatMap((one) => one.ports)
    if (ports.length + left.words.length === 0) return false
    const any = [...ports.map((port) => `(?<!\\d)${port}(?!\\d)`), ...left.words.map((word) => `\\b${word}\\b`)]
    const name = new RegExp(any.join('|'), 'i')
    // A new line is no letter before a word, as it would be in JSON.
    const isIn = (event: TurnEvent) => name.test(JSON.stringify(event).replaceAll(/\\[nrt]/g, ' '))
    const working = this.#store.workingTasks()
    const tasks = this.#store.listWorkspaces()
    const chats = new Map(this.#store.listChats().map((chat) => [chat.id, chat]))
    const lead = this.#leadOf(task, chats, new Map(tasks.map((one) => [one.id, one])))
    const isToRead = lead && isUnread(lead) && (lead.lastTurn?.endedAt ?? 0) + this.#times.unreadMs > this.#now()
    return tasks
      .filter(({ id }) => (working.has(id) && !of.has(id)) || (isToRead && id === lead.workspaceId))
      .some(({ id }) =>
        this.#store
          .listTurns(id)
          .slice(-NEWEST_TURNS)
          .some((turn) => this.#store.readTurn(turn.id).some(isIn)),
      )
  }

  /** Stops these, and says in the chat of each and in the log what it was. */
  async #end(going: readonly Judged[], why?: string): Promise<void> {
    const byChat = Map.groupBy(going, ({ chat }) => chat.id)
    await Promise.all(
      [...byChat.values()].map(async (all) => {
        const first = all[0] as Judged
        const because = why ?? first.why
        const ended = await Promise.all(
          all.map(async (one) => {
            const is = await this.#stop(one, because, () => !this.#closed && this.#rests(one.of), why !== undefined)
            if (is === false) one.clock.failed = true
            return { named: one.left.named, is }
          }),
        )
        const of = (is: boolean) => ended.filter((one) => one.is === is).flatMap(({ named }) => named)
        const [gone, there] = [of(true), of(false)]
        if (gone.length + there.length === 0) return
        const again = ' Write here when you need it again, and its agent starts it.'
        const text = [
          gone.length > 0
            ? `Vecdo stopped what this task had left running, ${because}: ${inWords(gone)}.${first.task.archivedAt === null ? again : ''}`
            : '',
          there.length > 0 ? `What this task had left running did not end: ${inWords(there)}.` : '',
        ]
        this.#tell(first.chat, text.filter(Boolean).join(' '), [...toldOf(gone, true), ...toldOf(there, false)])
      }),
    )
  }

  /** Ends one of them, with what the log says of it. `null`: nothing was done, also where it ends already. */
  async #stop(one: Of, why: string, may: () => boolean, soon: boolean): Promise<boolean | null> {
    const { key, end } = one.left
    if (this.#ending.has(key)) return null
    this.#ending.add(key)
    try {
      return await end(() => may() && this.#note(one, why), soon)
    } finally {
      this.#ending.delete(key)
    }
  }

  /** Whether none of these tasks works, by the store alone: asked in the same moment as the first signal goes out. */
  #rests(of: ReadonlySet<string>): boolean {
    return [...this.#store.workingTasks()].every((id) => !of.has(id))
  }

  /** Writes into the log what ends now, before it does, so that the log has it also when the engine ends meanwhile. */
  #note({ left, chat }: Of, why: string): true {
    const title = `Stop ${inWords(left.named)}?`
    if (chat.lastTurn)
      this.#store.pass(chat.lastTurn, { category: 'tool', title, detail: sentence(why), by: 'left' }, null)
    return true
  }

  /** What Vecdo leaves although it takes something and nobody uses it, it says once: what may be at work, or has data. */
  #tellStays({ left: { named, stays, cores }, chat, clock, rests, dueAt }: Judged): void {
    const now = this.#now()
    const isBusy = clock.busySince !== null && now - clock.busySince >= this.#times.restMs
    const many = (cores ?? 0) < 1.5 ? 'a processor' : `about ${Math.round(cores ?? 0)} processors`
    const why =
      isBusy && (stays === null || stays === 'job')
        ? `which keeps ${many} busy. Vecdo leaves it, because it may be at work.`
        : stays === 'data' && rests && dueAt <= now
          ? 'which nobody uses now. Vecdo leaves it, because its data goes once it stops.'
          : null
    if (why === null || clock.told) return
    clock.told = true
    const text = `Still running from this task: ${inWords(named)}, ${why} Write here when its agent should stop it.`
    this.#tell(chat, text, toldOf(named, false))
  }

  /** Says something in a chat that nobody asked for, so one that the user has read stays read. */
  #tell({ id, lastTurn }: Chat, text: string, programs: LeftProgram[]): void {
    if (!lastTurn || this.#closed || !this.#store.findChat(id)) return
    const before = this.#store.getChat(id)
    this.#store.append(lastTurn, { type: 'notice', text, programs })
    if (!isUnread(before)) this.#store.readChat(id, this.#store.getChat(id).lastSeq)
  }

  /**
   * Before the folders of a task go: what works in them ends, also what nobody can connect to, like a program that waits
   * for changes of files. But not what is at work or connected to another computer, which may write elsewhere, nor what
   * somebody uses, or what all tasks of its project use while another one works: that ends once nobody does. It never
   * fails, and takes some seconds at most.
   */
  async leaves({ id, projectId, path, repositories }: Workspace): Promise<void> {
    try {
      const folders = foldersOf({ path, repositories })
      const chats = new Map(this.#store.listChats(id).map((chat) => [chat.id, chat]))
      const isForOthers = () =>
        this.#store
          .listWorkspaces()
          .filter((one) => one.projectId === projectId && one.id !== id && one.archivedAt === null)
          .some((one) => this.#store.listChats(one.id).some((chat) => this.#goesOn(chat)))
      const its = async () => {
        const { left, apps } = await this.#found()
        return left.flatMap((one) => {
          const chat = chats.get(one.chatId)
          const isIn = folders.some((folder) => one.folder !== null && isInside(folder, one.folder))
          if (!chat || !isIn || one.shared || !(one.stays === null || one.stays === 'job')) return []
          if (one.ofProject && isForOthers()) return []
          return [{ left: one, chat, users: [...one.users].filter((user) => !apps.has(user)) }]
        })
      }
      if (chats.size === 0 || (await its()).length === 0) return
      // Only two looks say whether something is at work.
      await this.#wait(GAP_MS)
      const going = usedByNobodyElse((await its()).filter(({ left }) => left.cores !== null && left.cores < BUSY))
      const why = 'because the folders of the task go'
      await Promise.all(going.map((one) => this.#stop(one, why, () => true, true)))
    } catch (error) {
      console.error(`What task ${id} left running could not be looked at`, error)
    }
  }

  async #quits(): Promise<void> {
    try {
      const look = async () => this.#judge(await this.#found(), false)
      if ((await look()).length === 0) return
      await this.#wait(GAP_MS)
      await this.#end(this.#going(await look(), true), 'because Vecdo ended')
    } catch (error) {
      console.error('What tasks left running could not be stopped', error)
    }
  }
}

const toldOf = (all: readonly Named[], ended: boolean): LeftProgram[] => all.map((one) => ({ ...one, ended }))

/** The folders of a task, also by their names without the links in their paths, which the system says. */
const foldersOf = ({ path, repositories }: Pick<Workspace, 'path' | 'repositories'>): string[] =>
  [path, ...repositories.map((one) => one.path)].flatMap(withReal)

function withReal(path: string): string[] {
  try {
    return [path, realPath(path)]
  } catch {
    return [path] // it is gone
  }
}
