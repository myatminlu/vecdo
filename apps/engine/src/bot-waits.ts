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
const LONGEST_MS = 30 * DAY_MS
/** So many at once, which nobody needs, and which GitHub is asked about every few minutes. */
export const MOST_WAITS = 100

/** What it waits for: a time, a pull request, or the next release of a repository after `tag`. */
export type For =
  | { at: number }
  | { pull: number; repo: string; is: 'merged' | 'green' }
  | { release: true; repo: string; tag: string | null }

export interface Wait {
  id: string
  since: number
  for: For
  /** What the bot wants to do then, in its words. */
  why: string
}

type Sees = Pick<GitHub, 'pullRequestOf' | 'ci' | 'releases'>

/** What it waits for, in words. */
export function waitWords(what: For): string {
  if ('at' in what) return clock(what.at)
  const repo = inLine(what.repo, 80)
  if ('release' in what) return `the next release of ${repo}`
  return `#${what.pull} of ${repo} is ${what.is === 'green' ? 'green, merged or closed' : 'merged or closed'}`
}

export class BotWaits {
  readonly #store: Store
  readonly #github: Sees
  /** Wakes the bot for one, with what happened. */
  readonly #tells: (wait: Wait, happened: string) => void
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

  add(what: For, why: string, now: number): Wait {
    const wait = { id: randomUUID().slice(0, 8), since: now, for: what, why }
    this.#store.setWaits([...this.list(), wait])
    return wait
  }

  /** `undefined`: there is none with this id. */
  drop(id: string): Wait | undefined {
    const waits = this.list()
    const wait = waits.find((one) => one.id === id)
    if (wait) this.#store.setWaits(waits.filter((one) => one !== wait))
    return wait
  }

  /** What the clock alone says: which times have come, and what waited too long. */
  tick(now: number): void {
    for (const wait of this.list()) {
      if ('at' in wait.for) {
        if (wait.for.at <= now) this.#happened(wait, `It is ${clock(wait.for.at)}`)
      } else if (now - wait.since > LONGEST_MS)
        this.#happened(wait, `Nothing happened there since ${clock(wait.since)}`)
    }
  }

  /** Asks GitHub about the others. */
  look(): Promise<void> {
    this.#looking ??= this.#look().finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  async #look(): Promise<void> {
    for (const wait of this.list()) {
      if ('at' in wait.for) continue
      const happened = await this.#seen(wait.for).catch(() => null) // asked again at the next look
      if (this.#closed) return
      // The bot may have dropped it meanwhile.
      if (happened && this.list().some(({ id }) => id === wait.id)) this.#happened(wait, happened)
    }
  }

  async #seen(what: Exclude<For, { at: number }>): Promise<string | null> {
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
