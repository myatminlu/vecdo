import type { EngineClient } from '@vecdo/client'
import type { VoiceEvent, VoiceHere } from '@vecdo/protocol'
import type { VoiceBridge } from '../../shared/voice.ts'
import type { OpenMicrophone } from './microphone.ts'
import { type Problem, problemOf, type Trouble } from './plan.ts'
import type { OpenPlayer } from './player.ts'
import { onScreen } from './seen.ts'
import { Session } from './session.ts'
import { TalkControl } from './talk-control.ts'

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
/** Where the user is matters only for Talk. */
const NOWHERE: VoiceHere = { workspaceId: null, projectId: null, start: null }

interface Dictation {
  session: Session
  /** Takes the words: the box, or its draft once the box is gone. */
  put: (words: string) => void
  /** What was heard and did not go in yet. */
  heard: string
  /** Words went in. */
  said: boolean
  /** The user finished. The microphone closes a moment later. */
  finished: boolean
}

/** What the voice of a window works with. Tests make them up. */
export interface VoiceParts {
  bridge: VoiceBridge
  openMicrophone: OpenMicrophone
  openPlayer: OpenPlayer
  /** Puts a task on the screen, as Talk was asked to. */
  openTask: (workspaceId: string) => void
}

export class VoiceControl {
  /** The conversation about the tasks, which has the microphone when nobody dictates. */
  readonly talk: TalkControl
  readonly #parts: VoiceParts
  #client: EngineClient | null = null
  #state: VoiceState = QUIET
  #dictation: Dictation | null = null
  readonly #boxes: Box[] = []
  readonly #listeners = new Set<() => void>()
  readonly #levels = new Set<(loud: number) => void>()

