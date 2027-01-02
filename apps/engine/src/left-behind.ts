import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type Chat,
  type ChatEvent,
  type LeftProgram,
  leftWords,
  RequestError,
  type TaskState,
  type Workspace,
} from '@vecdo/protocol'
import { closesInTime } from './closing.ts'
import { SAME_MS } from './computer.ts'
import type { ComputerEyes } from './computer-look.ts'
import { type EndTimes, type Found, GAP_MS, type Left, LeftPrograms } from './left-programs.ts'
import type { Named, Stays } from './left-rules.ts'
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
// - A database is asked through servers, and these let their connections to it go while nobody asks them. So it is used for
//   as long as one that may ask it is, and ends only after all of them.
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
  /** Instead of that for what began in a turn that the user stopped, of a task that is archived, and while memory is short. */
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
/** What ends only with the last task of its project, or never: its chat is told once that it runs, and why. */
const SAID = ['data', 'socket']
const isOver = ({ stays, clock: { failed, told } }: Pick<Judged, 'stays' | 'clock'>) =>
  failed || FOR_GOOD.includes(stays) || (told && SAID.includes(stays ?? ''))
/** What somebody has before them, or has a part in. */
const IN_HAND = ['terminal', 'window', 'guest']
/** What the user may end by hand besides what nothing speaks against: a task surely started all of it. */
const BY_HAND: readonly (Stays | null)[] = [null, 'job', 'data', 'socket', 'kept']
/** How long the end of the engine waits for a look that is in the middle of something. */
const LOOK_ENDS_MS = 5_000

/** What is known of something since it was seen first. */
interface Clock {
  startedAt: number
  ports: readonly number[]
  /** Since when Vecdo has seen that nobody uses it and that its task does not work, and whether it was so the last time. */
  since: number
  rested: boolean
  unread: boolean
  /** Since when it was busy at every look while its task did not work. */
  busySince: number | null
  /** Its chat was told that it still runs, and why Vecdo leaves it. */
  told: boolean
  /** It did not end when it was told to, so it is left alone. */
  failed: boolean
  /** Another task named it when its time was over, and has done so at every look since. */
  named: boolean
}

/** Something that is left, and who needs it. */
interface Needed {
  left: Left
  /** `null`: its task was deleted, and with it all that could be told of it. */
  chat: Chat | null
  task: Workspace
  clock: Clock
  /** Why it stays, now that it is known which tasks are there to need it. */
  stays: Stays | null
  /** The tasks that it waits for, by their ids. */
  of: Set<string>
  /** Who is connected to it from outside. */
  users: number[]
  /** Of a database: what else of its project is left and may ask it, also where it is not connected to it now. */
  askedBy: Left[]
  /** The user may still want to look at it, because they have not read its chat yet. */
  unread: boolean
  /** Nobody uses it, it is not at work, and neither are the tasks that it waits for. */
  rests: boolean
}

/** The same once it is known when it may end, and why. */
interface Judged extends Needed {
  dueAt: number
  why: string
}

/** What is asked of something before it ends, and what the log says of it. */
type Of = Pick<Judged, 'left' | 'chat' | 'users' | 'askedBy'>
/** `why`: what the log says, and `null` where it needs no word, because the user does it. */
type Stops = Of & { why: string | null; may: () => boolean }

type Kept = Pick<
  Store,
  | 'append'
  | 'deletedTaskOf'
  | 'eventsOf'
  | 'findChat'
  | 'findWorkspace'
  | 'getBot'
  | 'getChat'
  | 'getProject'
  | 'getSettings'
  | 'ledByBot'
  | 'listChats'
  | 'listProjects'
  | 'listTurns'
  | 'listWorkspaces'
  | 'pass'
  | 'readChat'
  | 'readTurn'
  | 'stoppedByAgent'
  | 'workingTasks'
>

const span = (ms: number) => {
  const [minutes, hours] = [Math.max(1, Math.floor(ms / MINUTE)), Math.floor(ms / (60 * MINUTE))]
  return hours >= 2 ? `${hours} hours` : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}
