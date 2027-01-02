import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { TaskState, TurnEvent } from '@vecdo/protocol'
import { onTestFinished, vi } from 'vitest'
import type { Programs, Running } from '../src/computer-look.ts'
import { LeftBehind, type LeftSource } from '../src/left-behind.ts'
import { leftSince, type Seen } from '../src/left-rules.ts'
import { type MarkEyes, type Marked, type MarkedSimulator, marksOf, TASK_MARK, type Use } from '../src/program-marks.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'
import { GB } from './pretend-computer.ts'

// A computer that a test makes up, for what tasks leave running (left-behind.ts): its programs, who uses them, and what
// signals they got. No program of the computer that the tests run on is looked at or ended by it.

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
/** Eight in the morning. */
export const NOW = new Date(2027, 0, 2, 8).getTime()

/** A program, as the system says it, and how it behaves. */
export interface One extends Omit<Running, 'used'>, Omit<Marked, 'started'> {
  listens: number[]
  /** How many processors it keeps busy. */
  cores: number
  /** The signals that it does not end by. */
  deaf: string[]
  /** Nobody asks how it ended, so the system keeps it in its list. */
  lingers: boolean
}

/** The app of the user, and the engine, which it started. */
export const APP = 50
export const ENGINE = 100

export class PretendComputer implements MarkEyes {
  readonly all = new Map<number, One>()
  uses: Use[] = []
  /** Who is connected by a socket in a folder. */
  byFile: Use[] = []
  readonly abroad = new Set<number>()
  /** What is connected to something itself, besides those of `uses`. */
  readonly clients = new Set<number>()
  readonly windows = new Set<number>()
  /** What is also asked by a socket in a folder. */
  readonly sockets = new Set<number>()
  /** Where a connection ended a moment ago. */
  readonly closed = new Set<number>()
  booted: MarkedSimulator[] = []
  short = false
  /** What the system does not say. */
  readonly silent = new Set<'marks' | 'around' | 'ended' | 'programs' | 'folders' | 'simulators'>()
  /** All that was done to the computer, in its order. */
  readonly done: string[] = []
  /** How often it was looked at, and asked where connections ended. */
  looks = 0
  watches = 0
  /** What happens right before the next signal, or after so many looks. */
  beforeSignal: (() => void) | null = null
  #next = 500

  constructor() {
    this.start('/sbin/launchd', { id: 1, parent: 0, own: false })
    this.start('/Applications/Vecdo.app/Contents/MacOS/Vecdo', { id: APP })
    this.start('/Applications/Vecdo.app/Contents/Resources/node/bin/node', { id: ENGINE, parent: APP })
    this.windows.add(APP)
  }

  /** A program that begins now, by itself: what started it has ended. */
  start(file: string, more: Partial<One> = {}): number {
    const id = more.id ?? this.#next++
    this.all.set(id, {
      ...{ id, parent: 1, file, own: true, started: Date.now(), ended: 0, memory: 0, folder: null },
      ...{ mark: null, shows: true, keep: false, terminal: false, bySystem: false, simulator: null },
      ...{ listens: [], cores: 0, deaf: [], over: false, lingers: false },
      ...more,
    })
    return id
  }

  ends(id: number): void {
    const one = this.all.get(id)
    if (one?.lingers) Object.assign(one, { over: true, mark: null, shows: false, listens: [], cores: 0, folder: null })
    else this.all.delete(id)
    const goesOn = ({ to, by }: Use) => to !== id && by !== id
    this.uses = this.uses.filter(goesOn)
    this.byFile = this.byFile.filter(goesOn)
    for (const each of this.all.values()) if (each.parent === id) each.parent = 1
  }

  /** From now on a program has used a processor for so many seconds in all, and not all the time as much of one. */
  works(id: number, seconds: () => number): void {
    const one = this.all.get(id)
    if (one) Object.defineProperty(one, 'cores', { get: () => (seconds() * 1_000) / (Date.now() - one.started) })
  }

  /** Somebody connects to a program. */
  use(to: number, by: number): void {
    this.uses.push({ to, by })
  }

  /**
   * A simulator of Apple begins, with the program of the system that leads to all that runs in it. `says`: which one that
   * program is of.
   */
  boots(id: string, mark: string | null, { keep = false, says = true } = {}): number {
    this.booted.push({ id, name: 'iPhone 18', mark, keep })
    return this.start('/Library/Developer/launchd_sim', { simulator: says ? id : '', shows: false })
  }

