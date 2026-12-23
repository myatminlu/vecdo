import type { EngineClient } from '@vecdo/client'
import { RequestError, type VoiceHere, type VoiceKind } from '@vecdo/protocol'
import type { VoiceBridge } from '../../shared/voice.ts'
import type { Microphone, OpenMicrophone } from './microphone.ts'
import type { Trouble } from './plan.ts'

// One press of a button of the voice: the microphone opens, and what it hears goes to the engine, which alone talks to
// Google. What comes back is up to who opened it (control.ts, talk-control.ts).

/** What the microphone hears before the engine knows of it is sent then: at most this many pieces of 100 ms. */
const MOST_KEPT = 300

export interface SessionParts {
  kind: VoiceKind
  client: EngineClient
  bridge: VoiceBridge
  openMicrophone: OpenMicrophone
  /** Where the user is when the engine hears of it. */
  here: () => VoiceHere
  /** Until then the engine still writes down what was said before, so that it hears of this only after that. */
  after: Promise<void>
  /** The microphone is open. */
  opened: () => void
  /** It closed by itself, like when the headset was taken away. */
  gone: () => void
  /** How loud each piece of sound is, for the bars. */
  loud: (loud: number) => void
  /** It does not begin, and the engine says nothing of it. */
  failed: (trouble: Trouble) => void
}

export class Session {
  readonly id = crypto.randomUUID()
  readonly client: EngineClient
  readonly #parts: SessionParts
  readonly #ends = Promise.withResolvers<void>()
  #microphone: Microphone | null = null
  /** The sound that waits for the engine, `null` once that listens. */
  #waiting: string[] | null = []
  #muted = false
  /** The user has said all. */
  #silent = false
  #over = false

  constructor(parts: SessionParts) {
    this.client = parts.client
    this.#parts = parts
  }

  /** Nothing of it counts any more. */
  get over(): boolean {
    return this.#over
  }

  /** Comes once nothing of it counts any more. */
  get ended(): Promise<void> {
    return this.#ends.promise
  }

  /** Whether the microphone was open, so that the user may have said something. */
  get listened(): boolean {
    return this.#microphone !== null
  }

  async open(): Promise<void> {
    const { bridge } = this.#parts
    try {
      // Without a key nobody is asked for the microphone.
      const { hint } = await bridge.key()
      if (this.#over) return
      if (hint === null) return this.#fail('no key')
      const access = await bridge.microphone()
      if (this.#over) return
      if (access === 'denied') return this.#fail('microphone')
      // Both at once, so that the first word is heard: the sound waits here until the engine knows of it.
      await Promise.all([this.#listen(), this.#tell()])
    } catch (error) {
      this.#fail(troubleOf(error))
      this.#says('voice.stop')
    }
  }

  /** The microphone hears nothing until it is on again. It stays open, and the engine knows that nobody is heard. */
  mute(muted: boolean): void {
    this.#muted = muted
    this.#microphone?.mute(muted)
    if (!this.#waiting && !this.#over) this.#mutes()
  }

  /** The user has said all: the microphone closes, and what was said until now still counts. */
  done(): void {
    if (this.#over || this.#silent) return
    this.#microphone?.close()
    this.#silent = true
    if (!this.#waiting) this.#says('voice.done')
  }

  /** Throws away what was said. */
  stop(): void {
    this.end()
    this.#says('voice.stop')
  }

  /** The engine knows that it is over, or is gone itself. */
  end(): void {
    if (this.#over) return
    this.#over = true
    this.#microphone?.close()
    this.#ends.resolve()
  }

  async #listen(): Promise<void> {
    const microphone = await this.#parts.openMicrophone({
      heard: (data, loud) => this.#sound(data, loud),
      gone: () => !this.#over && this.#parts.gone(),
    })
    if (this.#over) return microphone.close()
    this.#microphone = microphone
    if (this.#muted) microphone.mute(true)
    this.#parts.opened()
  }

  async #tell(): Promise<void> {
    const { bridge, client, kind, here, after } = this.#parts
    const lent = await bridge.lendKey()
    if (lent !== 'lent') return this.#fail(lent === 'none' ? 'no key' : lent)
    await after
    if (this.#over) return
    await client.request('voice.start', { id: this.id, kind, here: here() })
    // Cancelled while it was asked.
    if (this.#over) return this.#says('voice.stop')
    if (this.#muted) this.#mutes()
    for (const data of this.#waiting ?? []) this.#send(data)
    this.#waiting = null
    if (this.#silent) this.#says('voice.done')
  }

  #sound(data: string, loud: number): void {
    if (this.#over) return
    this.#parts.loud(loud)
    if (!this.#waiting) this.#send(data)
    else if (this.#waiting.length < MOST_KEPT) this.#waiting.push(data)
  }

  #fail(trouble: Trouble): void {
    if (!this.#over) this.#parts.failed(trouble)
  }

  // What a lost connection makes of these comes with the end of the connection, or with what the engine says.

  #send(data: string): void {
    this.client.request('voice.sound', { id: this.id, data }).catch(() => {})
  }

  #mutes(): void {
    this.client.request('voice.mute', { id: this.id, muted: this.#muted }).catch(() => {})
  }

  #says(method: 'voice.done' | 'voice.stop'): void {
    this.client.request(method, { id: this.id }).catch(() => {})
  }
}

/** Why it did not begin, from what the browser or the engine threw. */
function troubleOf(error: unknown): Trouble {
  if (error instanceof RequestError && error.code === 'busy') return 'busy'
  if (!(error instanceof DOMException)) return 'engine'
  if (error.name === 'NotAllowedError') return 'microphone'
  return error.name === 'NotFoundError' ? 'missing' : 'stuck'
}
