/**
 * A part of a command line, as the shells build one from others: what stands in ( … ), after &&, in a branch or a loop,
 * or in a function. Only the readers of the shells know them, and the policy follows by them where each command runs.
 */
export interface Part {
  /** The part around it, `null` for the line itself. */
  readonly within: Part | null
  /**
   * `surely`: once and in its turn, whenever the part around it runs. `maybe`: not in every run, or in a shell of its
   * own, whose folder counts for it alone. `later`: whenever something calls it, like a function.
   */
  runs: 'surely' | 'maybe' | 'later'
  /** It runs only after what stands before it went well, or only after that failed, like else after what if looks at. */
  readonly after?: '&&' | '||'
  /** It may begin again where it ended. */
  readonly loops?: true
  /** It may end after each of its commands, like try { … }. */
  tries?: true
  /** And before the first of them, like at throw. */
  early?: true
  /** Something in it runs where one of its commands failed, as || or an else stands in it. */
  fails?: true
}

/** Whether something stands in a function, so that it runs only once that is called. */
export function isLater(part: Part | null | undefined): boolean {
  for (let at = part ?? null; at; at = at.within) if (at.runs === 'later') return true
  return false
}

export type More = Partial<Pick<Part, 'after' | 'loops' | 'tries'>>

/** What stands between two commands: ; also for the end of a line. */
export type Sign = ';' | '&' | '&&' | '||' | '|'

/** Where a reader is while it goes along a line: a list of commands in a group in another list, and so on. */
interface Level {
  /** The group itself, or the branch of it that is read now, and the group. */
  base: Part
  readonly group: Part
  /** From one ; to the next, the last part of it after && or ||, and one command of a pipe. */
  list: Part
  last: Part
  pipe: Part
  /** The sign before `last` is ||. */
  or: boolean
  /** Something stands since the last sign, which a new line ends. */
  begun: boolean
  /** One of its commands ran for sure. */
  ran: boolean
}

export class LineParts {
  readonly #levels: Level[]
  readonly #outer: LineParts | undefined
  /** Whether the whole line runs in its order, so that nobody needs its parts. */
  #plain = true

  /** `outer`: the line around it, whose $(…) this one is. */
  constructor(outer?: LineParts) {
    this.#outer = outer
    const group = outer ? this.#part(outer.here, 'maybe') : this.#part(null, 'surely')
    this.#levels = [this.#level(group)]
  }

  get isPlain(): boolean {
    return this.#plain
  }

  /** The part in which the next command stands. */
  get here(): Part {
    return this.#top.pipe
  }

  get #top(): Level {
    const top = this.#levels.at(-1)
    if (!top) throw new Error('A line has a first level.')
    return top
  }

  #part(within: Part | null, runs: Part['runs'], more: More = {}): Part {
    if (runs !== 'surely' || more.loops || more.tries) this.#isNotPlain()
    return { within, runs, ...more }
  }

  #isNotPlain(): void {
    this.#plain = false
    if (this.#outer) this.#outer.#isNotPlain()
  }

  #level(group: Part): Level {
    const list = this.#part(group, 'surely')
    return {
      base: group,
      group,
      list,
      last: list,
      pipe: this.#part(list, 'surely'),
      or: false,
      begun: false,
      ran: false,
    }
  }

  /** A command, or a word of one, stands here. */
  begin(): void {
    this.#top.begun = true
  }

  /** A group begins, like ( or {. */
  open(runs: Part['runs'], more: More = {}): void {
    this.begin()
    this.#levels.push(this.#level(this.#part(this.here, runs, more)))
  }

  /** The group ends that began last. */
  close(): void {
    if (this.#levels.length > 1) this.#levels.pop()
  }

  /** Another branch of the group begins, like after then or else. */
  branch(runs: Part['runs'], more: More = {}): void {
    const top = this.#top
    if (more.after === '||') top.group.fails = true
    top.base = this.#part(top.group, runs, more)
    this.next(';')
  }

  /** A command stands here, which runs whenever the group does. */
  run(): void {
    this.begin()
    if (this.#top.last === this.#top.list) this.#top.ran = true
  }

  /** A try { … } around it ends here, at throw. */
  throws(): void {
    for (const { group, ran } of this.#levels.toReversed()) {
      if (ran) return
      if (group.tries) group.early = true
    }
  }

  /** The groups around it may end here, like a loop at break and a function at return. */
  mayEnd(): void {
    for (const { group } of this.#levels) group.tries = true
    this.#isNotPlain()
  }

  next(sign: Sign): void {
    const top = this.#top
    const isAside = (part: Part) => {
      part.runs = 'maybe'
      this.#isNotPlain()
    }
    top.begun = false
    if (sign === '|') {
      // Each command of a pipe has a shell of its own.
      isAside(top.pipe)
      top.pipe = this.#part(top.last, 'maybe')
      return
    }
    if (sign === '&&' || sign === '||') {
      // a || b && c is (a || b) && c.
      const around = sign === '&&' && !top.or ? top.last : top.list
      top.or = sign === '||'
      if (top.or) top.list.fails = true
      top.last = this.#part(around, 'maybe', { after: sign })
    } else {
      // The whole list goes on beside the line, but in zsh only the last command of it.
      if (sign === '&') {
        isAside(top.list)
        top.list.tries = true
      }
      top.list = top.last = this.#part(top.base, 'surely')
      top.or = false
    }
    top.pipe = this.#part(top.last, 'surely')
  }

  /** The line ends, which ends the list too, but not after a sign, like && at its end. */
  endLine(): void {
    if (this.#top.begun) this.next(';')
  }
}
