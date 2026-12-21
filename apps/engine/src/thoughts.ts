import { withoutSecrets } from './masking.ts'

/** The longest thought that is kept. A summary is a few sentences. */
const LONGEST = 4_000

/**
 * Gathers what an agent thinks, which comes in pieces of a few words, and gives it on a paragraph at a time: so a secret
 * is hidden as a whole, also one that came in two pieces, and a chat keeps one event for a thought instead of hundreds.
 */
export class Thoughts {
  readonly #say: (text: string) => void
  readonly #hide: (text: string) => string
  #text = ''

  /** `hide`: hides what the task keeps as secrets under its name, before anything else that looks like one. */
  constructor(say: (text: string) => void, hide: (text: string) => string = (text) => text) {
    this.#say = say
    this.#hide = hide
  }

  add(piece: string): void {
    this.#text += piece
    const end = this.#text.lastIndexOf('\n\n')
    if (end === -1 && this.#text.length < LONGEST) return
    // One that goes on and on is cut between two words, so that a secret stays whole there too.
    const between = this.#text.search(/\s\S*$/)
    const done = end !== -1 ? end : between > 0 ? between : this.#text.length
    const whole = this.#text.slice(0, done)
    this.#text = this.#text.slice(done).trimStart()
    this.#give(whole)
  }

  /** What is left of it, when the agent does something else or ends. */
  end(): void {
    const rest = this.#text
    this.#text = ''
    this.#give(rest)
  }

  #give(text: string): void {
    const said = withoutSecrets(this.#hide(text)).trim().slice(0, LONGEST)
    if (said) this.#say(said)
  }
}
