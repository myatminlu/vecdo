import { randomUUID } from 'node:crypto'
import type { GitHub } from './github.ts'
import type { Store } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { stateOf } from './vecdo-bot-pulls.ts'

// "Later", "on that day", "when that is out": what Vecdo Bot puts off until something happens, as the owner asked on
// 2026-12-26 and 27, so that it does not depend on somebody remembering it. The bot says what it waits for
// (`wake_me_when`), and the engine looks at that itself, without a model, and wakes it once.
//
// - It is in the database, so a restart loses none, and it is told once: the wake-up is stored under its id before it is
//   taken off the list.
// - Nothing is looked at while the user stopped or paused the bot. What was due meanwhile is told when it goes on.
// - None waits for ever without a word: what has not happened after a month is told as that.
// - It is a note of the bot and no order of the owner, and gives it no right.

const DAY_MS = 24 * 60 * 60_000
/** What has not happened by then is told as that. */
export const LONGEST_MS = 30 * DAY_MS
/** The latest time that it may wait for: what is later than this nobody means. */
export const FURTHEST_MS = 366 * DAY_MS
/** So many GitHub is asked about at one look, those first that were not for the longest, so that no number holds them. */
const AT_A_LOOK = 30

/** What it waits for: a time, a pull request, or the next release of a repository after `tag`. */
export type WaitFor =
  | { at: number }
  | { pull: number; repo: string; is: 'merged' | 'green' }
  | { release: true; repo: string; tag: string | null }

/** The same as the bot asks for it: which release is the newest now the engine finds out. */
export type WaitAsked = Exclude<WaitFor, { release: true }> | { release: true; repo: string }

export interface Wait {
  id: string
  since: number
  for: WaitFor
  /** What the bot wants to do then, in its words. */
  why: string
  /** The steps of its todo list that wait for this (`KnownStep.id`). */
  steps?: string[]
}

type Sees = Pick<GitHub, 'pullRequestOf' | 'ci' | 'releases'>

/** A time as a person says it, because the user reads what happened too, like "Dec 28, 8:00 AM". */
export const personTime = (at: number): string =>
  new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** What it waits for, in words. */
export function waitWords(what: WaitFor): string {
  if ('at' in what) return clock(what.at)
  const repo = inLine(what.repo, 80)
  if ('release' in what) return `the next release of ${repo}`
  return `#${what.pull} of ${repo} is ${what.is === 'green' ? 'green, merged or closed' : 'merged or closed'}`
}

/** All of it as the bot reads it each time. `''`: it waits for nothing. */
export const waitsText = (waits: readonly Wait[]): string =>
  waits.length === 0
    ? ''
    : `- You wait for this, and Vecdo wakes you (wake_me_when):\n${waits
        .slice(0, SHOWN)
        .map((wait) => `  - [${wait.id}] ${waitWords(wait.for)}: ${inLine(wait.why, 160)}`)
        .join('\n')}${waits.length > SHOWN ? `\n  - and ${waits.length - SHOWN} more` : ''}`
const SHOWN = 20

/** Whether both are the same, so that it does not wait twice. */
const isSame = (one: WaitFor, other: WaitFor): boolean =>
  JSON.stringify(Object.entries(one).toSorted()) === JSON.stringify(Object.entries(other).toSorted())

export class BotWaits {
  readonly #store: Store
  readonly #github: Sees
  /** Wakes the bot for one, with what happened. */
  readonly #tells: (wait: Wait, happened: string) => void
  /** When GitHub was asked about each. */
  readonly #askedAt = new Map<string, number>()
  #looking: Promise<void> | null = null
  #closed = false

  constructor(parts: { store: Store; github: Sees; tells: (wait: Wait, happened: string) => void }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#tells = parts.tells
  }

  close(): void {
    this.#closed = true
  }

  list(): Wait[] {
    return this.#store.getWaits()
  }