const sentence = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`
const isUnread = ({ readSeq = 0, lastSeq }: Chat) => readSeq < lastSeq
const isBusy = ({ cores }: Left) => (cores ?? 0) >= BUSY
/** What a client names something by, as long as it runs. */
const idOf = ({ key, startedAt }: Left) => `${key} ${startedAt}`
function isIt(id: string, { key, startedAt }: Left): boolean {
  const at = id.lastIndexOf(' ')
  return id.slice(0, at) === key && Math.abs(Number(id.slice(at + 1)) - startedAt) <= SAME_MS
}

/** What else of the project of a database is left and may ask it: what serves something else, and what is at work. */
function askersOf(base: Left, projects: ReadonlyMap<Left, string>): Left[] {
  const isAsker = (one: Left) => one !== base && one.asks && (one.ports.length > 0 || isBusy(one))
  const isOfIts = (one: Left) => projects.get(one) === projects.get(base)
  return base.isBase ? [...projects.keys()].filter((one) => isAsker(one) && isOfIts(one)) : []
}

/** Those of them that nobody uses, or may ask, but others of them. */
function usedByNobodyElse<T extends Of>(given: readonly T[]): T[] {
  let all = [...given]
  for (let before = -1; before !== all.length; ) {
    before = all.length
    const ids = new Set(all.flatMap(({ left }) => [...left.ids]))
    const going = new Set(all.map(({ left }) => left))
    all = all.filter((one) => one.users.every((id) => ids.has(id)) && one.askedBy.every((other) => going.has(other)))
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

  /** When the engine starts, and when the user changed a setting. */
  begin(): void {
    this.#plan(this.#times.firstMs)
  }

  /** Whether anything ends by itself. */
  get #isOn(): boolean {
    return this.#store.getSettings().leftRunning?.ends !== false
  }

  /**
   * Before the database closes, and once the agents have ended. `forGood`: nobody looks any more after that, so what
   * nobody uses ends with the engine, whatever the clock says. Else the next engine finds it.
   */
  async close(forGood = false): Promise<void> {
    if (forGood && this.#isOn) await this.#quits()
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
    const inMs = this.#lookAt - this.#now()
    // No look is planned further ahead than these, unless the clock of the computer was put back since.
    if (inMs <= 0 || inMs > Math.max(this.#times.firstMs, this.#times.everyMs)) await this.look()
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
      .catch((error) => {
        console.error('What tasks left running could not be looked at', error)
        // Something may be left all the same.
        this.#plan(this.#times.everyMs)
      })
      .finally(() => {
        this.#looking = null
      })
    return this.#looking
  }

  async #lookOnce(): Promise<void> {
    this.#lookAt = Number.POSITIVE_INFINITY
    if (!this.#isOn) {
      this.#watches = false
      return
    }
    this.#beginsAnew()
    const found = await this.#found()
    const isShort = found.left.length > 0 && (await this.#computer?.memory().catch(() => null))?.short === true
    if (this.#closed) return
    const judged = this.#judge(found, isShort)
    // What could not be looked at is not forgotten, but of what ended nothing is kept.
    if (found.all)
      for (const key of this.#clocks.keys()) if (!judged.some(({ left }) => left.key === key)) this.#clocks.delete(key)
    for (const one of judged) this.#tellStays(one)
    if (this.#going(judged).length > 0) {
      // Once more, because the first look is old by now, like when somebody connected meanwhile. What only this one finds
      // has a clock that begins now.
      const again = await this.#found()
      if (this.#closed) return
      await this.#end(this.#going(this.#judge(again, isShort)))
    }
    const open = judged.filter((one) => !isOver(one))
    this.#watches = open.length > 0 || (!found.all && this.#clocks.size > 0)
    if (!this.#watches && found.all) return
    const now = this.#now()
    const due = open.map(({ dueAt }) => dueAt - now).filter((ms) => ms > 0)
    const { firstMs, everyMs } = this.#times
    // Only a second look says how busy something is.
    const isSoon = open.some(({ left }) => left.cores === null)
    this.#plan(isSoon ? firstMs : Math.max(firstMs, Math.min(everyMs, ...due)))
  }

  async #found(more: readonly LeftSource[] = this.#more): Promise<Look> {
    const seen = await this.#seen(more)
    return { ...seen, servers: seen.left.length > 0 ? ((await this.#programs?.servers()) ?? null) : NOBODY }
  }

  async #seen(more: readonly LeftSource[] = this.#more): Promise<Omit<Look, 'servers'>> {
    const found: (Found | null)[] = []
    // One after the other, and one that fails, like a Docker that does not answer, holds up no other.
    for (const source of this.#programs ? [this.#programs, ...more] : [])
      found.push(await source.look().catch(() => null))
    const seen = found.filter((one) => one !== null)
    const apps = new Set(seen.flatMap((one) => [...one.apps]))
    return { left: seen.flatMap((one) => one.left), apps, all: seen.length === found.length }
  }

  /** What the user can stop by hand, by the task that started it, for the tab Computer. */
  async list(): Promise<Map<string, LeftProgram[]>> {
    const { left } = await this.#seen()
    const mine = left.filter(({ stays }) => BY_HAND.includes(stays))
    const byTask = Map.groupBy(mine, ({ chatId }) => this.#taskOf(chatId)?.id ?? '')
    return new Map([...byTask].map(([task, all]) => [task, all.flatMap((one) => toldOf(one, false))]))
  }

  /**
   * The user ends these now, whatever the clock says and whoever uses them, and the chat of each says so. Nothing ends of
   * which Vecdo cannot tell that a task started all of it. `data`: also what may lose its data. `byBot`: Vecdo Bot does it
   * for them, because they wrote so.
   */
  async stop(ids: readonly string[], { data = false, byBot = false } = {}): Promise<LeftProgram[]> {
    const judged = this.#judge(await this.#found(), false)
    const its = judged.filter(({ left }) => ids.some((id) => isIt(id, left)))
    const wordsOf = (all: readonly Judged[]) => leftWords(all.flatMap(({ left }) => left.named))
    if (its.length === 0) throw new RequestError('not_found', 'It does not run any more.')
    const others = its.filter(({ left }) => !BY_HAND.includes(left.stays))
    if (others.length > 0)
      throw new RequestError('invalid', `Somebody else has a part in ${wordsOf(others)}, so Vecdo does not stop it.`)
    const loses = its.filter(({ left }) => left.stays === 'data')
    if (loses.length > 0 && !data)
      throw new RequestError('invalid', `The data of ${wordsOf(loses)} may be gone once it stops.`)
    const now = new Set(its.map(({ left }) => left))
    const how = { why: null, may: () => !this.#closed }
    const stops = its.map((one) => ({ ...one, askedBy: one.askedBy.filter((other) => now.has(other)), ...how }))
    const ended = await this.#stopAll(stops, true)
    for (const all of Map.groupBy(its, ({ left }) => left.chatId).values()) {
      const [gone, there] = partsOf(all, ended)
      const said =
        gone.length > 0
          ? `${byBot ? 'Vecdo Bot' : 'You'} stopped ${wordsOf(gone)}${byBot ? ', as you wrote' : ''}.`
          : ''
      this.#tellOf(all[0]?.chat ?? null, said, gone, there, true)
    }
    return its.flatMap(({ left }) => toldOf(left, ended.get(left) === true))
  }

  /** Each thing that is left, with what speaks for and against it. Its clock begins anew while somebody needs it. */
  #judge({ left, apps, servers }: Look, isShort: boolean): Judged[] {
    if (left.length === 0) return []
    const now = this.#now()
    const chats = new Map(this.#store.listChats().map((chat) => [chat.id, chat]))
    const byTask = Map.groupBy(chats.values(), ({ workspaceId }) => workspaceId)
    const tasks = new Map(this.#store.listWorkspaces().map((task) => [task.id, task]))
    const ids = new Set(left.flatMap((one) => [...one.ids]))
    const shared = new Set(left.filter((one) => one.shared).map(({ chatId }) => chatId))
    const wasNamed = left.filter((one) => this.#clocks.get(one.key)?.named)
    const isNamed = this.#named(wasNamed, chats, tasks)
    const needed = left.flatMap((one): Needed[] => {
      const chat = chats.get(one.chatId) ?? null
      const task = chat ? tasks.get(chat.workspaceId) : this.#store.deletedTaskOf(one.chatId)
      // Of a chat that nobody knows.
      if (!task) return []
      const all = [...tasks.values()].filter(({ id, projectId }) =>
        one.ofProject ? projectId === task.projectId : id === task.id,
      )
      const of = all.filter(({ archivedAt }) => archivedAt === null).map(({ id }) => id)
      const works = of.some((id) => byTask.get(id)?.some((each) => this.#goesOn(each)))
      const own = byTask.get(task.id) ?? []
      const lead = this.#leadOf(task, chats, tasks)
      // The pages in the browser of the app go on in the background, so they count as looked at only on the screen.
      const isShown = [...own, ...(lead ? [lead] : [])].some(({ id }) => this.#shows(id))
      const users = [...one.users].filter((id) => isShown || !apps.has(id))
      const isUsed =
        IN_HAND.includes(one.stays ?? '') ||
        shared.has(one.chatId) ||
        users.some((id) => !ids.has(id)) ||
        isNamed.has(one) ||
        this.#isServed(one, task, all, servers)
      // What a main chat split off it reads itself, and the user reads that one (`#named`).
      const isToRead = chat !== null && !lead && isUnread(chat)
      const unread = isToRead && task.automationId === null && !this.#store.ledByBot(chat.id)
      const clock = this.#clockOf(one, now)
      clock.busySince = isBusy(one) && !works ? (clock.busySince ?? now) : null
      clock.named = isNamed.has(one)
      // Once no task of its project is left, nobody is there who would ask it by its socket.
      const stays = one.stays === 'socket' && of.length === 0 ? null : one.stays
      const rests = !works && !isUsed && !isBusy(one)
      return [{ left: one, chat, task, clock, stays, of: new Set(of), users, askedBy: [], unread, rests }]
    })
    const projects = new Map(needed.map(({ left, task }) => [left, task.projectId]))
    const inUse = new Set(needed.filter(({ rests }) => !rests).map(({ left }) => left))
    return needed.map((one) => {
      const askedBy = askersOf(one.left, projects)
      const rests = one.rests && !askedBy.some((other) => inUse.has(other))
      return this.#timed({ ...one, askedBy, rests }, now, isShort)
    })
  }

  /** When something may end, and why. Its clock begins anew while somebody needs it, and once the user has read its chat. */
  #timed(one: Needed, now: number, isShort: boolean): Judged {
    const { left, chat, clock, unread, rests } = one
    const { restMs, quickMs, unreadMs } = this.#times
    // It counts from the first look at which nobody needs it: until right before that somebody may have.
    if (!rests || !clock.rested || (clock.unread && !unread)) clock.since = now
    Object.assign(clock, { rested: rests, unread })
    const isPut = one.of.size === 0
    const isOfTurn = left.startedAt >= (chat?.lastTurn?.createdAt ?? now) - SLACK_MS
    const isStopped = chat?.status === 'stopped' && isOfTurn && !this.#store.stoppedByAgent([chat]).has(chat.id)
    const rested = `nobody had used it for ${span(now - clock.since)}`
    const [wait, why] = isPut
      ? [quickMs, `because ${left.ofProject ? 'all tasks that could use it are' : 'the task is'} archived`]
      : isStopped
        ? [quickMs, 'because the work was stopped']
        : isShort
          ? [unread ? restMs : quickMs, `because this computer is short of memory and ${rested}`]
          : [restMs, `because ${rested}`]
    const notBefore = unread && !isPut && !isStopped && !isShort ? (chat?.lastTurn?.endedAt ?? now) + unreadMs : 0
    return { ...one, why, dueAt: Math.max(clock.since + wait, notBefore) }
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
    // None when the project was removed with all of its tasks.
    const project = ofProject ? this.#store.listProjects().find(({ id }) => id === projectId) : undefined
    const its = project ? [project.path, ...project.repositories].flatMap(withReal) : []
    const places = [...tasks.flatMap(foldersOf), ...its]
    return [...servers].some((folder) => places.some((place) => isInside(place, folder)))
  }

  #clockOf({ key, startedAt, ports }: Left, now: number): Clock {
    const known = this.#clocks.get(key)
    if (known && Math.abs(known.startedAt - startedAt) <= SAME_MS) return Object.assign(known, { ports })
    const is = { rested: false, unread: false, busySince: null, told: false, failed: false, named: false }
    const clock: Clock = { startedAt, ports, since: now, ...is }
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
    const task = this.#taskOf(chatId)
    const before = task
      ? this.#store.listTurns(task.id).filter((turn) => turn.chatId === chatId && turn.createdAt - SLACK_MS <= started)
      : []
    if (before.some(({ endedAt }) => started <= (endedAt ?? this.#now()) + SLACK_MS)) return true
    // The checks and the review before a merge, which run after the end of its last turn.
    const last = before.at(-1)
    const steps = last ? this.#store.eventsOf(last.id).filter(({ at }) => at <= started + SLACK_MS) : []
    const step = steps.findLast(({ event }) => /^(check|review)\.(started|finished)$/.test(event.type))
    return step !== undefined && (step.event.type.endsWith('.started') || step.at >= started - SLACK_MS)
  }

  #isPlace(chatId: string, folder: string): boolean {
    const task = this.#taskOf(chatId)
    return [...(task ? foldersOf(task) : []), ...this.#places].some((place) => isInside(place, folder))
  }

  /** The task of a chat, also one that was deleted: what it left is as surely of it as before. */
  #taskOf(chatId: string): Workspace | undefined {
    const chat = this.#store.findChat(chatId)
    return chat ? this.#store.findWorkspace(chat.workspaceId) : this.#store.deletedTaskOf(chatId)
  }

  /** Those whose time is over, and of which it is known that they are not at work. `now`: whatever the clock says. */
  #going(judged: readonly Judged[], now = false): Judged[] {
    const at = this.#now()
    const over = judged.filter(
      ({ left, stays, rests, clock, dueAt }) =>
        stays === null && left.cores !== null && rests && !clock.failed && (now || dueAt <= at),
    )
    const isNamed = this.#named(over.map(({ left }) => left))
    for (const { left, clock } of over) if (isNamed.has(left)) Object.assign(clock, { named: true, since: at })
    return usedByNobodyElse(over.filter(({ left }) => !isNamed.has(left)))
  }

  /**
   * Those of which a port, or what only who uses them writes, stands in what another task did lately, which works now and
   * may use them without being connected at the moment of a look, or in what the main chat of their work did, which the
   * user has not read yet and may look at then. It is asked only once their time is over, because it reads much.
   */
  #named(
    given: readonly Left[],
    chats: ReadonlyMap<string, Chat> = new Map(this.#store.listChats().map((chat) => [chat.id, chat])),
    tasks: ReadonlyMap<string, Workspace> = new Map(this.#store.listWorkspaces().map((task) => [task.id, task])),
  ): Set<Left> {
    const portsOf = ({ named }: Left) => named.flatMap(({ ports }) => ports.map(String))
    const [ports, words] = [given.flatMap(portsOf), given.flatMap((one) => one.words)]
    if (ports.length + words.length === 0) return new Set()
    const any = new RegExp(`(?<!\\d)(?:${ports.join('|') || '$.'})(?!\\d)|\\b(?:${words.join('|') || '$.'})\\b`, 'gi')
    const found = new Map<string, Set<string>>()
    /** All that is named in the newest work of a task. A new line is no letter before a word, as it would be in JSON. */
    const namesIn = (id: string): Set<string> => {
      const names = found.get(id) ?? new Set()
      if (found.has(id)) return names
      found.set(id, names)
      for (const turn of this.#store.listTurns(id).slice(-NEWEST_TURNS))
        for (const event of this.#store.readTurn(turn.id))
          for (const [name] of JSON.stringify(event)
            .replaceAll(/\\[nrt]/g, ' ')
            .matchAll(any))
            names.add(name.toLowerCase())
      return names
    }
    const working = [...this.#store.workingTasks()].filter((id) => tasks.has(id))
    return new Set(
      given.filter((one) => {
        const task = tasks.get(chats.get(one.chatId)?.workspaceId ?? '')
        const lead = task ? this.#leadOf(task, chats, tasks) : null
        const isToRead = lead && isUnread(lead) && (lead.lastTurn?.endedAt ?? 0) + this.#times.unreadMs > this.#now()
        const names = [...portsOf(one), ...one.words]
        return [...working, ...(isToRead ? [lead.workspaceId] : [])].some((id) => {
          const its = namesIn(id)
          return names.some((name) => its.has(name))
        })
      }),
    )
  }

  /** Stops these, and says in the chat of each and in the log what it was. */
  async #end(going: readonly Judged[], why?: string): Promise<void> {
    const ended = await this.#stopAll(
      going.map((one) => ({ ...one, why: why ?? one.why, may: () => !this.#closed && this.#rests(one.of) })),
      why !== undefined,
    )
    for (const all of Map.groupBy(going, ({ left }) => left.chatId).values()) {
      const [first] = all as [Judged, ...Judged[]]
      const [gone, there] = partsOf(all, ended)
      const named = leftWords(gone.flatMap(({ left }) => left.named))
      const said = gone.length > 0 ? `Vecdo stopped ${named}, ${why ?? first.why}.` : ''
      this.#tellOf(first.chat, said, gone, there)
    }
  }

  /** Says in a chat what ended, and what did not and is left alone from then on. */
  #tellOf(chat: Chat | null, said: string, gone: readonly Judged[], there: readonly Judged[], byUser = false): void {
    for (const { clock } of there) clock.failed = true
    if (gone.length + there.length === 0) return
    const still = there.length > 0 ? `This did not end: ${leftWords(there.flatMap(({ left }) => left.named))}.` : ''
    this.#tell(chat, [said, still].filter(Boolean).join(' '), [
      ...gone.flatMap(({ left }) => toldOf(left, true, byUser)),
      ...there.flatMap(({ left }) => toldOf(left, false)),
    ])
  }

  /**
   * Ends these, a database only after all that may ask it, and not where one of these still runs. Whether each ended.
   * `soon`: somebody waits for it.
   */
  async #stopAll(going: readonly Stops[], soon: boolean): Promise<Map<Left, boolean | null>> {
    const ended = new Map<Left, boolean | null>()
    for (const isBase of [false, true])
      await Promise.all(
        going
          .filter(({ left }) => left.isBase === isBase)
          .map(async (one) => {
            const isFree = one.askedBy.every((other) => other.isBase || ended.get(other) === true)
            ended.set(one.left, isFree ? await this.#stop(one, one.why, one.may, soon) : null)
          }),
      )
    return ended
  }

  /**
   * Ends one of them, with what the log says of it. `null`: nothing was done, also where it ends already. Where that fails
   * in the middle, nobody knows that it ended, and none of the others is held up.
   */
  async #stop(one: Of, why: string | null, may: () => boolean, soon: boolean): Promise<boolean | null> {
    const { key, named, end } = one.left
    if (this.#ending.has(key)) return null
    this.#ending.add(key)
    try {
      return await end(() => may() && (why === null || this.#note(one, why)), soon)
    } catch (error) {
      console.error(`What was to end is not known: ${leftWords(named)}`, error)
      return false
    } finally {
      this.#ending.delete(key)
    }
  }

  /** Whether none of these tasks works, by the store alone: asked in the same moment as the first signal goes out. */
  #rests(of: ReadonlySet<string>): boolean {
    return [...this.#store.workingTasks()].every((id) => !of.has(id))
  }

  /**
   * Writes into the log what ends now, before it does, so that the log has it also when the engine ends meanwhile. Where
   * it cannot, nothing ends, because nobody would know why it is gone. But of a task that was deleted nothing is in the
   * log any more, as its user wanted it.
   */
  #note({ left, chat }: Of, why: string): boolean {
    if (!chat) return true
    const title = `Stop ${leftWords(left.named)}?`
    if (!chat.lastTurn) return false
    this.#store.pass(chat.lastTurn, { category: 'tool', title, detail: sentence(why), by: 'left' }, null)
    return true
  }

  /** What Vecdo leaves although it takes something and nobody uses it, it says once: what may be at work, or has data. */
  #tellStays(one: Judged): void {
    const { left, stays, chat, clock, rests, askedBy, dueAt } = one
    const now = this.#now()
    const isAtWork = clock.busySince !== null && now - clock.busySince >= this.#times.restMs
    const cores = left.cores ?? 0
    const many = cores < 1.5 ? 'a processor' : `about ${Math.round(cores)} processors`
    const isUnused = rests && askedBy.length === 0 && dueAt <= now
    const why =
      isAtWork && (stays === null || stays === 'job')
        ? `which keeps ${many} busy. Vecdo leaves it, because it may be at work.`
        : isUnused && stays === 'data'
          ? 'which nobody uses now. Vecdo leaves it, because its data may be gone once it stops.'
          : isUnused && stays === 'socket'
            ? 'to which nobody is connected now. Vecdo leaves it, because it cannot see who asks it for a moment by its socket.'
            : null
    if (why === null || clock.told) return
    clock.told = true
    if (this.#hasTold(one)) return
    this.#tell(chat, `Still running from this task: ${leftWords(left.named)}, ${why}`, toldOf(left, false))
  }

  /** Whether its chat says already that it still runs, like from the engine before this one. */
  #hasTold({ left: { named, startedAt, chatId }, task }: Judged): boolean {
    const turns = this.#store.listTurns(task.id).filter((turn) => turn.chatId === chatId)
    return turns
      .slice(-NEWEST_TURNS)
      .flatMap(({ id }) => this.#store.eventsOf(id))
      .some(({ event, at }) => {
        const there = event.type === 'notice' ? (event.programs ?? []).filter(({ ended }) => !ended) : []
        return at >= startedAt && there.length > 0 && leftWords(there) === leftWords(named)
      })
  }

  /** Says something in a chat that nobody asked for, so one that the user has read stays read. */
  #tell(chat: Chat | null, text: string, programs: LeftProgram[]): void {
    const before = chat ? this.#store.findChat(chat.id) : undefined
    if (!chat?.lastTurn || !before || this.#closed) return
    this.#store.append(chat.lastTurn, { type: 'notice', text, programs })
    if (!isUnread(before)) this.#store.readChat(chat.id, this.#store.getChat(chat.id).lastSeq)
  }

  /**
   * Before the folders of a task go: what works in them ends, also what nobody can connect to, like a program that waits
   * for changes of files. But not what is at work or connected to another computer, which may write elsewhere, nor what
   * somebody uses, or what all tasks of its project use while another one works: that ends once nobody does, also when
   * the task is deleted. It never fails, and takes some seconds at most.
   */
  async leaves(task: Workspace): Promise<void> {
    try {
      if (this.#isOn && (await this.#in(task)).length > 0) {
        // Only two looks say whether something is at work.
        await this.#wait(GAP_MS)
        const going = usedByNobodyElse(
          (await this.#in(task)).filter(({ left }) => left.cores !== null && !isBusy(left)),
        )
        const how = { why: 'because the folders of the task go', may: () => true }
        await this.#stopAll(
          going.map((one) => ({ ...one, ...how })),
          true,
        )
      }
    } catch (error) {
      console.error(`What task ${task.id} left running could not be looked at`, error)
    }
    // What had waited for this task is looked at anew.
    this.#plan(this.#times.firstMs)
  }

  /** What works in the folders of a task that go, with who needs it in spite of that. */
  async #in({ id, projectId, path, repositories }: Workspace): Promise<Of[]> {
    const folders = foldersOf({ path, repositories })
    const isForOthers = () =>
      this.#store
        .listWorkspaces()
        .filter((one) => one.projectId === projectId && one.id !== id && one.archivedAt === null)
        .some((one) => this.#store.listChats(one.id).some((chat) => this.#goesOn(chat)))
    // Docker is not asked: a container works in no folder, and those that see one of the task end with its filter.
    const found = await this.#found([])
    const judged = this.#judge(found, false)
    const going = judged.filter(
      ({ task, left: { folder, shared, stays, ofProject } }) =>
        task.id === id &&
        folders.some((one) => folder !== null && isInside(one, folder)) &&
        !shared &&
        [null, 'job', 'socket'].includes(stays) &&
        !(ofProject && isForOthers()),
    )
    // The files of a database go too, so it does not wait for what rests and only may ask it.
    const needs = judged.filter((one) => going.includes(one) || !one.rests || one.stays === 'kept')
    return going.map((one) => ({
      ...one,
      // The task goes, so a page of it in the browser of the app does not count, also when it is on the screen.
      users: [...one.left.users].filter((user) => !found.apps.has(user)),
      askedBy: one.askedBy.filter((other) => needs.some(({ left }) => left === other)),
    }))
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

/** What a chat and the tab Computer are told of something: all that belongs together has the same id. */
function toldOf(left: Left, ended: boolean, byUser = false): LeftProgram[] {
  const loses = !ended && left.stays === 'data' ? { loses: true } : {}
  const more = { ended, id: idOf(left), ...loses, ...(byUser ? { byUser } : {}) }
  return left.named.map((one: Named) => ({ ...one, ...more }))
}

/** What ended, and what did not. Where nothing was done, it is in neither. */
const partsOf = (all: readonly Judged[], ended: ReadonlyMap<Left, boolean | null>): [Judged[], Judged[]] => [
  all.filter(({ left }) => ended.get(left) === true),
  all.filter(({ left }) => ended.get(left) === false),
]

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
