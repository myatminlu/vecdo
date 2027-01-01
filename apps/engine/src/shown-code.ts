import { RequestError } from '@vecdo/protocol'
import type { AgentProcess, LoginWay } from './agent-process.ts'

// A sign-in in which a program gives a code, and the user enters it on a page of its maker, in any browser: with Codex
// (adapters/codex-sign-in.ts) and with that of GitHub (github-sign-in.ts).
//
// Whoever has that code can sign this program in with an account of their own, which would then get all that the user
// writes. So it is only what the program of this one sign-in just said, it is in the memory of the engine until that
// program ends, and only an app of the user gets it.

/** Such a program asks its maker every few seconds whether the code was entered: who did it in its last moment is signed in too. */
const GRACE_MS = 20_000
/** How much of what the program says is looked at for the code. */
const SAID_KEPT = 16_000

/** A code and how many minutes it counts, or where the page leads that the program names instead of the known one. */
export type CodeFound = { code: string; minutes: number } | { elsewhere: string }

interface Reads {
  /** The program, as the user knows it. */
  name: string
  from: 'stdout' | 'stderr'
  /** The code in what it has said, once all of it is there. */
  find: (said: string) => CodeFound | null
  /** What the user can do when the page is not the known one: a sentence. */
  otherwise: string
  /** The code is there. */
  shown: () => void
}

/** The code of one run of such a program, and how long it counts. */
export class ShownCode implements LoginWay {
  code: string | null = null
  failure: Error | null = null
  /** By the clock, from before the program asked for the code, so that Vecdo never says that it counts longer than it does. */
  #until = Date.now()
  #clock: NodeJS.Timeout | undefined
  readonly #reads: Reads

  constructor(reads: Reads) {
    this.#reads = reads
  }

  begin(login: AgentProcess, { stop, wait }: { stop: () => void; wait: (ms?: number) => void }): void {
    const { name, from: where, find, otherwise, shown } = this.#reads
    let said = ''
    login.hear((text, from) => {
      if (from !== where || this.code || this.failure) return
      said = (said + text).slice(-SAID_KEPT)
      const found = find(said)
      if (!found) return
      if ('elsewhere' in found) {
        const why = `${name} gave a page for its code that Vecdo does not open: ${found.elsewhere}`
        this.failure = new RequestError('invalid', `${why}. ${otherwise}`)
        return stop()
      }
      const counts = found.minutes * 60_000
      this.code = found.code
      this.#until += counts
      wait(counts + 2 * GRACE_MS)
      // While the computer sleeps no timer goes on, nor that of the program: only the clock says that the code has run out.
      this.#clock = setInterval(() => this.left < -GRACE_MS && stop(), 1_000)
      shown()
    })
  }

  end(): void {
    clearInterval(this.#clock)
  }

  /** How long the code still counts. */
  get left(): number {
    return this.#until - Date.now()
  }

  hide(said: string): string {
    return this.code ? said.replaceAll(this.code, '…').replaceAll(this.code.replaceAll('-', ''), '…') : said
  }
}
