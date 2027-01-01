import { PHONE_LETTERS, PHONE_QUIET_MS } from '@vecdo/protocol'
import { PhoneClient, PhoneError, type PhoneHeard, type PhoneSigner } from './phone.ts'
import { EMPTY_SCREEN, nextScreen, type PhoneScreen } from './phone-screen.ts'

// The line of a phone to the computer, which it calls again and again as long as the user looks: networks of phones come
// and go. What the user wrote is not lost with the line and never sent twice; but it is not sent by itself either when
// the line comes back only long after, because what was meant for then may be wrong by now.

export type PhoneState =
  /** It looks for the computer, for the first time or again. */
  | 'calling'
  | 'open'
  /** The computer does not know this phone, or not any more: it keeps nothing, and the user adds it again there. */
  | 'unknown'
  /** The phone and the computer are of versions that do not understand each other. */
  | 'outdated'

/** What the user wrote and the computer has not confirmed yet. */
export interface PhoneDraft {
  id: string
  text: string
  at: number
  /** Why it is not sent, for the user, who sends it again or takes it back. `null`: it goes by itself. */
  problem: string | null
}

export interface PhoneNow {
  state: PhoneState
  /** Why it is not open, for the user. */
  problem: string | null
  /** Since when nothing is heard of the computer: the screen is from then. `null` while the line is open. */
  lostAt: number | null
  /** How the user called this phone on the computer. */
  name: string
  screen: PhoneScreen
  outbox: PhoneDraft[]
}

export interface PhoneWaits {
  /** How long nothing may be heard while an answer is awaited. */
  answerMs: number
  /** How often it asks whether the line lives while nothing else is said. */
  pingMs: number
  /** How long until it calls again, after so many calls in a row that failed. */
  againMs: (failed: number) => number
  /** How long what the user wrote waits for a line before they are asked. */
  lateMs: number
  /** How long a press of the stop button waits for a line. */
  stopMs: number
}
const WAITS: PhoneWaits = {
  answerMs: 10_000,
  pingMs: Math.floor(PHONE_QUIET_MS / 4),
  againMs: (failed) => Math.min(500 * 2 ** failed, 30_000),
  lateMs: 2 * 60_000,
  stopMs: 15_000,
}

const LATE = 'This was not sent, because your computer could not be reached for a while.'
/** A press of the stop button that no line took, and one after which nothing was heard. */
const UNSENT = 'Your computer cannot be reached, so Vecdo Bot was not stopped.'
const UNSURE = 'Your computer did not answer, so nobody knows whether Vecdo Bot stopped.'