  /**
   * Waits for something from now on, or says that it is so already. One that waits for the same takes the place of the one
   * before, with its steps. `step`: the one that waits for this. Throws when GitHub does not know it, or for a release when
   * it gives no answer, because nobody could tell then which one is the next.
   */
  async add(asked: WaitAsked, why: string, now: number, step?: string): Promise<{ wait: Wait } | { already: string }> {
    let what: WaitFor
    if ('release' in asked) {
      const [newest] = await this.#github.releases(asked.repo)
      what = { ...asked, tag: newest?.tag ?? null }
    } else what = asked
    if ('pull' in what) {
      const { pull, repo } = what
      const found = await this.#github.pullRequestOf(repo, pull).catch(() => undefined)
      if (found === null) throw new Error(`GitHub knows no pull request #${pull} in ${inLine(repo, 80)}.`)
      const already = found && (await this.#seen(what).catch(() => null))
      if (already) return { already }
    }
    const all = this.list()
    const before = all.filter((one) => isSame(one.for, what))
    const steps = [...new Set([...before.flatMap((one) => one.steps ?? []), ...(step ? [step] : [])])]
    const wait: Wait = {
      id: randomUUID().slice(0, 8),
      since: now,
      for: what,
      why,
      ...(steps.length > 0 ? { steps } : {}),
    }
    this.#store.setWaits([...all.filter((one) => !before.includes(one)), wait])
    return { wait }
  }

  /** `undefined`: there is none with this id. */
  drop(id: string): Wait | undefined {
    const waits = this.list()
    const wait = waits.find((one) => one.id === id)
    if (wait) this.#store.setWaits(waits.filter((one) => one !== wait))
    return wait
  }

  /** Waits again for what `drop` gave, as it was. One that waits for the same by now has taken its place. */
  back(dropped: readonly Wait[]): void {
    const waits = this.list()
    const again = dropped.filter((one) => !waits.some((other) => other.id === one.id || isSame(other.for, one.for)))
    if (again.length > 0) this.#store.setWaits([...waits, ...again])
  }

  /** What the clock alone says: which times have come, and what waited too long. */
  tick(now: number): void {
    for (const wait of this.list()) {
      if ('at' in wait.for) {
        if (wait.for.at <= now) this.#happened(wait, `${personTime(wait.for.at)} has come`)
      } else if (now - wait.since > LONGEST_MS)
        this.#happened(wait, `Not yet: ${waitWords(wait.for)}, since ${personTime(wait.since)}`)
    }
  }

  /** Asks GitHub about the others. */
  look(now: number): Promise<void> {
    this.#looking ??= this.#look(now).finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  async #look(now: number): Promise<void> {
    const all = this.list()
    for (const id of this.#askedAt.keys()) if (!all.some((one) => one.id === id)) this.#askedAt.delete(id)
    const askedAt = ({ id }: Wait) => this.#askedAt.get(id) ?? 0
    const some = all
      .filter((wait) => !('at' in wait.for))
      .toSorted((a, b) => askedAt(a) - askedAt(b))
      .slice(0, AT_A_LOOK)
    for (const wait of some) {
      if (this.#closed) return
      if ('at' in wait.for) continue
      this.#askedAt.set(wait.id, now)
      const happened = await this.#seen(wait.for).catch(() => null) // asked again at the next look
      if (this.#closed) return
      // The bot may have dropped it meanwhile.
      if (happened && this.list().some(({ id }) => id === wait.id)) this.#happened(wait, happened)
    }
  }

  async #seen(what: Exclude<WaitFor, { at: number }>): Promise<string | null> {
    const repo = inLine(what.repo, 80)
    if ('release' in what) {
      const [newest] = await this.#github.releases(what.repo)
      return newest && newest.tag !== what.tag ? `The release ${inLine(newest.tag, 40)} of ${repo} is out` : null
    }
    const found = await this.#github.pullRequestOf(what.repo, what.pull)
    if (!found) return null
    if (found.state !== 'OPEN') return `#${what.pull} of ${repo} was ${found.state === 'MERGED' ? 'merged' : 'closed'}`
    if (what.is === 'merged') return null
    return stateOf(await this.#github.ci(what.repo, found.headRefOid)) === 'green'
      ? `All checks of #${what.pull} of ${repo} are green`
      : null
  }

  #happened(wait: Wait, happened: string): void {
    // Stored for the wake-up first: an end of the engine in between tells it again under the same id, which is once.
    this.#tells(wait, happened)
    this.drop(wait.id)
  }
}