  #marks(): Map<number, Marked> {
    return new Map(
      [...this.all.values()]
        .filter(({ own }) => own)
        .map(({ id, started, over, mark, shows, keep, terminal, bySystem, simulator }) => [
          id,
          { started, over, mark, shows, keep, terminal, bySystem, simulator },
        ]),
    )
  }

  #around = () => ({
    listens: new Map([...this.all.values()].filter(({ listens }) => listens.length > 0).map((o) => [o.id, o.listens])),
    ...{ uses: [...this.uses, ...this.byFile], abroad: this.abroad, windows: this.windows, sockets: this.sockets },
    clients: new Set([...this.clients, ...this.abroad, ...this.uses.map(({ by }) => by)]),
  })

  #programs = (): Programs => ({
    at: Date.now(),
    all: [...this.all.values()].map(({ listens: _, cores, deaf: __, lingers: ___, ...one }) => ({
      ...one,
      used: ((Date.now() - one.started) / 1_000) * cores,
      ...(this.silent.has('folders') ? { folder: null } : {}),
    })),
    placed: !this.silent.has('folders'),
  })

  /** All of it at this moment, for the rules alone. */
  seen = (): Seen => ({ programs: this.#programs(), marks: this.#marks(), around: this.#around(), busy: null })

  #say = async <T>(what: 'marks' | 'around' | 'ended' | 'programs' | 'simulators', it: () => T): Promise<T | null> =>
    this.silent.has(what) ? null : it()

  marks = () => this.#say('marks', () => this.#marks())
  around = () => this.#say('around', this.#around)
  ended = () => {
    this.watches++
    return this.#say('ended', () => new Set(this.closed))
  }
  simulators = () => this.#say('simulators', () => this.booted)
  async shutDown(simulator: string): Promise<void> {
    this.done.push(`shut down ${simulator}`)
    this.booted = this.booted.filter(({ id }) => id !== simulator)
  }

  signal = (id: number, signal: 'SIGTERM' | 'SIGKILL'): void => {
    const before = this.beforeSignal
    this.beforeSignal = null
    before?.()
    this.done.push(`${signal} ${id}`)
    const one = this.all.get(id)
    if (!one) throw new Error('ESRCH')
    if (!one.deaf.includes(signal)) this.ends(id)
  }

  /** What the engine asks beside the marks. */
  readonly computer = {
    programs: () => {
      this.looks++
      return this.#say('programs', this.#programs)
    },
    memory: async () => ({ total: 16 * GB, used: 15 * GB, swapped: 0, short: this.short }),
  }
}

/** An engine with tasks in a database, on that computer, whose clock only the test moves. */
export function setup({ more = [] as LeftSource[] } = {}) {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  onTestFinished(() => void vi.useRealTimers())
  const dataDir = temporaryFolder()
  const store = new Store(join(dataDir, 'vecdo.db'))
  onTestFinished(() => store.close())
  const computer = new PretendComputer()
  const marks = marksOf(dataDir)
  /** What the engine knows of a chat besides, and the chats that the app shows. */
  const states = new Map<string, TaskState>()
  const shown = new Set<string>()

  const project = (name: string, { isComputer = false, repositories = [] as string[] } = {}) => {
    const { id } = store.addProject({
      ...{ id: randomUUID(), name, path: join('/dev', name), git: true, branch: 'main', computer: isComputer },
    } as never)
    if (repositories.length > 0) store.setRepositories(id, repositories)
    return id
  }
  const { id: accountId } = store.addAccount({ id: randomUUID(), family: 'claude', label: 'S', home: '/h' } as never)
  const shop = project('shop')
  const task = (name = 'The API', { projectId = shop, leadChatId = null as string | null, folder = '/work' } = {}) => {
    const id = randomUUID()
    const path = join(folder, id)
    store.addWorkspace({ id, projectId, name, branch: `vecdo/${id}`, path, base: null, copy: false, leadChatId })
    const chatId = store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id
    const { [TASK_MARK]: mark = null } = marks.of(chatId)
    const begin = () => store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', text: 'Do it' } as never)
    const say = (event: TurnEvent) => {
      const turn = store.listTurns(id).at(-1)
      if (turn) store.append(turn, event)
    }
    const read = () => void store.readChat(chatId, store.getChat(chatId).lastSeq)
    return {
      ...{ id, chatId, path, mark, begin, say, read },
      /** Its agent leaves something running, by itself. */
      leaves: (file: string, more: Partial<One> = {}) => computer.start(file, { mark, folder: path, ...more }),
      /** The turn ends, and the user reads what came of it, or does not yet. */
      ends(event: TurnEvent = { type: 'turn.finished' }, isRead = true) {
        say(event)
        if (isRead) read()
      },
      /** What its chat says of what was left running. */
      told: () =>
        store.readEvents(chatId, 0, 1_000).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : [])),
      isRead: () => store.getChat(chatId).readSeq === store.getChat(chatId).lastSeq,
      /** What its agent hears of that with the next message. */
      heard: () => leftSince(store.readEvents(chatId, 0, 1_000).map(({ event }) => event)),
    }
  }

  /** An engine that begins now, like after a crash of the one before. It looks by itself when its time has come. */
  const make = (times: ConstructorParameters<typeof LeftBehind>[0]['times'] = {}) => {
    const left = new LeftBehind({
      ...{ eyes: computer, computer: computer.computer, more, store, dataDir, engine: ENGINE, times },
      ...{ stateOf: ({ id }) => states.get(id), shows: (id) => shown.has(id) },
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })
    store.onEvent((event) => left.heard(event))
    onTestFinished(() => left.close())
    left.begin()
    return left
  }
  /** So much time goes by, with all that happens in it. */
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const log = () => store.listPassed({}).passed.map(({ title, detail, by }) => ({ title, detail, by }))
  return { ...{ store, dataDir, computer, marks, states, shown, accountId, shop, project, task, make, pass, log } }
}
