// Which tasks the user chose, to do something with all of them at once, as the owner asked on 2026-12-31. There is one
// selection for the whole window: a task that is chosen on the Board is chosen in the sidebar too, because it is the same
// one. Only what is on the screen counts. What a filter, a search, a fold or another page takes away is neither counted
// nor acted on, so that nobody deletes what they do not see any more; it is chosen again once it is there again. No React
// and no page here, so that tests can check it: what is on the screen, `look` says (rows.ts).

/** A list in which tasks are chosen, like the Board. */
export interface Place {
  name: string
  /** The tasks of its rows that are on the screen, in the order in which they stand there. */
  shown: () => readonly string[]
  /**
   * For a page that draws only the first ones of all that fits: all of them, and what draws them, so that "Select all" is
   * about what the search and the filters found, and not about how much of it was drawn.
   */
  whole?: { ids: readonly string[]; draw: () => void } | undefined
}

/** What is chosen now, a new object whenever anything of it is otherwise. */
export interface Chosen {
  /** Those on the screen, in the order in which they stand there. Only these are acted on. */
  ids: readonly string[]
  /** All of them, also those that the screen does not show now. */
  all: ReadonlySet<string>
  /** The user asked to select, so that every row shows its box, also while none is ticked. */
  asked: boolean
  /** How many there are to choose where the user chose last, and whether each of them is. */
  there: { count: number; every: boolean }
  /** The tasks that a chosen main chat split off are chosen with it, wherever they stand. */
  along: boolean
}

export const NOTHING_CHOSEN: Chosen = {
  ids: [],
  all: new Set(),
  asked: false,
  there: { count: 0, every: false },
  along: false,
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, at) => id === b[at])

export class TaskSelection {
  readonly #look: () => readonly string[]
  readonly #listeners = new Set<() => void>()
  /** The places on the screen, the one that came last at the end. */
  readonly #places = new Set<Place>()
  #chosen: ReadonlySet<string> = new Set()
  /** The one picked last, from which a range goes. */
  #from: string | null = null
  /** Where the last range ended, or the one picked last: from there the keys make it longer or shorter. */
  #end: string | null = null
  /** What the last range added, which another one from the same task takes back first, so that it can be made shorter. */
  #range: readonly string[] = []
  #asked = false
  #along = false
  /** Where the user chose last. */
  #where: Place | null = null
  #now: Chosen = NOTHING_CHOSEN
  #soon = false

  /** `look`: the tasks of all rows that are on the screen, in the order in which they stand there. */
  constructor(look: () => readonly string[]) {
    this.#look = look
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  readonly now = (): Chosen => this.#now

  /** Whether a task is chosen, also while the screen does not show it. */
  has = (id: string): boolean => this.#chosen.has(id)

  /** A place came onto the screen. Gives back what takes it away again. */
  add(place: Place): () => void {
    this.#places.add(place)
    this.changed()
    return () => {
      this.#places.delete(place)
      if (this.#where === place) this.#where = null
      this.changed()
    }
  }

  /** Shows the boxes, with none ticked yet, like "Select tasks…". `name`: the place that "Select all" is about then. */
  ask(name: string): void {
    this.#asked = true
    this.#where = [...this.#places].find((place) => place.name === name) ?? this.#where
    this.#say()
  }

  /** Ticks a task, or takes its tick away. */
  toggle(id: string, where: Place | null = this.#where): void {
    const next = new Set(this.#chosen)
    if (!next.delete(id)) next.add(id)
    this.#choose(next, id, where)
  }

  /** Ticks a task, from which the next range goes. */
  begin(id: string, where: Place | null = this.#where): void {
    this.#choose(new Set(this.#chosen).add(id), id, where)
  }

  /** From the one picked last to this one, as they stand in `list`: all between them too. Without one there, only this. */
  reach(id: string, list: readonly string[], where: Place | null = this.#where): void {
    const [from, to] = [this.#from === null ? -1 : list.indexOf(this.#from), list.indexOf(id)]
    if (from === -1 || to === -1) {
      this.begin(id, where)
      return
    }
    const taken = new Set(this.#range)
    const kept = [...this.#chosen].filter((one) => !taken.has(one))
    const between = list.slice(Math.min(from, to), Math.max(from, to) + 1)
    const start = this.#from
    this.#choose(new Set([...kept, ...between]), start, where)
    this.#range = between.filter((one) => one !== start && !kept.includes(one))
    this.#end = id
  }

  /** Whether the next step from this task goes on with the last range, which began in this list and ended here. */
  goesOnFrom = (id: string, list: readonly string[]): boolean =>
    id === this.#end && this.#from !== null && list.includes(this.#from)

  /** All that can be chosen where the user chose last, or in this place. */
  chooseAll(where: Place | null = this.#here()): void {
    if (!where) return
    where.whole?.draw()
    this.#choose(new Set([...this.#chosen, ...(where.whole?.ids ?? where.shown())]), null, where)
  }

  /** With the tasks that the chosen main chats split off, or without them. */
  take(along: boolean): void {
    this.#along = along
    this.#say()
  }

  /** Nothing is chosen any more, and no box shows by itself. */
  clear(): void {
    this.#asked = false
    this.#along = false
    this.#choose(new Set(), null, this.#where)
  }

  /** Lets these go, because it was done with them or they are gone. With the last of them the selecting is over. */
  drop(ids: Iterable<string>): void {
    const next = new Set(this.#chosen)
    for (const id of ids) next.delete(id)
    if (next.size === this.#chosen.size) return
    if (next.size === 0) this.clear()
    else this.#choose(next, null, this.#where)
  }

  /** Lets go what the screen does not show, like after something was done with what it shows. */
  keepShown(): void {
    this.#choose(new Set(this.#now.ids), this.#from, this.#where)
  }

  /**
   * Rows came or went, or are out of sight now. Said once for all that changes in the same moment: a task that goes from
   * one group to another is gone and there again.
   */
  changed(): void {
    if (this.#soon || (!this.#asked && this.#chosen.size === 0)) return
    this.#soon = true
    queueMicrotask(() => {
      this.#soon = false
      this.#say()
    })
  }

  #choose(chosen: ReadonlySet<string>, from: string | null, where: Place | null): void {
    this.#chosen = chosen
    this.#from = from
    this.#end = from
    this.#range = []
    this.#where = where
    this.#say()
  }

  /** The place that "Select all" is about: where the user chose last, else the one that came last, which is the page. */
  #here = (): Place | null =>
    (this.#where && this.#places.has(this.#where) ? this.#where : [...this.#places].at(-1)) ?? null

  #say(): void {
    const before = this.#now
    const [chosen, asked, along] = [this.#chosen, this.#asked, this.#along]
    const shown = chosen.size > 0 ? this.#look().filter((id) => chosen.has(id)) : []
    const ids = same(shown, before.ids) ? before.ids : shown
    const here = chosen.size > 0 || asked ? this.#here() : null
    const every = here ? (here.whole?.ids ?? here.shown()) : []
    const there = { count: every.length, every: every.length > 0 && every.every((id) => chosen.has(id)) }
    const kept = there.count === before.there.count && there.every === before.there.every
    if (ids === before.ids && chosen === before.all && asked === before.asked && along === before.along && kept) return
    this.#now = { ids, all: chosen, asked, along, there: kept ? before.there : there }
    for (const listener of [...this.#listeners]) listener()
  }
}