  constructor(parts: VoiceParts) {
    this.#parts = parts
    this.talk = new TalkControl({ ...parts, loud: this.#loud, before: () => this.#leave() })
  }

  /** Works with this engine until it is another one, like after a lost connection. Gives what ends that. */
  use(client: EngineClient): () => void {
    this.#client = client
    const stopTalk = this.talk.use(client)
    const stop = client.onVoice(({ id, event }) => {
      const dictation = this.#dictation
      if (dictation?.session.id === id && dictation.session.client === client) this.#hears(dictation, event)
    })
    const lost = () => {
      if (this.#dictation?.session.client === client) this.#fail(this.#dictation, 'engine')
    }
    void client.closed.then(lost)
    return () => {
      stopTalk()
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
      const dictation = this.#dictation
      if (!dictation || this.#state.dictating?.box !== box) return
      if (!box.keep) return this.cancel()
      dictation.put = box.keep
      this.#set({ dictating: null })
      this.#finish(dictation)
    }
  }

  /** Whether the user speaks into this box now. Not once they finished: the next press begins the next thing. */
  #speaks(box?: Box): boolean {
    const { dictating } = this.#state
    return dictating !== null && dictating.phase !== 'finishing' && (!box || dictating.box === box)
  }

  /** The button of a box: begins to write down what the user says, or finishes. */
  toggle(box: Box): void {
    if (this.#speaks(box)) this.finish()
    else this.dictate(box)
  }

  /** The keys of the app: into the box that has the cursor, else into the one that came to the screen last. */
  toggleHere(): void {
    if (this.#speaks()) {
      this.finish()
      return
    }
    const seen = this.#boxes.filter(onScreen)
    const box = seen.find((one) => one.element()?.contains(document.activeElement)) ?? seen.at(-1)
    if (box) this.dictate(box)
  }

  dictate(box: Box): void {
    const client = this.#client
    if (!client) return
    this.#leave()
    this.talk.end()
    box.focus()
    const { bridge, openMicrophone } = this.#parts
    const session: Session = new Session({
      ...{ kind: 'dictate', client, bridge, openMicrophone, here: () => NOWHERE, loud: this.#loud },
      opened: () => this.#dictating({ phase: 'listening', since: Date.now() }),
      gone: () => this.#finish(dictation),
      failed: (trouble) => this.#fail(dictation, trouble),
    })
    const dictation: Dictation = {
      ...{ session, put: (words) => box.put(words), heard: '', said: false, finished: false },
    }
    this.#dictation = dictation
    this.#set({ dictating: { box, phase: 'opening', heard: '', since: null }, problem: null })
    void session.open()
  }

  /** The user has said all. The words come a moment later. */
  finish(): void {
    if (this.#dictation) this.#finish(this.#dictation)
  }

  /**
   * The user wants to keep what is written in this part of the screen while they still speak into it. Then this only
   * finishes, as Send does: they see the words before they keep them.
   */
  finishIn(part: HTMLElement | null): boolean {
    const element = this.#state.dictating?.box.element()
    if (!element || !part?.contains(element)) return false
    this.finish()
    return true
  }

  /** The user went away from the computer: the microphone closes. What they said until then still counts. */
  away(): void {
    this.finish()
    this.talk.end()
  }

  /** Looks again what is on the screen, like after a panel went over the chat: nobody speaks to a box they do not see. */
  look(): void {
    this.talk.look()
    const { dictating } = this.#state
    if (dictating && !onScreen(dictating.box)) this.finish()
  }

  /** The window ends now, so that nothing comes any more: what was heard goes in, where the next window finds it. */
  close(): void {
    const { dictating } = this.#state
    if (this.#dictation && dictating?.box.keep) this.#dictation.put = dictating.box.keep
    this.#leave()
    this.talk.end()
  }

  /** Throws away what was said. */
  cancel(): void {
    const dictation = this.#dictation
    if (!dictation) return
    this.#end(dictation, null)
    dictation.session.stop()
  }

  /** Puts away what went wrong. */
  dismiss(): void {
    this.#set({ problem: null })
  }

  #hears(dictation: Dictation, event: VoiceEvent): void {
    if (dictation.session.over) return
    if (event.kind === 'hearing') {
      dictation.heard = event.text
      this.#dictating({ heard: event.text })
    } else if (event.kind === 'words') this.#put(dictation, event.text)
    else if (event.kind === 'ended') {
      const { why } = event
      // Ended without its last words, like when the user turned it off or took the key away: only Cancel throws them away.
      this.#put(dictation, dictation.heard)
      if (why === 'done') this.#end(dictation, dictation.said ? null : 'nothing')
      else this.#end(dictation, why === 'cancelled' ? null : why)
    }
  }

  #finish(dictation: Dictation): void {
    const { session } = dictation
    if (dictation.finished || session.over) return
    // Before the microphone was open nothing was said.
    if (!session.listened) {
      this.cancel()
      return
    }
    dictation.finished = true
    this.#dictating({ phase: 'finishing' })
    setTimeout(() => session.done(), LAST_MS)
  }

  /** Something here went wrong, so that the engine says nothing of it: what was heard until now is what there is. */
  #fail(dictation: Dictation, trouble: Trouble): void {
    if (dictation.session.over) return
    this.#put(dictation, dictation.heard)
    this.#end(dictation, trouble)
  }

  /** Another thing is said now. What was heard until then goes in as it is. */
  #leave(): void {
    const dictation = this.#dictation
    if (!dictation) return
    this.#put(dictation, dictation.heard)
    this.cancel()
  }

  #put(dictation: Dictation, words: string): void {
    dictation.heard = ''
    if (words.trim() === '') return
    dictation.said = true
    dictation.put(words.trim())
  }

  #end(dictation: Dictation, trouble: Trouble | null): void {
    if (dictation.session.over) return
    dictation.session.end()
    if (this.#dictation !== dictation) return
    this.#dictation = null
    const box = this.#state.dictating?.box
    this.#set({ dictating: null, problem: box && trouble ? { box, ...problemOf(trouble, dictation.said) } : null })
  }

  #dictating(changes: Partial<Dictating>): void {
    const { dictating } = this.#state
    if (dictating) this.#set({ dictating: { ...dictating, ...changes } })
  }

  readonly #loud = (loud: number): void => {
    for (const listener of this.#levels) listener(loud)
  }

  #set(changes: Partial<VoiceState>): void {
    this.#state = { ...this.#state, ...changes }
    for (const listener of [...this.#listeners]) listener()
  }
}
