import { setTimeout as sleep } from 'node:timers/promises'
import type { Turn } from '@vecdo/protocol'
import type { ServiceFiles } from './local-look.ts'
import { Unreached } from './missing-service.ts'
import {
  type Choice,
  choose,
  type ProjectFolder,
  projectsOf,
  runs,
  type ServiceContainer,
} from './project-containers.ts'
import type { Store } from './store.ts'

// Docker for the work of tasks, as the owner asked on 2026-12-29: when a check or a task needs it and it is closed, Vecdo
// opens the app that brings it, waits until it is ready, starts the stopped containers of this one project, but none with
// its own code, and goes on without a question. What it does to the computer is in `docker-hands.ts` and is all of this:
// open one app of a fixed list, start a container that is there, and close again what it opened itself. A task gets none
// of it, only words: no socket, no name of an app that it could choose, and nothing that makes, changes, stops or removes
// a container.

/** How Docker is now. `other`: it is on another computer, or not one of the apps that Vecdo opens. */
export type DockerNow = { is: 'ready' } | { is: 'none' } | { is: 'other' } | { is: 'closed' | 'starting'; app: string }

/** What Vecdo sees and does on the computer, which the tests pretend. */
export interface DockerHands {
  look(): Promise<DockerNow>
  /** The program of its app by its id, 0 when none runs, and `null` when nobody can tell. This never wakes Docker. */
  program(): Promise<number | null>
  open(): Promise<void>
  close(): Promise<void>
  /** `null`: Docker did not say it. */
  containers(): Promise<ServiceContainer[] | null>
  start(id: string): Promise<void>
  /** Whether somebody answers on a port of this computer. */
  answers(port: number): Promise<boolean>
  /** A port of this computer on which Docker itself answers to everyone, which a container reaches. `null`: none. */
  openPort(): Promise<number | null>
  /** Whether a docker command runs right now, or a program is connected to one of these ports. `null`: nobody can tell. */
  used(ports: number[]): Promise<boolean | null>
  /** Whether the computer has room for it now: what is short otherwise. */
  room(): Promise<'free' | 'memory' | 'battery'>
  /** Since when the computer runs. */
  upSince(): number
}

export interface ServiceTimes {
  /** How often it looks again while it waits. */
  pollMs: number
  /** How long an app gets until Docker is ready, and the containers until they answer. */
  readyMs: number
  healthyMs: number
  /** How long a container that says nothing of its health gets after its start, once it answers. */
  settleMs: number
  /** How long it waits for memory or power. */
  roomMs: number
  /** How long an app may take until its program is seen at all, and gets again when it waited for the user before. */
  showsMs: number
  /** How long an app stays closed that the user closed while work needed it. */
  leftMs: number
  /** How long an app that did not open is not tried again. */
  againMs: number
  /** How long nothing needs Docker before Vecdo closes what it opened, and how often it looks at that. */
  idleMs: number
  tickMs: number
}

const MINUTE = 60_000
export const SERVICE_TIMES: ServiceTimes = {
  ...{ pollMs: 2_000, readyMs: 5 * MINUTE, healthyMs: 2 * MINUTE, settleMs: 4_000, roomMs: 10 * MINUTE },
  ...{ showsMs: 20_000, leftMs: 480 * MINUTE, againMs: 10 * MINUTE, idleMs: 10 * MINUTE, tickMs: MINUTE },
}

/** An app that Vecdo opened itself, until it is closed. */
interface Opened {
  app: string
  at: number
  /** Its program, once it was seen. Another one is one that the user opened. */
  program: number | null
  /** The turns that used it, and when the last one began to. */
  turns: string[]
  usedAt: number
  /** The containers that Docker started with it by itself, and those that Vecdo did. */
  came: string[]
  started: string[]
}

/** What stays over a restart of the engine. */
interface DockerKept {
  opened: Opened | null
  /** When the user closed what Vecdo had opened, while no work needed it. */
  closedAt: number
  /** Until when it stays closed, because they did so while work needed it, or did it again. */
  leftUntil: number
  /** The app is open and waits for the user, like for its terms or a password. They were told. */
  waits: boolean
  /** When an app did not open. */
  failedAt: number
}
const NOTHING: DockerKept = { opened: null, closedAt: 0, leftUntil: 0, waits: false, failedAt: 0 }
/** So many turns and containers are remembered of one opening. */
const MOST_KEPT = 200

