import type { EngineClient } from '@vecdo/client'
import { RequestError, type VoiceEvent, type VoiceHere, type VoiceKind } from '@vecdo/protocol'
import type { VoiceBridge } from '../../shared/voice.ts'
import type { Microphone, OpenMicrophone } from './microphone.ts'
import { type Problem, problemOf, type Trouble } from './plan.ts'

// The microphone in the window: one at a time, from the press of a button until the user finishes. The app has the key
// and the engine talks to Google; here the sound comes in, and the words go where the user began to speak, also when
// they went to another chat meanwhile. Nothing that was heard is lost because of a mistake or a lost connection.

/** A box of words that the user can dictate into. */
export interface Box {
  /** Puts words in where the cursor is. */
  put(words: string): void
  /** Takes the words once the box shows something else, like another chat. `null`: they go with the box. */
  keep: ((words: string) => void) | null
  /** Puts the cursor into it, unless it is there. */
  focus(): void
  element(): HTMLElement | null
}

export interface Dictating {
  box: Box
  phase: 'opening' | 'listening' | 'finishing'
  /** What was heard so far. It still changes. */
  heard: string
  /** When the microphone opened. */
  since: number | null
}

export interface VoiceState {
  dictating: Dictating | null
  /** What went wrong, beside the box that it is about. */
  problem: (Problem & { box: Box }) | null
}

const QUIET: VoiceState = { dictating: null, problem: null }

/** The microphone stays open this long after the user finished: people press the button with their last word. */
const LAST_MS = 250
/** What the microphone hears before the engine knows of it is sent then: at most this many pieces of 100 ms. */
const MOST_KEPT = 300
/** Where the user is matters only for Talk. */
const NOWHERE: VoiceHere = { workspaceId: null, projectId: null, start: null }

interface Session {
  id: string
  kind: VoiceKind
  client: EngineClient
  microphone: Microphone | null
  /** The sound that waits for the engine, `null` once that listens. */
  waiting: string[] | null
  /** The user finished, and after that the microphone closed too. */
  finished: boolean
  silent: boolean
  /** Takes the words: the box, or its draft once the box is gone. */
  put: (words: string) => void
  /** What was heard and did not go in yet. */
  heard: string
  /** Words went in. */
  said: boolean
  over: boolean
}

export class VoiceControl {
  readonly #bridge: VoiceBridge
  readonly #openMicrophone: OpenMicrophone
  #client: EngineClient | null = null
  #state: VoiceState = QUIET
  #session: Session | null = null
  readonly #boxes: Box[] = []
  readonly #listeners = new Set<() => void>()
  readonly #levels = new Set<(loud: number) => void>()

  constructor(bridge: VoiceBridge, open: OpenMicrophone) {
    this.#bridge = bridge
    this.#openMicrophone = open
  }

