import type { EngineClient } from '@vecdo/client'
import type { Params, VoiceAction, VoiceEvent, VoiceHere } from '@vecdo/protocol'
import type { VoiceBridge } from '../../shared/voice.ts'
import { isInFront } from '../parts/pane.ts'
import type { OpenMicrophone } from './microphone.ts'
import { type Problem, type Trouble, talkProblemOf } from './plan.ts'
import type { OpenPlayer, Player } from './player.ts'
import { ignorePresses } from './presses.ts'
import { onScreen } from './seen.ts'
import { Session } from './session.ts'

// Talk in the window: the microphone, the voice that answers, and what it wants to do, which the user sees first. What is
// done, and when, is up to the engine alone (voice-talk.ts there). It hears from here when the words are in front of
// the user, and what they click.

/** A message box above which Talk can show. */
export interface Place {
  element(): HTMLElement | null
}

/** What somebody said. The same `n` again has more of the same words. */
export interface Line {
  n: number
  who: 'user' | 'voice'
  text: string
}

/** What Talk wants to do, does, or did. */
export interface Act {
  action: VoiceAction
  /** When the engine said so, from which the seconds count. */
  at: number
  /** What waited behind it and was never on the screen: so many were not done with it. */
  others: number
}

export interface Talk {
  /** `opening`: the microphone. `connecting`: Google. `over`: it ended, and something is still to be seen. */
  phase: 'opening' | 'connecting' | 'listening' | 'over'
  /** When the microphone opened. */
  since: number | null
  muted: boolean
  /** The last things that were said, the newest at the end. */
  lines: Line[]
  act: Act | null
  /** Why it did not begin, or ended by itself. */
  problem: Problem | null
}

export interface TalkState {
  /** `null` while nobody talks and nothing of it is left to see. */
  talk: Talk | null
  /** Where it shows. `null`: at the end of the window, because no message box is on the screen. */
  place: Place | null
}

const BEGINS: Talk = {
  ...{ phase: 'opening', since: null, muted: false, lines: [], act: null, problem: null },
}

/** So many of the last things that were said show. */
const LINES = 3
/** How long the user sees what came of something. */
const SHOWN_MS = 4_000
/** What did not work is there for longer, and once the talk is over until the user closes it. */
const FAILED_MS = 12_000
/** Nothing is wrong when nobody had anything more to say, so that goes away by itself. */
const PASSES_MS = 10_000

export interface TalkParts {
  bridge: VoiceBridge
  openMicrophone: OpenMicrophone
  openPlayer: OpenPlayer
  openTask: (workspaceId: string) => void
  /** How loud each piece of sound is, for the bars. */
  loud: (loud: number) => void
  /** There is one microphone: what the user dictates is finished. Comes once its last words are there. */
  before: () => Promise<void>
}

export class TalkControl {
  readonly #parts: TalkParts
  #client: EngineClient | null = null
  #here: VoiceHere = { workspaceId: null, projectId: null, start: null }
  #state: TalkState = { talk: null, place: null }
  /** Also after its end, while it can still say what came of something. */
  #session: Session | null = null
  #player: Player | null = null
  /** Takes away what was there long enough. */
  #passing: ReturnType<typeof setTimeout> | null = null
  readonly #places: Place[] = []
  /** Where the user pressed the button. */
  #chosen: Place | null = null
  /** The task that Talk opened, until another one than before is on the screen. */
  #opening: string | null = null
  readonly #listeners = new Set<() => void>()

  constructor(parts: TalkParts) {
    this.#parts = parts
  }