/** Who needs services, and why, and how their chat hears of it. */
export interface Need {
  turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>
  project: string
  task: string | null
  /** The ports that a check could not reach. `null`: all services of the project. */
  ports: readonly number[] | null
  /** Those of them that no check named (`Lack.guessed`). */
  guessed?: readonly number[]
  /** Nothing but Docker itself is needed, like for a container of the CI. */
  onlyDocker?: boolean
  /** Like "the check test needs the database of the project". */
  why: string
  /** How a chat that is not of this project names it, like `the project "Shop"`. */
  called?: string
  /** The user asked for Docker themselves just now, so it counts no more that they closed it before. */
  asked?: boolean
  signal: AbortSignal
  /** Whether nobody needs it any more, where the signal comes a moment later. Asked right before something is done. */
  over?: () => boolean
  /** Tells the chat something. `needsYou`: only the user can do what comes next. */
  tell(text: string, needsYou?: boolean): void
}

export interface Brought {
  /** Whether all that was needed is there now. */
  ok: boolean
  /** Of the ports that were needed those that answer now. `null`: not even Docker is ready. */
  up: number[] | null
  /** What was done and what was not, in sentences. */
  text: string
}

/** What a failed check needs and has not got. */
export interface Lack {
  /** In words after "it needs". */
  text: string
  ports: number[]
  /** Whether Vecdo can bring it. */
  helps: boolean
  /** It is there again by now, so that the check only has to run once more. */
  back: boolean
  /** The check did not say which: these are all of its project that are not there. Once they are, they excuse nothing. */
  guessed?: true
}

/** How a container is that a need is about. */
interface Found {
  /** What is wrong with it, `null` when it is there. */
  why: string | null
  /** The ports on which it answers, once it is ready. */
  answering: readonly number[]
}

/** What a check said that failed: what it could not reach, by all that it printed, and the end of that. */
export interface Failed {
  project: string
  task: string | null
  unreached: Unreached
  output: string
  /** How long it ran, until now. */
  seconds: number
  /** It ran in a guard that keeps Docker closed for it, so that no Docker that runs helps it. */
  closed: boolean
}

