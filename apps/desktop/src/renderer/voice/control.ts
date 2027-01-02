import type { EngineClient } from '@vecdo/client'
import type { VoiceEvent, VoiceHere } from '@vecdo/protocol'
import type { VoiceBridge } from '../../shared/voice.ts'
import { isInFront } from '../parts/pane.ts'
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
  /** The newest last. Only that one may still hear the user: the last words of those before it still come. */
  dictating: readonly Dictating[]
  /** What went wrong, beside the box that it is about. */
  problem: (Problem & { box: Box }) | null
}

const QUIET: VoiceState = { dictating: [], problem: null }

/** The microphone stays open this long after the user finished: people press the button with their last word. */
const LAST_MS = 250
/** The next thing waits this long at most for the last words of the one before, which then goes in as it was heard. */
const WAITS_MS = 4_000
/** Where the user is matters only for Talk. */
const NOWHERE: VoiceHere = { workspaceId: null, projectId: null, start: null }

interface Dictation extends Omit<Dictating, 'box'> {
  session: Session
  /** `null` once it is gone, or shows something else. */
  box: Box | null
  /** Takes the words: the box, or its draft once the box is gone. */
  put: (words: string) => void
  /** Words went in. */
  said: boolean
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
  /** As in the state, and those whose box is gone. */
  #dictations: Dictation[] = []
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
      const dictation = this.#dictations.find(({ session }) => session.id === id && session.client === client)
      if (dictation) this.#hears(dictation, event)
    })
    const lost = () => {
      const own = this.#dictations.filter(({ session }) => session.client === client)
      for (const dictation of own) this.#fail(dictation, 'engine')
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
      if (this.#state.problem?.box === box) this.#changed(null)
      for (const dictation of this.#dictations.filter((one) => one.box === box)) {
        if (!box.keep) {
          this.#cancel(dictation)
          continue
        }
        dictation.put = box.keep
        dictation.box = null
        this.#changed()
        this.#finish(dictation)
      }
    }
  }

  /** Whether the user speaks now, into this box. Not once they finished: the next press begins the next thing. */
  #speaks(box?: Box): boolean {
    const newest = this.#newest(box)
    return newest !== undefined && newest.phase !== 'finishing'
  }

  /** What was dictated last, into this box. */
  #newest(box?: Box): Dictation | undefined {
    return this.#dictations.findLast((one) => !box || one.box === box)
  }

  /** The button of a box: begins to write down what the user says, or finishes. */
  toggle(box: Box): void {
    if (this.#speaks(box)) this.finish(box)
    else this.dictate(box)
  }

  /**
   * The keys of the app: into the box that has the cursor, else into the one that came to the screen last, of two chats
   * there into that of the one in front.
   */
  toggleHere(): void {
    if (this.#speaks()) {
      this.finish()
      return
    }
    const seen = this.#boxes.filter((one) => onScreen(one) && isInFront(one.element()))
    const box = seen.find((one) => one.element()?.contains(document.activeElement)) ?? seen.at(-1)
    if (box) this.dictate(box)
  }

  dictate(box: Box): void {
    const client = this.#client
    if (!client) return
    const after = this.#leave()
    this.talk.end()
    box.focus()
    const { bridge, openMicrophone } = this.#parts
    const session: Session = new Session({
      ...{ kind: 'dictate', client, bridge, openMicrophone, after, here: () => NOWHERE, loud: this.#loud },
      opened: () => {
        dictation.phase = 'listening'
        dictation.since = Date.now()
        this.#changed()
      },
      gone: () => this.#finish(dictation),
      failed: (trouble) => this.#fail(dictation, trouble),
    })
    const dictation: Dictation = {
      ...{ session, box, put: (words) => box.put(words), phase: 'opening', heard: '', since: null, said: false },
    }
    this.#dictations = [...this.#dictations, dictation]
    this.#changed(null)
    void session.open()
  }

  /** The user has said all, into this box. The words come a moment later. */
  finish(box?: Box): void {
    const dictation = this.#newest(box)
    if (dictation) this.#finish(dictation)
  }

  /**
   * The user wants to keep what is written in this part of the screen while they still speak into it. Then this only
   * finishes, as Send does: they see the words before they keep them.
   */
  finishIn(part: HTMLElement | null): boolean {
    const inside = this.#dictations.filter(({ box }) => part?.contains(box?.element() ?? null))
    for (const dictation of inside) this.#finish(dictation)
    return inside.length > 0
  }

  /** The user went away from the computer: the microphone closes. What they said until then still counts. */
  away(): void {
    this.finish()
    this.talk.end()
  }

  /** Looks again what is on the screen, like after a panel went over the chat: nobody speaks to a box they do not see. */
  look(): void {
    this.talk.look()
    for (const dictation of this.#dictations) if (dictation.box && !onScreen(dictation.box)) this.#finish(dictation)
  }

  /** The window ends now, so that nothing comes any more: what was heard goes in, where the next window finds it. */
  close(): void {
    for (const dictation of this.#dictations) {
      if (dictation.box?.keep) dictation.put = dictation.box.keep
      this.#put(dictation, dictation.heard)
      this.#cancel(dictation)
    }
    this.talk.end()
  }

  /** Throws away what was said last, into this box. */
  cancel(box?: Box): void {
    const dictation = this.#newest(box)
    if (dictation) this.#cancel(dictation)
  }

  /** Puts away what went wrong. */
  dismiss(): void {
    this.#changed(null)
  }

  #hears(dictation: Dictation, event: VoiceEvent): void {
    if (dictation.session.over) return
    if (event.kind === 'hearing') {
      dictation.heard = event.text
      this.#changed()
    } else if (event.kind === 'words') this.#put(dictation, event.text)
    else if (event.kind === 'ended') {
      const { why } = event
      // Ended without its last words, like when the user turned it off or took the key away: only Cancel throws them away.
      this.#put(dictation, dictation.heard)
      if (why === 'done') this.#end(dictation, dictation.said ? null : 'nothing')
      else this.#end(dictation, why === 'cancelled' ? null : why)
    }
  }

  /** `lastMs`: so long the microphone still hears. */
  #finish(dictation: Dictation, lastMs = LAST_MS): void {
    const { session } = dictation
    if (dictation.phase === 'finishing' || session.over) return
    // Before the microphone was open nothing was said.
    if (!session.listened) {
      this.#cancel(dictation)
      return
    }
    dictation.phase = 'finishing'
    this.#changed()
    setTimeout(() => session.done(), lastMs)
  }

  #cancel(dictation: Dictation): void {
    this.#end(dictation, null)
    dictation.session.stop()
  }

  /** Something here went wrong, so that the engine says nothing of it: what was heard until now is what there is. */
  #fail(dictation: Dictation, trouble: Trouble): void {
    if (dictation.session.over) return
    this.#put(dictation, dictation.heard)
    this.#end(dictation, trouble)
  }

  /** Another thing is said now, and the last words of this still go where they belong. Comes once they are there. */
  async #leave(): Promise<void> {
    for (const dictation of this.#dictations) this.#finish(dictation, 0)
    if (this.#dictations.length === 0) return
    const ended = Promise.all(this.#dictations.map(({ session }) => session.ended))
    await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, WAITS_MS))])
  }

  #put(dictation: Dictation, words: string): void {
    dictation.heard = ''
    if (words.trim() === '') return
    dictation.said = true
    dictation.put(words.trim())
  }

  #end(dictation: Dictation, trouble: Trouble | null): void {
    const { session, box, said } = dictation
    if (session.over) return
    session.end()
    // The user already says the next thing: what went wrong with it, they see there.
    const newer = this.#newest() !== dictation
    this.#dictations = this.#dictations.filter((one) => one !== dictation)
    if (newer) this.#changed()
    else this.#changed(box && trouble ? { box, ...problemOf(trouble, said) } : null)
  }

  readonly #loud = (loud: number): void => {
    for (const listener of this.#levels) listener(loud)
  }

  /** Tells what is dictated now. `problem`: what went wrong from now on, else as it was. */
  #changed(problem = this.#state.problem): void {
    const dictating = this.#dictations.flatMap(({ box, phase, heard, since }) =>
      box ? [{ box, phase, heard, since }] : [],
    )
    this.#state = { dictating, problem }
    for (const listener of [...this.#listeners]) listener()
  }
}
