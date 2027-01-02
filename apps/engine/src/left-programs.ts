import { availableParallelism } from 'node:os'
import { busyBetween } from './computer.ts'
import { type ComputerEyes, type Programs, type Running, SIMULATOR } from './computer-look.ts'
import {
  isDatabase,
  isEmulator,
  isIdleAnyway,
  isNamedDatabase,
  isOfProject,
  isShared,
  markOf,
  mayNeedData,
  type Named,
  namedIn,
  reaches,
  type Seen,
  type Stays,
  type Tree,
  treesOf,
  usersOf,
  WITH_EMULATOR,
  WITH_SIMULATOR,
  whyItStays,
} from './left-rules.ts'
import type { MarkEyes, Marks } from './program-marks.ts'

// The programs and the simulators of Apple that tasks left running, as left-behind.ts hears of them, and how they end.

/** Something that a task left running: a program with all that it started, a simulator, or containers. */
export interface Left {
  /** What it is known by for as long as it runs. Another one may get the same later, with another start. */
  key: string
  startedAt: number
  /** The chat whose agent or check started it. */
  chatId: string
  named: Named[]
  stays: Stays | null
  /** The same for the user who ends it by hand, for whom it does not count that its agent was told to keep it. */
  byHand: Stays | null
  /** Somebody on another computer may use it, and so what else this chat left. */
  shared: boolean
  /** All tasks of its project may use it, like a database, and not only its own. */
  ofProject: boolean
  /** A database, or something with one: what it has is asked for also by what is not connected to it at the moment. */
  isBase: boolean
  /** It may be what asks such a one, like a web server. */
  asks: boolean
  /** It may be at work although it does nothing now: it was for much of its time, or is connected to something itself. */
  mayWork: boolean
  /**
   * How many processors it kept busy since the look before, and 0 for what has nothing that it could be at. `null`: nobody
   * can tell yet.
   */
  cores: number | null
  /** Where it works, `null` for what has no folder. */
  folder: string | null
  /** The ports of this computer by which it is reached. */
  ports: readonly number[]
  /** What stands in the work of a task that uses it, where no port says that. */
  words: readonly string[]
  /** Its programs, and those that are connected to them from outside: 0 for somebody whom the system does not name. */
  ids: ReadonlySet<number>
  users: ReadonlySet<number>
  /** Ends it. `may` is asked in the moment before something is done. Whether it ended, `null`: nothing was done. */
  end(may: () => boolean, how?: Ends): Promise<boolean | null>
}

/** How something ends. */
export interface Ends {
  /** Somebody waits for it. */
  soon?: boolean
  /** The user ends it themselves, so what does not end when it is asked to is forced, where nothing can be lost by that. */
  byHand?: boolean
}

/** What runs at one moment. */
export interface Found {
  left: Left[]
  /** The programs through which the app of the user reaches the engine, and the pages in its own browser. */
  apps: ReadonlySet<number>
  /** Something may run that is not in it, because the system did not say which simulators do. */
  isPart?: boolean
}
export const NOTHING: Found = { left: [], apps: new Set() }

/** So much of one processor, from one look to the next, is work. A server that nobody uses takes far less. */
export const BUSY = 0.25

/** How long a program gets to end with those that it started, each of them by itself after that, and an emulator. */
export interface EndTimes {
  politeMs: number
  endsMs: number
  emulatorMs: number
}

/** Two looks say how busy something was between them only when they are this far apart. */
export const GAP_MS = 1_000
/** How long each gets after a signal while somebody waits for it, like the archive of its task, and an emulator. */
const SOON_MS = 3_000
const SOON_EMULATOR_MS = 20_000
/** How long what the user ends by hand gets besides, before it is forced: ten seconds in all, as with Docker. */
const FORCED_MS = 7_000
/** How often it looks whether a program has ended. */
const POLL_MS = 250
/** What shows a simulator, or runs something in it. */
const SHOWS_SIMULATOR = /\/(Simulator|Xcode[^/]*)\.app\/|(^|\/)(xcodebuild|simctl)$/

interface Parts {
  eyes: MarkEyes
  computer: Pick<ComputerEyes, 'programs'>
  marks: Marks
  /** The program of the engine. */
  engine: number
  times: EndTimes
  wait: (ms: number) => Promise<unknown>
  /** Whether a folder is one in which the task of a chat works. */
  isPlace: (chatId: string, folder: string) => boolean
  /** Whether an agent or a check of a chat worked at this time. */
  isFromTurn: (chatId: string, started: number) => boolean
}

/** The programs at the last look, and how busy each was until then. */
interface Last {
  ran: Programs | null
  busy: Seen['busy']
}

export class LeftPrograms {
  readonly #parts: Parts
  readonly #ofClock: Last = { ran: null, busy: null }
  readonly #beside: Last = { ran: null, busy: null }