const list = (all: readonly (string | number)[]) =>
  all.length < 2 ? String(all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
const isOver = ({ signal, over }: Need) => signal.aborted || over?.() === true
/** The project as the chat names it for which this is done. */
const nameOf = ({ called = 'this project' }: Need) => called
const clock = (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const portsOf = ({ name, ports }: ServiceContainer) =>
  ports.length === 0 ? name : `${name} (localhost:${ports.join(', localhost:')})`
/** Whether it says itself that it is not ready yet, also when its port answers. */
const isStarting = (one: ServiceContainer) => runs(one) && one.health === 'starting'
const firstLine = (error: unknown) => (error as Error).message.split('\n')[0]?.slice(0, 300) ?? ''
const asSentence = (words: string) => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`

const NONE = 'Docker is not installed on this computer, and only you install it.'
const OTHER =
  'The Docker of this computer does not answer, and it is not one that Vecdo opens: it opens only Docker Desktop, OrbStack and Rancher Desktop, and never a Docker of another computer.'
const OFF = 'You turned off in Settings that Vecdo opens Docker and starts the containers of a project'
const NOBODY = 'Nothing needs Docker any more.'
/** How Docker is when it is not ready, for what a check needs. */
const AWAY = {
  closed: 'is closed',
  starting: 'is not ready yet',
  none: 'is not installed',
  other: 'does not answer',
}
const ONLY_THOSE = 'Vecdo starts only those, and makes none.'
/** As the filter of Docker says it to a task (docker-rules.ts), which starts no container then either. */
const openText = (port: number) =>
  `Vecdo starts no container while Docker also answers on the port ${port} of this computer, through which a container reaches every file. You can turn that off in the settings of Docker`
/** What only the user can do, once an app is open and Docker does not get ready. */
const waitsText = (app: string) =>
  `${app} is open, but Docker does not get ready in it. It may wait for you, for its terms, a sign-in or a password, which only you give: look at its window. Vecdo goes on with the next check or task that needs it, once Docker is ready.`

type Kept = Pick<Store, 'getSettings' | 'getDockerKept' | 'keepDocker' | 'findTurn' | 'pass' | 'workingTasks'>

export class ProjectServices {
  readonly #hands: DockerHands
  readonly #store: Kept
  readonly #folders: () => ProjectFolder[]
  /** What the files of a project say of its services, for when no container of them is seen. */
  readonly #files: (project: string) => Promise<ServiceFiles>
  readonly #usesDocker: (task: string) => boolean
  readonly #now: () => number
  readonly #wait: (ms: number) => Promise<unknown>
  readonly #times: ServiceTimes
  /** The one opening that runs, for all that wait for it: why Docker is not there, `null` when it is ready. */
  #opening: Promise<string | null> | null = null
  /** Who waits for it. */
  readonly #waiting = new Set<Need>()
  /** Its closing, which whoever needs it next waits for. */
  #closing: Promise<void> | null = null
  /** What is done for these is in the log already, with its opening of Docker. */
  readonly #logged = new WeakSet<Need>()
  /** The starts of containers, one after the other: two tasks of a project start each of them once. */
  #starting: Promise<unknown> = Promise.resolve()
  /** How many need something right now, so that nothing is closed under them, and when the last one did. */
  #needing = 0
  #neededAt = 0
  #timer: NodeJS.Timeout | null = null
  #ended = false

  constructor(parts: {
    hands: DockerHands
    store: Kept
    folders: () => ProjectFolder[]
    files: (project: string) => Promise<ServiceFiles>
    /** Whether a task worked with Docker itself, through the filter of its guard (docker-filter.ts). */
    usesDocker?: ((task: string) => boolean) | undefined
    now?: (() => number) | undefined
    wait?: ((ms: number) => Promise<unknown>) | undefined
    times?: Partial<ServiceTimes> | undefined
  }) {
    this.#hands = parts.hands
    this.#store = parts.store
    this.#folders = parts.folders
    this.#files = parts.files
    this.#usesDocker = parts.usesDocker ?? (() => false)
    this.#now = parts.now ?? Date.now
    this.#wait = parts.wait ?? ((ms) => sleep(ms))
    this.#times = { ...SERVICE_TIMES, ...parts.times }
    // What Vecdo opened before a restart, it still looks after.
    if (this.#kept.opened) this.#watch()
  }

  /** Nothing is opened, started or closed any more, and nobody waits any longer. */
  end(): void {
    this.#ended = true
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = null
  }

  /** Whether Vecdo opens Docker by itself, as the user set it. */
  get opens(): boolean {
    return this.#store.getSettings().docker?.opens !== false
  }

  get #kept(): DockerKept {
    return { ...NOTHING, ...(this.#store.getDockerKept() as Partial<DockerKept> | null) }
  }

  #keep(changes: Partial<DockerKept>): void {
    const now = { ...this.#kept, ...changes }
    const nothing = !now.opened && !now.waits && now.closedAt + now.leftUntil + now.failedAt === 0
    this.#store.keepDocker(nothing ? null : now)
  }

  #keepOpened(changes: Partial<Opened>): void {
    const { opened } = this.#kept
    if (opened) this.#keep({ opened: { ...opened, ...changes } })
  }

  /**
   * What a check needed and did not find, by what it printed. The engine looks itself: a port counts only when nobody
   * answers there now and a service of the project has it, by its containers or by the files in the user's own folder. So
   * neither a test that only talks about a refused connection nor a server of the code that did not start is ever taken
   * for a missing service. One that does not say what it could not reach only gets a try with all of them (`#maybe`).
   * `null`: what failed is the code, as far as Vecdo can tell.
   */
  async lacking(failed: Failed): Promise<Lack | null> {
    const { any, vague, ports } = failed.unreached
    if (!any) return null
    // Before Docker is asked, which can take long when it has only just started.
    const began = this.#now() - failed.seconds * 1000
    const { is } = await this.#hands.look()
    const named = ports.size > 0 ? await this.#atPorts(failed, is) : null
    return named ?? this.#dockerItself(failed, is) ?? (vague ? this.#maybe(failed, is, began) : null)
  }

  /** The services of the project of a check, by its containers and its files. `ports`: only those that have them. */
  async #ofProject({ project, task }: Failed, is: DockerNow['is'], ports: number[] | null) {
    const containers = is === 'ready' ? ((await this.#containers()) ?? []) : []
    const files = await this.#files(project)
    const own = choose(containers, this.#folders(), { project, task, ports, code: files.code })
    return { files, own, inDocker: files.compose || (task !== null && this.#usesDocker(task)) }
  }

  /** Those of the ports on which nobody answers now. */
  async #silent(ports: readonly number[]): Promise<number[]> {
    const answers = await Promise.all(ports.map((port) => this.#hands.answers(port)))
    return ports.filter((_, n) => !answers[n])
  }

  /** What a check lacks of the ports that it names. */
  async #atPorts(failed: Failed, is: DockerNow['is']): Promise<Lack | null> {
    const ports = [...failed.unreached.ports]
    const { files, own, inDocker } = await this.#ofProject(failed, is, ports)
    const services = [...own.start, ...own.running, ...own.taken, ...own.left]
    const has = (port: number) => services.filter((one) => one.ports.includes(port))
    const missing = await this.#silent(ports.filter((port) => has(port).length > 0 || files.ports.includes(port)))
    // Only one of this project: another one of the same number is the database of somebody else.
    const back = missing.length > 0 ? [] : ports.filter((port) => has(port).some(runs))
    const wanted = missing.length > 0 ? missing : back
    if (wanted.length === 0) return null
    const those = wanted.flatMap(has)
    const names = [...new Set(those.map(({ name }) => name))]
    const what = `${names.length > 0 ? list(names) : 'a service of the project'} on port ${list(wanted)}`
    // A database that runs without Docker, like one that the user installed, no Docker brings back.
    const helps = inDocker || names.length > 0
    const why = helps && is !== 'ready' ? `, and Docker ${AWAY[is]}` : ''
    const starts = back.length > 0 && those.some(isStarting)
    const now = missing.length > 0 ? `, where nobody answers${why}` : starts ? ', which is still starting' : ''
    return { text: `${what}${now}`, ports: wanted, helps, back: back.length > 0 && !starts }
  }

  /** Docker, where a check says that it needs that itself. */
  #dockerItself({ unreached, output, closed }: Failed, is: DockerNow['is']): Lack | null {
    if (closed) {
      // To run it again never helps, so this counts only where it stands among the reasons at the end.
      const end = new Unreached()
      end.add(output)
      const text = 'Docker itself, which stays closed for the checks of this task'
      return end.docker || end.closed ? { text, ports: [], helps: false, back: false } : null
    }
    const back = is === 'ready'
    if (!unreached.docker && (back || !unreached.closed)) return null
    // Where it is ready, somebody opened it meanwhile, like for another task: the check only has to run once more.
    return { text: `Docker, which ${back ? 'was not ready while it ran' : AWAY[is]}`, ports: [], helps: true, back }
  }

  /**
   * What a check may lack that does not say what it could not reach, as with Jest 29 for all that is at `localhost`: what
   * is not there of its project, or in a Docker that is closed all that the files of the project name. Vecdo tries to
   * bring it up, and once it is there, what the check says it says of the code.
   */
  async #maybe(failed: Failed, is: DockerNow['is'], began: number): Promise<Lack | null> {
    if (!this.opens || is === 'none' || is === 'other') return null
    const { files, own, inDocker } = await this.#ofProject(failed, is, null)
    const guess = { helps: true, back: false, guessed: true } as const
    if (is !== 'ready') {
      const ports = inDocker ? files.ports : []
      // Where one of them answers, they run without Docker.
      if (ports.length === 0 || (await this.#silent(ports)).length < ports.length) return null
      const text = `one of the services of the project, of which none answers, and Docker ${AWAY[is]}`
      return { text, ports, ...guess }
    }
    const stopped = [...own.start, ...own.taken, ...own.left]
    const silent = await this.#silent([...stopped, ...own.running].flatMap((one) => one.ports))
    const isSilent = (port: number) => silent.includes(port)
    const away = [
      ...stopped.filter((one) => one.ports.some(isSilent)),
      // One that runs is there when it answers on any port: many have one behind which nobody listens.
      ...own.running.filter((one) => one.ports.every(isSilent)),
    ]
    if (away.length > 0) {
      const text = `${away.map(({ name }) => name).join(' or ')}, where nobody answers`
      return { text, ports: away.flatMap((one) => one.ports).filter(isSilent), ...guess }
    }
    // What started only while the check ran, or so soon before that it may not have been ready, like when another task
    // had Docker opened, and what said itself that it did.
    const since = failed.unreached.starting ? 0 : began - this.#times.healthyMs
    const late = own.running.filter(({ startedAt }) => startedAt >= since)
    if (late.length === 0) return null
    const text = `${list(late.map(({ name }) => name))}, which may not have been ready while it ran`
    return { text, ports: late.flatMap((one) => one.ports), ...guess, back: !late.some(isStarting) }
  }

  /**
   * Opens Docker where it is closed, and starts the stopped services of the project. It waits no longer than the times
   * say, ends when `signal` does, and never throws: what could not be done is in its words.
   */
  async bringUp(need: Need): Promise<Brought> {
    this.#needing++
    try {
      await this.#closing
      const why = await this.#ready(need)
      if (why !== null) return { ok: false, up: null, text: why }
      if (need.onlyDocker) return { ok: true, up: [], text: 'Docker is ready.' }
      return await this.#start(need)
    } catch (error) {
      console.error('Docker was not brought up', error)
      return { ok: false, up: null, text: `Vecdo could not look after Docker: ${firstLine(error)}.` }
    } finally {
      this.#needing--
      this.#neededAt = this.#now()
    }
  }

  // Opening the app.

  /** Waits until Docker is ready, and opens it when it is closed and nothing speaks against it. `null`: it is ready. */
  async #ready(need: Need): Promise<string | null> {
    const now = await this.#hands.look()
    if (now.is === 'ready') {
      this.#uses(need)
      return null
    }
    if (now.is === 'none') return NONE
    if (now.is === 'other') return OTHER
    if (!this.opens) return `Docker ${AWAY[now.is]}. ${OFF}.`
    if (this.#opening) {
      need.tell(`Vecdo opens ${now.app} already, and this task waits for it too, because ${need.why}.`)
    } else if (now.is === 'starting') {
      // Somebody opened it a moment ago, the user or Vecdo before it started again, or it still waits for the user.
      need.tell(`Vecdo waits until Docker is ready in ${now.app}, because ${need.why}.`)
      this.#opening = this.#shared(this.#untilReady(now.app))
    } else {
      this.#wasClosed()
      if (need.asked) this.#keep({ closedAt: 0, leftUntil: 0, failedAt: 0 })
      const why = this.#staysClosed(now.app)
      if (why !== null) return why
      this.#opening = this.#shared(this.#open(now.app))
    }
    return this.#join(need)
  }

  #shared(opening: Promise<string | null>): Promise<string | null> {
    return opening
      .catch((error) => {
        console.error('Docker was not opened', error)
        return `Vecdo could not look after Docker: ${firstLine(error)}.`
      })
      .finally(() => {
        this.#opening = null
      })
  }

  /** Waits for the opening that runs, but not longer than the turn that needs it. */
  async #join(need: Need): Promise<string | null> {
    const { signal } = need
    const stopped = 'The task was stopped while it waited for Docker.'
    if (signal.aborted) return stopped
    let stop = () => {}
    const aborted = new Promise<string>((done) => {
      stop = () => done(stopped)
      signal.addEventListener('abort', stop, { once: true })
    })
    this.#waiting.add(need)
    try {
      const why = await Promise.race([this.#opening ?? Promise.resolve(null), aborted])
      if (why === null) this.#uses(need)
      return why
    } finally {
      this.#waiting.delete(need)
      signal.removeEventListener('abort', stop)
    }
  }

  /** Notes that a turn uses Docker now. It runs, so nothing of before stands in its way any more, whoever opened it. */
  #uses({ turn }: Need): void {
    if (this.#store.getDockerKept() === null) return
    const { opened, closedAt } = this.#kept
    const turns = [...new Set([...(opened?.turns ?? []), turn.id])].slice(-MOST_KEPT)
    if (opened) this.#keep({ ...NOTHING, closedAt, opened: { ...opened, turns, usedAt: this.#now() } })
    else this.#keep(NOTHING)
  }

  /** Why an app that is closed stays so, `null` when Vecdo may open it. */
  #staysClosed(app: string): string | null {
    const { leftUntil, failedAt } = this.#kept
    const now = this.#now()
    if (leftUntil > now) {
      return `${app} was closed after Vecdo had opened it, so Vecdo leaves it closed until ${clock(leftUntil)}, or until you open it yourself or write "open Docker".`
    }
    const failed = failedAt > 0 && now >= failedAt && now - failedAt < this.#times.againMs
    return failed ? `${app} did not open a moment ago, so Vecdo does not try it again yet.` : null
  }

  /**
   * An app that Vecdo had opened is closed, and it was not Vecdo that closed it. While a turn that used it still works,
   * the user did not want it open for that work, so it stays closed. After the work it may open once more when something
   * needs it, and stays closed too when they close it again. One that ended with the computer nobody closed.
   */
  #wasClosed(): void {
    const { opened, closedAt } = this.#kept
    if (!opened) return
    const now = this.#now()
    if (opened.at < this.#hands.upSince()) this.#keep({ opened: null })
    else if (this.#isUsed(opened) || (closedAt > 0 && now - closedAt < this.#times.leftMs)) {
      this.#keep({ opened: null, closedAt: now, leftUntil: now + this.#times.leftMs })
    } else this.#keep({ opened: null, closedAt: now })
  }

  #isUsed({ turns }: Opened): boolean {
    return turns.some((id) => this.#store.findTurn(id)?.status === 'running')
  }

  /** Whether a task works that may use Docker any time without a word to Vecdo, because it found it there. */
  #isWorkedWith(running: readonly ServiceContainer[]): boolean {
    const works = this.#store.workingTasks()
    const folders = this.#folders()
    const projects = projectsOf(running, folders)
    return (
      [...works].some((task) => this.#usesDocker(task)) ||
      folders.some(({ project, task }) => task !== null && works.has(task) && projects.has(project))
    )
  }

  /** Opens the app for those who wait for it. */
  async #open(app: string): Promise<string | null> {
    const short = await this.#untilRoom(app)
    if (short !== null) return short
    // While it waited for room, the user may have opened it, turned this off or stopped the task.
    const now = await this.#hands.look()
    if (now.is === 'ready') return null
    if (now.is === 'closed') {
      if (!this.opens) return `Docker is closed. ${OFF}.`
      const need = [...this.#waiting].find((one) => !isOver(one))
      if (!need || this.#ended) return NOBODY
      // The one line of the log: when, for which task and why. It is written before it is done.
      const text = `Vecdo opens ${app}, because ${need.why}.`
      const detail = `${app} was closed, and ${need.why}.`
      const what = { category: 'tool' as const, title: `Open ${app}?`, detail, by: 'settings' as const }
      this.#store.pass(need.turn, what, { type: 'notice', text })
      this.#logged.add(need)
      const at = this.#now()
      this.#keep({
        opened: { app, at, program: null, turns: [need.turn.id], usedAt: at, came: [], started: [] },
        ...{ leftUntil: 0, waits: false, failedAt: 0 },
      })
      try {
        await this.#hands.open()
      } catch (error) {
        this.#keep({ opened: null, failedAt: at })
        return `${firstLine(error)}.`
      }
      this.#watch()
    }
    return this.#untilReady(app)
  }

  /** Waits while the computer has too little memory or power for it, and gives up after a while. */
  async #untilRoom(app: string): Promise<string | null> {
    const until = this.#now() + this.#times.roomMs
    const told = new Set<Need>()
    for (;;) {
      const room = await this.#hands.room()
      if (room === 'free') return null
      const short =
        room === 'memory' ? 'this computer has too little free memory' : 'this computer runs on a battery that is low'
      if (this.#ended || this.#now() >= until) return `Vecdo did not open ${app}, because ${short}.`
      if (this.#waiting.size === 0) return NOBODY
      for (const need of this.#waiting) {
        if (!told.has(need)) need.tell(`Vecdo waits before it opens ${app}, because ${short}.`)
        told.add(need)
      }
      await this.#wait(this.#times.pollMs)
      // Somebody opened it meanwhile, who knows whether there is room.
      if ((await this.#hands.look()).is !== 'closed') return null
    }
  }

  async #untilReady(app: string): Promise<string | null> {
    const from = this.#now()
    // One that waits for the user already gets only as long as it takes to see whether they were there meanwhile.
    const known = this.#kept.waits
    const patience = known ? Math.min(this.#times.showsMs, this.#times.readyMs) : this.#times.readyMs
    let shown = false
    for (;;) {
      const now = await this.#hands.look()
      if (now.is === 'ready') {
        await this.#isReady()
        return null
      }
      if (this.#ended) return 'Vecdo stopped while it waited for Docker.'
      shown ||= now.is === 'starting'
      const waited = this.#now() - from
      if (now.is !== 'starting' && (shown || waited >= this.#times.showsMs)) {
        // The user closed it, like when they do not accept its terms, or it ended by itself. Neither is tried again.
        const leftUntil = this.#now() + this.#times.leftMs
        this.#keep({ opened: null, waits: false, leftUntil })
        return `${app} closed again before Docker was ready, so Vecdo leaves it closed until ${clock(leftUntil)}, or until you open it yourself or write "open Docker".`
      }
      if (waited >= patience) {
        this.#keep({ waits: true })
        const [need] = this.#waiting
        if (known) return `${app} is open, but Docker is not ready in it: it may still wait for you.`
        need?.tell(waitsText(app), true)
        return `Docker was not ready in ${app} after ${Math.max(1, Math.round(waited / MINUTE))} minutes: it may wait for you.`
      }
      await this.#wait(this.#times.pollMs)
    }
  }

  /** Remembers how the app is that Vecdo opened, at the moment in which Docker is ready in it. */
  async #isReady(): Promise<void> {
    if (this.#kept.opened?.program === null) {
      // What runs at once Docker started by itself, as it does whenever the user opens it.
      const came = ((await this.#containers()) ?? []).filter(runs).map(({ id }) => id)
      this.#keepOpened({ came: came.slice(-MOST_KEPT), program: (await this.#hands.program()) || null })
    }
    this.#keep({ waits: false })
  }

  // The containers of the project.

  /** Those that are there. Docker can be too busy for a moment to say them, so it is asked twice before that counts. */
  async #containers(): Promise<ServiceContainer[] | null> {
    const all = await this.#hands.containers()
    if (all !== null || this.#ended) return all
    await this.#wait(this.#times.pollMs)
    return this.#hands.containers()
  }

  async #start(need: Need): Promise<Brought> {
    // Which ones start is chosen and done by one after the other. Each then waits for its own.
    const mine = this.#starting.then(() => this.#startStopped(need))
    this.#starting = mine.catch(() => {})
    const done = await mine
    if (!done) return { ok: false, up: [], text: 'Docker did not say which containers there are.' }
    const { choice, started, found } = done
    const asked = choice.running.filter((one) => need.ports?.some((port) => one.ports.includes(port)) ?? true)
    for (const [id, now] of await this.#untilHealthy([...asked, ...started], started, need)) found.set(id, now)
    return this.#told(choice, started, found, need)
  }

  async #startStopped(need: Need): Promise<{
    choice: Choice
    started: ServiceContainer[]
    /** What did not start, by its id. */
    found: Map<string, Found>
  } | null> {
    const { project, task, ports, why, tell } = need
    const all = await this.#containers()
    if (all === null) return null
    const { code } = await this.#files(project)
    const choice = choose(all, this.#folders(), { project, task, ports, code })
    const found = new Map<string, Found>()
    const isNot = ({ id }: ServiceContainer, why: string) => found.set(id, { why, answering: [] })
    const started: ServiceContainer[] = []
    const open = choice.start.length > 0 ? await this.#hands.openPort() : null
    for (const one of choice.start) {
      if (isOver(need) || this.#ended) isNot(one, `${one.name} was not started, because the task was stopped`)
      else if (!this.opens) isNot(one, `${one.name} is stopped. ${OFF}`)
      else if (open !== null) isNot(one, openText(open))
      else {
        this.#writeDown(need, choice.start)
        try {
          await this.#hands.start(one.id)
          started.push(one)
        } catch (error) {
          // Like a port that a program outside Docker has. Vecdo ends nobody for it.
          isNot(one, `${one.name} did not start: ${firstLine(error)}`)
        }
      }
    }
    if (started.length > 0) {
      const ids = [...(this.#kept.opened?.started ?? []), ...started.map(({ id }) => id)]
      this.#keepOpened({ started: [...new Set(ids)].slice(-MOST_KEPT) })
      tell(`Vecdo started ${list(started.map(({ name }) => name))} of ${nameOf(need)}, because ${why}.`)
    }
    return { choice, started, found }
  }

  /** One line in the log for what is done for a need, before it is done: when, for which task and why. */
  #writeDown(need: Need, starts: readonly ServiceContainer[]): void {
    if (this.#logged.has(need)) return
    this.#logged.add(need)
    const detail = `${starts.length === 1 ? 'It was' : 'They were'} stopped, and ${need.why}.`
    const title = `Start ${list(starts.map(({ name }) => name))}?`
    this.#store.pass(need.turn, { category: 'tool', title, detail, by: 'settings' }, null)
  }

  /**
   * Waits until these containers run and answer, and are healthy where they say it: on each of their ports that a check
   * named, and else on any, because many have one behind which nobody listens, like for a part that is not turned on.
   */
  async #untilHealthy(
    wanted: ServiceContainer[],
    started: ServiceContainer[],
    { ports, guessed, signal }: Need,
  ): Promise<Map<string, Found>> {
    const until = this.#now() + this.#times.healthyMs
    let settled = !started.some(({ health }) => health === null)
    for (;;) {
      const all = await this.#hands.containers()
      const found = new Map<string, Found>()
      const is = (id: string, why: string | null, answering: number[] = []) => found.set(id, { why, answering })
      let waits = all === null
      for (const { id, name } of wanted) {
        const now = all?.find((one) => one.id === id)
        if (!now) is(id, all ? `${name} is not there any more` : `Docker does not say how ${name} is`)
        else if (now.status === 'paused') is(id, `${name} is paused`)
        else if (!runs(now)) is(id, `${name} ended again with the code ${now.exitCode}`)
        else {
          const silent = await this.#silent(now.ports)
          const answering = isStarting(now) ? [] : now.ports.filter((port) => !silent.includes(port))
          const named = now.ports.filter((port) => ports?.includes(port) && !guessed?.includes(port))
          const missing = named.filter((port) => !answering.includes(port))
          const some = now.health === 'healthy' || answering.length > 0 || now.ports.length === 0
          const ready = !isStarting(now) && (named.length > 0 ? missing.length === 0 : some)
          waits ||= !ready
          const where = answering.length > 0 ? ` on port ${list(missing)}` : ''
          const how = isStarting(now) ? 'is not ready' : `does not answer${where}`
          is(id, ready ? null : `${name} runs and ${how} yet`, answering)
        }
      }
      if (!waits && !settled) {
        // A port answers a moment before what is behind it does, and one without a check of its own does not say when.
        settled = true
        await this.#wait(this.#times.settleMs)
        continue
      }
      if (!waits || signal.aborted || this.#ended || this.#now() >= until) return found
      await this.#wait(this.#times.pollMs)
    }
  }

  #told(
    { running, start, taken, left, code, none }: Choice,
    started: ServiceContainer[],
    found: ReadonlyMap<string, Found>,
    need: Need,
  ): Brought {
    const { ports } = need
    const wrong = [...found.values()].flatMap(({ why }) => why ?? [])
    const all = [...running, ...started, ...code.filter(runs)]
    const up = all.filter(({ id }) => !found.get(id)?.why)
    const old = code.filter((one) => !runs(one)).map(({ name }) => name)
    const said: string[] = []
    if (up.length > 0) said.push(`Of ${nameOf(need)} run now: ${list(up.map(portsOf))}.`)
    if (started.length > 0) said.push(`Vecdo started ${list(started.map(({ name }) => name))}.`)
    // Never stopped for it: they are somebody else's.
    for (const { name, port, by } of taken) {
      said.push(`${name} was not started, because the container ${by}, which is not of this project, has port ${port}.`)
    }
    for (const { name, why } of left) {
      said.push(`${name} was not started, because it is ${why}. Only you start such a one.`)
    }
    if (old.length > 0) {
      said.push(
        `${list(old)} ${old.length === 1 ? 'was' : 'were'} not started: Vecdo starts no container that runs the code of the project itself, because a check would then test that one instead of the work of its task.`,
      )
    }
    for (const why of new Set(wrong)) said.push(`${why}.`)
    const nothing = running.length + start.length + taken.length + left.length + code.length === 0
    if (none.length > 0 || (nothing && ports === null)) {
      const which = none.length > 0 ? ` with port ${list(none)}` : ''
      const what = `${nameOf(need)} has no container${which} that is there already`
      said.push(`${nothing ? `Docker is ready, but ${what}` : asSentence(what)}. ${ONLY_THOSE}`)
    }
    const there = ports?.filter((port) => all.some(({ id }) => found.get(id)?.answering.includes(port))) ?? []
    const ok =
      ports === null ? wrong.length + taken.length + left.length === 0 && up.length > 0 : there.length === ports.length
    return { ok, up: there, text: said.join(' ') }
  }

  // What Vecdo opened, until it is closed.

  #watch(): void {
    if (this.#timer || this.#ended) return
    let looks = false
    this.#timer = setInterval(() => {
      if (looks) return
      looks = true
      this.lookAfter()
        .catch((error) => console.error('Vecdo could not look after Docker', error))
        .finally(() => {
          looks = false
        })
    }, this.#times.tickMs)
    this.#timer.unref()
  }

  /**
   * Looks after the app that Vecdo opened: whether the user closed it or opened it anew, which makes it theirs, and, when
   * they want that, whether it can be closed again. That is so once no turn that used it works any more, nor a task of a
   * project that has something in it, nothing needed it for a while, and nothing runs in it but what came with it and
   * what Vecdo started, to which nobody is connected. All else keeps it open, also what Vecdo cannot tell.
   */
  async lookAfter(): Promise<void> {
    const { opened } = this.#kept
    if (!opened) {
      if (this.#timer) clearInterval(this.#timer)
      this.#timer = null
      return
    }
    const busy = () => this.#opening !== null || this.#needing > 0 || this.#closing !== null || this.#ended
    if (busy()) return
    const program = await this.#hands.program()
    if (program === null || busy()) return
    if (program === 0) return this.#wasClosed()
    if (opened.program === null) this.#keepOpened({ program })
    else if (opened.program !== program) return this.#keep({ opened: null })
    if (this.#store.getSettings().docker?.closes !== true || this.#isUsed(opened)) return
    if (this.#now() - Math.max(opened.usedAt, this.#neededAt) < this.#times.idleMs) return
    const running = (await this.#hands.containers())?.filter(runs)
    const own = new Set([...opened.came, ...opened.started])
    if (!running?.every(({ id }) => own.has(id)) || this.#isWorkedWith(running)) return
    if ((await this.#hands.used(running.flatMap(({ ports }) => ports))) !== false || busy()) return
    const turn = this.#store.findTurn(opened.turns.at(-1) ?? '')
    const detail = `Vecdo had opened ${opened.app} itself, and nothing has needed it for a while.`
    const what = { category: 'tool' as const, title: `Close ${opened.app}?`, detail, by: 'settings' as const }
    if (turn) this.#store.pass(turn, what, null)
    this.#keep({ opened: null })
    this.#closing = this.#hands
      .close()
      .catch((error) => console.error(`${opened.app} was not closed again`, error))
      .finally(() => {
        this.#closing = null
      })
    await this.#closing
  }
}