  /** Works with this engine until it is another one, like after a lost connection. Gives what ends that. */
  use(client: EngineClient): () => void {
    this.#client = client
    const stop = client.onVoice(({ id, event }) => {
      const session = this.#session
      if (session?.id === id && session.client === client) this.#hears(session, event)
    })
    const lost = () => {
      if (this.#session?.client === client) this.#fail(this.#session, 'engine')
    }
    void client.closed.then(lost)
    return () => {
      stop()
      lost()
      if (this.#client === client) this.#client = null
    }
  }

  // For `useSyncExternalStore`.
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }
  readonly state = (): VoiceState => this.#state

  /** Calls `listener` with how loud each piece of sound is, for the bars, which move without React. */
  onLevel(listener: (loud: number) => void): () => void {
    this.#levels.add(listener)
    return () => {
      this.#levels.delete(listener)
    }
  }

  /** A box is on the screen. Gives what says that it is gone, or shows something else: what was said still arrives. */
  enter(box: Box): () => void {
    this.#boxes.push(box)
    return () => {
      const at = this.#boxes.indexOf(box)
      if (at !== -1) this.#boxes.splice(at, 1)
      if (this.#state.problem?.box === box) this.#set({ problem: null })
      const session = this.#session
      if (!session || this.#state.dictating?.box !== box) return
      if (!box.keep) return this.cancel()
      session.put = box.keep
      this.#set({ dictating: null })
      this.#finish(session)
    }
  }

  /** The button of a box: begins to write down what the user says, or finishes. */
  toggle(box: Box): void {
    if (this.#state.dictating?.box === box) this.finish()
    else this.dictate(box)
  }

  /** The keys of the app: into the box that has the cursor, else into the one that came to the screen last. */
  toggleHere(): void {
    const { dictating } = this.#state
    if (dictating) {
      this.finish()
      return
    }
    const seen = this.#boxes.filter((box) => box.element()?.checkVisibility?.({ visibilityProperty: true }) !== false)
    const box = seen.find((one) => one.element()?.contains(document.activeElement)) ?? seen.at(-1)
    if (box) this.dictate(box)
  }

  dictate(box: Box): void {
    if (!this.#client) return
    this.#leave()
    box.focus()
    const session: Session = {
      ...{ id: crypto.randomUUID(), kind: 'dictate', client: this.#client, microphone: null, waiting: [] },
      ...{ finished: false, silent: false, put: (words) => box.put(words), heard: '', said: false, over: false },
    }
    this.#session = session
    this.#set({ dictating: { box, phase: 'opening', heard: '', since: null }, problem: null })
    void this.#open(session)
  }

  /** The user has said all. The words come a moment later. */
  finish(): void {
    if (this.#session) this.#finish(this.#session)
  }

  /** Throws away what was said. */
  cancel(): void {
    const session = this.#session
    if (!session) return
    this.#end(session, null)
    this.#stop(session)
  }

  /** Puts away what went wrong. */
  dismiss(): void {
    this.#set({ problem: null })
  }

  async #open(session: Session): Promise<void> {
    try {
      // Without a key nobody is asked for the microphone.
      const { hint } = await this.#bridge.key()
      if (session.over) return
      if (hint === null) return this.#fail(session, 'no key')
      const access = await this.#bridge.microphone()
      if (session.over) return
      if (access === 'denied') return this.#fail(session, 'microphone')
      // Both at once, so that the first word is heard: the sound waits here until the engine knows of it.
      await Promise.all([this.#listen(session), this.#tell(session)])
    } catch (error) {
      this.#fail(session, troubleOf(error))
      this.#stop(session)
    }
  }

  async #listen(session: Session): Promise<void> {
    const microphone = await this.#openMicrophone({
      heard: (data, loud) => this.#sound(session, data, loud),
      gone: () => this.#finish(session),
    })
    if (session.over) return microphone.close()
    session.microphone = microphone
    this.#dictating({ phase: 'listening', since: Date.now() })
  }

  async #tell(session: Session): Promise<void> {
    const { id, kind, client } = session
    const lent = await this.#bridge.lendKey()
    if (lent !== 'lent') return this.#fail(session, lent === 'none' ? 'no key' : lent)
    if (session.over) return
    await client.request('voice.start', { id, kind, here: NOWHERE })
    // Cancelled while it was asked.
    if (session.over) return this.#stop(session)
    for (const data of session.waiting ?? []) this.#send(session, data)
    session.waiting = null
    if (session.silent) this.#done(session)
  }

  #sound(session: Session, data: string, loud: number): void {
    if (session.over) return
    for (const listener of this.#levels) listener(loud)
    if (!session.waiting) this.#send(session, data)
    else if (session.waiting.length < MOST_KEPT) session.waiting.push(data)
  }

  #hears(session: Session, event: VoiceEvent): void {
    if (session.over) return
    if (event.kind === 'hearing') {
      session.heard = event.text
      this.#dictating({ heard: event.text })
    } else if (event.kind === 'words') this.#put(session, event.text)
    else if (event.kind === 'ended') {
      const { why } = event
      if (why === 'done') this.#end(session, session.said ? null : 'nothing')
      else this.#end(session, why === 'cancelled' ? null : why)
    }
  }

  #finish(session: Session): void {
    if (session.finished || session.over) return
    // Before the microphone was open nothing was said.
    if (!session.microphone) {
      this.cancel()
      return
    }
    session.finished = true
    this.#dictating({ phase: 'finishing' })
    setTimeout(() => {
      if (session.over) return
      session.microphone?.close()
      session.silent = true
      if (!session.waiting) this.#done(session)
    }, LAST_MS)
  }

  /** Something here went wrong, so that the engine says nothing of it: what was heard until now is what there is. */
  #fail(session: Session, trouble: Trouble): void {
    if (session.over) return
    this.#put(session, session.heard)
    this.#end(session, trouble)
  }

  /** Another thing is said now. What was heard until then goes in as it is. */
  #leave(): void {
    const session = this.#session
    if (!session) return
    this.#put(session, session.heard)
    this.cancel()
  }

  #put(session: Session, words: string): void {
    session.heard = ''
    if (words.trim() === '') return
    session.said = true
    session.put(words.trim())
  }

  #end(session: Session, trouble: Trouble | null): void {
    if (session.over) return
    session.over = true
    session.microphone?.close()
    if (this.#session !== session) return
    this.#session = null
    const box = this.#state.dictating?.box
    this.#set({ dictating: null, problem: box && trouble ? { box, ...problemOf(trouble, session.said) } : null })
  }

  #dictating(changes: Partial<Dictating>): void {
    const { dictating } = this.#state
    if (dictating) this.#set({ dictating: { ...dictating, ...changes } })
  }

  #set(changes: Partial<VoiceState>): void {
    this.#state = { ...this.#state, ...changes }
    for (const listener of [...this.#listeners]) listener()
  }

  // What a lost connection makes of these comes with the end of the connection, or with what the engine says.

  #send({ client, id }: Session, data: string): void {
    client.request('voice.sound', { id, data }).catch(() => {})
  }

  #done({ client, id }: Session): void {
    client.request('voice.done', { id }).catch(() => {})
  }

  #stop({ client, id }: Session): void {
    client.request('voice.stop', { id }).catch(() => {})
  }
}

/** Why it did not begin, from what the browser or the engine threw. */
function troubleOf(error: unknown): Trouble {
  if (error instanceof RequestError && error.code === 'busy') return 'busy'
  if (!(error instanceof DOMException)) return 'engine'
  if (error.name === 'NotAllowedError') return 'microphone'
  return error.name === 'NotFoundError' ? 'missing' : 'stuck'
}