  constructor(parts: Parts) {
    this.#parts = parts
  }

  /**
   * What is left now, `null` when nobody can tell. The marks alone say that it is nothing, which is nearly always so and
   * costs nearly nothing, and while only agents work, nobody asks who is connected to whom, which costs the most.
   * `isOfClock`: how busy something was counts from one look of the clock to its next, so that no look beside it, like that
   * of the tab Computer every few seconds, hides what was at work before.
   */
  async look(isOfClock = false): Promise<Found | null> {
    const { eyes, computer, marks: ofVecdo, engine } = this.#parts
    const marks = await eyes.marks()
    if (!marks) return null
    const all = [...marks.values()]
    const isMarked = all.some(({ mark }) => ofVecdo.chatOf(mark) !== null)
    const hasSimulator = all.some(({ simulator }) => simulator !== null)
    if (!isMarked && !hasSimulator) {
      for (const last of [this.#ofClock, this.#beside]) last.ran = null
      return NOTHING
    }
    const programs = await computer.programs()
    if (!programs?.placed) return null
    const last = isOfClock ? this.#ofClock : this.#beside
    if (!last.ran || Math.abs(programs.at - last.ran.at) >= GAP_MS) {
      last.busy = last.ran && busyBetween(last.ran, programs, availableParallelism())
      last.ran = programs
    }
    const trees = treesOf({ marks, programs }, ofVecdo.chatOf, engine)
    if (trees.length === 0 && !hasSimulator) return NOTHING
    const around = await eyes.around()
    if (!around) return null
    const seen: Seen = { marks, programs, around, busy: last.busy }
    const simulators = hasSimulator ? await this.#simulators(seen) : []
    const toEngine = around.uses.filter(({ to, by }) => to === engine && marks.get(by)?.mark === null)
    return {
      left: [...trees.map((tree) => this.#leftOf(tree, seen)), ...(simulators ?? [])],
      ...{ apps: new Set(toEngine.map(({ by }) => by)), isPart: simulators === null },
    }
  }

  /**
   * The folders in which somebody else runs a server, like the user in a terminal. `null`: nobody can tell. A database
   * needs nothing that a task left, and some, like Redis, write over their environment, so that one of a task looks as if
   * it was of somebody else.
   */
  async servers(): Promise<ReadonlySet<string> | null> {
    const { eyes, computer, marks: ofVecdo } = this.#parts
    const [marks, programs, around] = await Promise.all([eyes.marks(), computer.programs(), eyes.around()])
    if (!marks || !programs?.placed || !around) return null
    const serving = programs.all.filter((one) => around.listens.has(one.id) && !isNamedDatabase(one))
    const others = serving.filter((one) => ofVecdo.chatOf(markOf(one, marks)?.mark ?? null) === null)
    return new Set(others.flatMap(({ folder }) => folder ?? []))
  }

  /** Whether one of these chats has something left, by the marks alone, which costs next to nothing. */
  async isOf(chats: ReadonlySet<string>): Promise<boolean> {
    const marks = await this.#parts.eyes.marks()
    return [...(marks?.values() ?? [])].some(({ mark }) => chats.has(this.#parts.marks.chatOf(mark) ?? ''))
  }

  #leftOf(tree: Tree, seen: Seen): Left {
    const { marks } = this.#parts
    const { chatId, top, all } = tree
    const work = {
      isPlace: (folder: string) => this.#parts.isPlace(chatId, folder),
      isFromTurn: (started: number) => this.#parts.isFromTurn(chatId, started),
    }
    const [stays, byHand] = [false, true].map((is) => whyItStays(tree, seen, marks.chatOf, work, is)) as [
      Stays | null,
      Stays | null,
    ]
    const isBase = isDatabase(tree, seen.around)
    /** How many processors it kept busy since it began. */
    const worked = all.reduce((sum, { used }) => sum + used, 0) / Math.max(1, (seen.programs.at - top.started) / 1_000)
    return {
      ...{ key: `program ${top.id}`, startedAt: top.started, chatId, folder: top.folder },
      ...{ named: namedIn(tree, seen.around), stays, byHand },
      ...{ shared: isShared(tree, seen.around), ofProject: isOfProject(tree, seen.around) },
      ...{ isBase, asks: mayNeedData(tree, seen.around), mayWork: worked >= BUSY || reaches(tree, seen) },
      cores: isIdleAnyway(tree) ? 0 : seen.busy && all.reduce((sum, { id }) => sum + (seen.busy?.get(id) ?? 0), 0),
      ports: all.flatMap(({ id }) => seen.around.listens.get(id) ?? []),
      words: isEmulator(tree) ? WITH_EMULATOR : [],
      ...{ ids: new Set(all.map(({ id }) => id)), users: usersOf(tree, seen) },
      end: (may, how) => this.#endTree(tree, may, how, isBase || byHand === 'data'),
    }
  }

  /**
   * The simulators of Apple that a task booted, by the mark that `simctl` gave them, `null` when it does not answer. What
   * runs in one is never a tree of a task by itself: an app that an agent started in the simulator of the user has the mark
   * too.
   */
  async #simulators({ marks, programs: { all }, around }: Seen): Promise<Left[] | null> {
    const { eyes, marks: ofVecdo, isFromTurn } = this.#parts
    const roots = all.filter(({ file }) => SIMULATOR.test(file))
    const isShown = all.some(({ file }) => SHOWS_SIMULATOR.test(file))
    const found = roots.length > 0 ? await eyes.simulators() : []
    if (!found) return null
    return found.flatMap(({ id, mark, keep }): Left[] => {
      const chatId = ofVecdo.chatOf(mark)
      if (chatId === null) return []
      const own = roots.filter((root) => markOf(root, marks)?.simulator?.toUpperCase() === id.toUpperCase())
      // Where nothing says which programs are in which, all of them count for each.
      const its = own.length > 0 ? own : roots
      const inside = new Set(its.map((root) => root.id))
      for (const above of inside) for (const one of all) if (one.parent === above) inside.add(one.id)
      const isOwn = its.every(({ started }) => isFromTurn(chatId, started))
      // An app that another task started there uses it, as somebody who is connected does.
      const marked = all.filter((one) => inside.has(one.id)).map((one) => markOf(one, marks)?.mark ?? null)
      const isShared = marked.some((other) => other !== null && other !== mark)
      const users = around.uses.filter(({ to, by }) => inside.has(to) && !inside.has(by)).map(({ by }) => by)
      const shown = isShown ? 'window' : null
      return [
        {
          ...{ key: `simulator ${id}`, startedAt: Math.min(...its.map(({ started }) => started)), chatId },
          ...{ named: [{ name: 'a simulator of Apple', ports: [] }], folder: null, shared: false, ofProject: true },
          ...{ stays: !isOwn ? 'unknown' : keep ? 'kept' : shown, byHand: isOwn ? shown : 'foreign' },
          ...{ cores: 0, ports: [], words: WITH_SIMULATOR, isBase: false, asks: false, mayWork: false },
          ...{ ids: new Set<number>(), users: new Set(isShared ? [...users, 0] : users) },
          end: async (may) => {
            if (!may()) return null
            return eyes.shutDown(id).then(
              () => true,
              () => false,
            )
          },
        },
      ]
    })
  }

  /**
   * Ends a tree: the first program, which ends what it started, and then each of the others by itself. Vecdo by itself
   * never forces it, because nobody can tell which one still writes what it has, and for the user it forces nothing that
   * has data (`keeps`), nor an emulator, which keeps its state first and takes a while for that. The first one is asked
   * only once, because many take a second time as an order to end at once.
   */
  async #endTree(tree: Tree, may: () => boolean, how: Ends = {}, keeps: boolean): Promise<boolean | null> {
    const { soon = false, byHand = false } = how
    const { politeMs, endsMs, emulatorMs } = this.#parts.times
    const upTo = (ms: number, mostMs = SOON_MS) => (soon ? Math.min(ms, mostMs) : ms)
    if (!(await this.#ask([tree.top], may))) return null
    const firstMs = isEmulator(tree) ? upTo(emulatorMs, SOON_EMULATOR_MS) : upTo(politeMs)
    if (await this.#areGone(tree.all, firstMs)) return true
    await this.#ask(tree.all.slice(1))
    const mayForce = byHand && !keeps && !isEmulator(tree)
    if (await this.#areGone(tree.all, mayForce ? FORCED_MS : upTo(endsMs))) return true
    if (!mayForce) return false
    await this.#ask(tree.all, undefined, 'SIGKILL')
    return this.#areGone(tree.all, SOON_MS)
  }

  /**
   * Asks those of these programs to end that are still the same ones, which is looked at right before: the system gives
   * the number of a program that has ended to another one. Whether one was there.
   */
  async #ask(of: readonly Running[], may = () => true, signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<boolean> {
    const marks = await this.#parts.eyes.marks()
    const there = marks ? of.filter((one) => markOf(one, marks) !== null) : []
    if (there.length === 0 || !may()) return false
    for (const { id } of there) {
      try {
        this.#parts.eyes.signal(id, signal)
      } catch {} // it has ended in this moment
    }
    return true
  }

  async #areGone(all: readonly Running[], withinMs: number): Promise<boolean> {
    for (let waited = 0; ; waited += POLL_MS) {
      const marks = await this.#parts.eyes.marks()
      if (marks && all.every((one) => markOf(one, marks) === null)) return true
      if (waited >= withinMs) return false
      await this.#parts.wait(POLL_MS)
    }
  }
}