export class PhoneLink {
  readonly #url: () => string | Promise<string>
  readonly #signer: PhoneSigner
  readonly #waits: PhoneWaits
  readonly #listeners = new Set<() => void>()
  #now: PhoneNow = {
    ...{ state: 'calling', problem: null, lostAt: null, name: '' },
    ...{ screen: EMPTY_SCREEN, outbox: [] },
  }
  #line: PhoneClient | null = null
  /** The line has told all that was there already, so what was sent on another line is on the screen by now. */
  #caughtUp = false
  #calling = false
  #sending = false
  #failed = 0
  #timer: ReturnType<typeof setTimeout> | undefined
  #pings: ReturnType<typeof setInterval> | undefined
  #ended = false

  /** `url`: asked for every call, because the address of a computer changes. */
  constructor({
    url,
    signer,
    waits = {},
  }: {
    url: () => string | Promise<string>
    signer: PhoneSigner
    waits?: Partial<PhoneWaits>
  }) {
    this.#url = url
    this.#signer = signer
    this.#waits = { ...WAITS, ...waits }
    void this.#call()
  }

  /** How it is now. A new object whenever something changed. */
  get now(): PhoneNow {
    return this.#now
  }

  /** Calls `listener` whenever `now` changed. Gives what stops listening. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Writes to Vecdo Bot, now or as soon as there is a line. */
  say(text: string): void {
    const words = text.trim()
    if (!words || this.#ended) return
    const problem = words.length > PHONE_LETTERS ? 'This is too long to send from a phone.' : null
    this.#change({ outbox: [...this.#now.outbox, { id: crypto.randomUUID(), text: words, at: Date.now(), problem }] })
    void this.#send()
  }

  /** The user sends what was not sent once more. It keeps its id, so that it is never written twice. */
  again(id: string): void {
    this.#draft(id, { at: Date.now(), problem: null })
    void this.#send()
  }

  /** The user takes back what was not sent. */
  drop(id: string): void {
    this.#change({ outbox: this.#now.outbox.filter((draft) => draft.id !== id) })
  }

  /**
   * Stops Vecdo Bot and all that it started. Resolves when the computer has done it, and fails when it did not say so in
   * time. It is not kept for later: a stop that comes long after may stop what the user wants by then.
   */
  async stop(): Promise<void> {
    const press = { id: crypto.randomUUID() }
    const until = Date.now() + this.#waits.stopMs
    let sent = false
    for (;;) {
      const line = this.#line
      try {
        if (line) {
          sent = true
          await line.request('phone.stop', press)
          return
        }
      } catch (error) {
        // The computer said no. After a lost line the same press goes again, which stops nothing twice.
        if (error instanceof PhoneError) throw error
      }
      if (this.#ended || Date.now() >= until) throw new Error(sent ? UNSURE : UNSENT)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  /** The user looks at the chat, so all of it is read. */
  read(): void {
    const { bot, seq } = this.#now.screen
    if (bot && bot.readSeq < seq) this.#line?.request('phone.read', { seq }).catch(() => {})
  }

  /** The user looks at the phone again, or it has a network again: whether the line lives is asked now. */
  wake(): void {
    if (this.#ended) return
    if (this.#line) this.#line.request('phone.ping', {}).catch(() => {})
    else {
      this.#failed = 0
      void this.#call()
    }
  }

  close(): void {
    this.#ended = true
    clearTimeout(this.#timer)
    clearInterval(this.#pings)
    this.#line?.close()
    this.#listeners.clear()
  }

  #change(changes: Partial<PhoneNow>): void {
    this.#now = { ...this.#now, ...changes }
    for (const listener of this.#listeners) listener()
  }

  #draft(id: string, changes: Partial<PhoneDraft>): void {
    const outbox = this.#now.outbox.map((draft) => (draft.id === id ? { ...draft, ...changes } : draft))
    this.#change({ outbox })
  }

  async #call(): Promise<void> {
    if (this.#calling || this.#line || this.#ended) return
    this.#calling = true
    clearTimeout(this.#timer)
    // One that the user tries again after the computer did not know it says so while it tries.
    if (this.#now.state !== 'calling') this.#change({ state: 'calling', problem: null })
    let line: PhoneClient
    try {
      line = await PhoneClient.connect({
        ...{ url: await this.#url(), signer: this.#signer, answerMs: this.#waits.answerMs },
        heard: (message) => this.#heard(message),
      })
    } catch (error) {
      this.#calling = false
      this.#refused(error)
      return
    }
    this.#calling = false
    if (this.#ended) return line.close()
    this.#line = line
    this.#caughtUp = false
    void line.closed.then(() => this.#lost(line))
    this.#pings = setInterval(() => line.request('phone.ping', {}).catch(() => {}), this.#waits.pingMs)
    this.#change({ state: 'open', problem: null, lostAt: null, name: line.name })
    const { chatId, seq } = this.#now.screen
    try {
      await line.request('phone.watch', { chatId, afterSeq: seq })
    } catch {
      // A line that cannot tell what there is serves nobody. The next call tries again.
      line.close()
      return
    }
    // Only a line that came so far was good, so that one that breaks each time is not called again at once for ever.
    this.#failed = 0
    this.#caughtUp = true
    void this.#send()
  }

  #heard(message: PhoneHeard): void {
    if (this.#ended) return
    if (message.type === 'removed') {
      this.#forget('Your computer does not know this phone any more.')
      // At once, however long the network takes to end it: while there is a line, a try of the user calls nobody.
      this.#line?.close()
      return
    }
    const screen = nextScreen(this.#now.screen, message)
    if (screen === this.#now.screen) return
    const said = message.type === 'event' && message.event.event.type === 'said' ? message.event.event.id : null
    // It stands in the chat now, whether or not the answer to it came.
    this.#change({ screen, outbox: said ? this.#now.outbox.filter(({ id }) => id !== said) : this.#now.outbox })
  }

  /** Nothing of the computer stays on a phone that it does not know. What the user wrote themselves does. */
  #forget(problem: string): void {
    this.#change({ state: 'unknown', problem, lostAt: null, screen: EMPTY_SCREEN })
  }

  #refused(error: unknown): void {
    if (this.#ended) return
    const code = error instanceof PhoneError ? error.code : null
    const words = error instanceof Error ? error.message : String(error)
    if (code === 'unauthorized') this.#forget(words)
    else if (code === 'protocol_mismatch') this.#change({ state: 'outdated', problem: words })
    else this.#later()
  }

  #lost(line: PhoneClient): void {
    if (this.#line !== line) return
    this.#line = null
    this.#caughtUp = false
    clearInterval(this.#pings)
    if (!this.#ended && this.#now.state !== 'unknown') this.#later()
  }

  /** Calls again after a while, which is longer each time. */
  #later(): void {
    this.#change({ state: 'calling', lostAt: this.#now.lostAt ?? Date.now() })
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => void this.#call(), this.#waits.againMs(this.#failed++))
  }

  /** Sends what the user wrote, one after the other, as they wrote it. */
  async #send(): Promise<void> {
    if (this.#sending) return
    this.#sending = true
    try {
      for (;;) {
        const line = this.#line
        const draft = this.#now.outbox.find(({ problem }) => problem === null)
        if (!line || !this.#caughtUp || !draft) return
        if (Date.now() - draft.at > this.#waits.lateMs) {
          this.#draft(draft.id, { problem: LATE })
          continue
        }
        try {
          await line.request('phone.say', { id: draft.id, text: draft.text })
          this.drop(draft.id)
        } catch (error) {
          // The line is gone, and the next one sends it with the same id. Or the computer said why not.
          if (!(error instanceof PhoneError)) return
          this.#draft(draft.id, { problem: error.message })
        }
      }
    } finally {
      this.#sending = false
    }
  }
}