  /** Works with this engine until it is another one. Gives what ends that. */
  use(client: EngineClient): () => void {
    this.#client = client
    const stop = client.onVoice(({ id, event }) => {
      if (this.#session?.id === id && this.#session.client === client) this.#hears(event)
    })
    const lost = () => {
      if (this.#session?.client !== client) return
      // Nobody says any more what became of what was on the screen.
      this.#change({ act: null })
      this.#close('engine')
      this.#settle()
      this.#session = null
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
  readonly state = (): TalkState => this.#state

  /** A message box is on the screen. Gives what says that it is gone. */
  stand(place: Place): () => void {
    this.#places.push(place)
    this.look()
    return () => {
      const at = this.#places.indexOf(place)
      if (at !== -1) this.#places.splice(at, 1)
      this.look()
    }
  }

  /** Looks again where it can show, like after a panel went over the chat. */
  look(): void {
    const seen = this.#places.filter(onScreen)
    const inFront = seen.findLast((one) => isInFront(one.element()))
    const place = seen.find((one) => one === this.#chosen) ?? inFront ?? seen.at(-1) ?? null
    if (place !== this.#state.place) this.#set({ place })
  }

  /** Where the user is in the app: "this task" is the one on the screen. */
  at(here: VoiceHere): void {
    if (here.workspaceId !== this.#here.workspaceId) {
      // A long chat takes a while to come, and only now the user sees something else.
      if (this.#opening !== null && here.workspaceId === this.#opening) ignorePresses()
      this.#opening = null
    }
    this.#here = here
    const session = this.#session
    if (session && this.#runs()) session.client.request('voice.here', { id: session.id, here }).catch(() => {})
  }

  /** Whether the microphone is open for it, or opens. */
  #runs(): boolean {
    const { talk } = this.#state
    return talk !== null && talk.phase !== 'over'
  }

  /** The button of a message box, or the keys of the app without one. */
  toggle(place: Place | null = null): void {
    if (this.#runs()) this.end()
    else this.begin(place)
  }

  begin(place: Place | null = null): void {
    const client = this.#client
    if (!client) return
    const after = this.#parts.before()
    this.end()
    this.#chosen = place ?? this.#places.find((one) => one.element()?.contains(document.activeElement)) ?? null
    this.look()
    const { bridge, openMicrophone, loud } = this.#parts
    const session: Session = new Session({
      ...{ kind: 'talk', client, bridge, openMicrophone, loud, after, here: () => this.#here },
      opened: () => {
        const { phase } = this.#state.talk ?? BEGINS
        this.#change({ since: Date.now(), phase: phase === 'opening' ? 'connecting' : phase })
      },
      gone: () => this.end(),
      failed: (trouble) => {
        if (this.#session === session) this.#close(trouble)
      },
    })
    this.#session = session
    // At the press of the button, because a browser plays nothing by itself.
    this.#player = this.#parts.openPlayer()
    this.#set({ talk: BEGINS })
    this.#settle()
    void session.open()
  }

  /** The user has said all. What waits is not done any more, and what is being done still says what came of it. */
  end(): void {
    if (!this.#runs()) return
    const session = this.#session
    if (session?.listened) session.done()
    else session?.stop()
    this.#close(null)
  }

  mute(): void {
    const { talk } = this.#state
    if (!talk || !this.#runs()) return
    this.#session?.mute(!talk.muted)
    this.#change({ muted: !talk.muted })
  }

  /** What the user sees of something that waits, or does with it. */
  answer(actionId: string, say: Params<'voice.answer'>['say']): void {
    const session = this.#session
    if (!session || !this.#runs()) return
    session.client.request('voice.answer', { id: session.id, actionId, say }).catch(() => {})
  }

  /** Puts away what is left of a talk. */
  dismiss(): void {
    if (!this.#runs()) this.#set({ talk: null })
    this.#settle()
  }

  #hears(event: VoiceEvent): void {
    const { talk } = this.#state
    if (!talk) return
    // Also after the end: what was being done then still says what came of it.
    if (event.kind === 'action') this.#acts(talk, event.action)
    else if (talk.phase === 'over') return
    else if (event.kind === 'ready') this.#change({ phase: 'listening' })
    else if (event.kind === 'sound') this.#player?.play(event.data)
    else if (event.kind === 'hush') this.#player?.hush()
    else if (event.kind === 'open') this.#opens(event.workspaceId)
    else if (event.kind === 'ended') this.#close(event.why === 'done' || event.why === 'cancelled' ? null : event.why)
    else if (event.kind === 'said') {
      const { n, who, text } = event
      const others = talk.lines.filter((line) => line.n !== n)
      this.#change({ lines: [...others, { n, who, text }].sort((a, b) => a.n - b.n).slice(-LINES) })
    }
  }

  #opens(workspaceId: string): void {
    if (workspaceId !== this.#here.workspaceId) {
      this.#opening = workspaceId
      ignorePresses()
    }
    this.#parts.openTask(workspaceId)
  }

  #acts({ act }: Talk, action: VoiceAction): void {
    const same = act?.action.id === action.id
    if (act && !same && action.state === 'cancelled') this.#change({ act: { ...act, others: act.others + 1 } })
    else this.#change({ act: { action, at: Date.now(), others: same ? act.others : 0 } })
    this.#settle()
  }

  /** The microphone and the voice are off. */
  #close(trouble: Trouble | null): void {
    const { talk } = this.#state
    if (!talk || !this.#runs()) return
    this.#session?.end()
    this.#player?.close()
    this.#player = null
    const ran = talk.phase === 'listening'
    this.#change({ phase: 'over', lines: [], problem: trouble && talkProblemOf(trouble, ran) })
    this.#settle()
  }

  /** Takes away what the user has seen for long enough, one after the other. */
  #settle(): void {
    if (this.#passing) clearTimeout(this.#passing)
    this.#passing = null
    const { talk } = this.#state
    if (!talk) return
    const { act, problem } = talk
    const over = talk.phase === 'over'
    if (over && !act && !problem) this.#set({ talk: null })
    const ms = act ? shownFor(act.action, over) : problem?.passes ? PASSES_MS : null
    if (ms === null) return
    this.#passing = setTimeout(() => {
      this.#change(act ? { act: null } : { problem: null })
      this.#settle()
    }, ms)
  }

  #change(changes: Partial<Talk>): void {
    const { talk } = this.#state
    if (talk) this.#set({ talk: { ...talk, ...changes } })
  }

  #set(changes: Partial<TalkState>): void {
    this.#state = { ...this.#state, ...changes }
    for (const listener of [...this.#listeners]) listener()
  }
}

/** How long something stays on the screen. `null`: until something comes of it, or the user closes it. */
function shownFor({ state }: VoiceAction, over: boolean): number | null {
  if (state === 'done' || state === 'cancelled') return SHOWN_MS
  return state === 'failed' && !over ? FAILED_MS : null
}
