import type { EngineClient } from '@vecdo/client'

/** How long what was seen waits before the engine hears it, so that an agent that writes fast is not told after every word. */
const TELL_EVERY_MS = 1_000

/**
 * What the user has seen of a chat in the terminal, which the engine keeps for every app with `chat.read`, as the owner
 * chose on 2026-12-09: the newest event shown while the terminal is in front, like the tab shown while the window of the
 * app is in front. A terminal that cannot say whether it is in front counts as in front, since the user looks at what
 * they started.
 */
export class Reading {
  readonly #tell: (chatId: string, seq: number) => void
  #chat: string | null = null
  /** The newest event of the chat that was shown, and the newest the engine was told. */
  #shown = 0
  #told = 0
  #front = true
  #timer: ReturnType<typeof setTimeout> | undefined

  constructor(client: Pick<EngineClient, 'request'>) {
    // An engine of an older version does not know it, and the next event tries again.
    this.#tell = (id, seq) => void client.request('chat.read', { id, seq }).catch(() => {})
  }

  /** Another chat is shown now, or none. What was seen of the one before is told first. */
  open(chatId: string | null): void {
    this.flush()
    this.#chat = chatId
    this.#shown = 0
    this.#told = 0
  }

  /** An event of a chat is on the screen. `now`, like for the end of a turn or a question, tells it at once. */
  shown(chatId: string, seq: number, now = false): void {
    if (chatId !== this.#chat) return
    this.#shown = Math.max(this.#shown, seq)
    if (now) this.flush()
    else this.#timer ??= setTimeout(() => this.flush(), TELL_EVERY_MS)
  }

  /** The terminal came to the front, or went behind another window. What came meanwhile is seen once it is back. */
  front(front: boolean): void {
    this.#front = front
    if (front) this.flush()
  }

  flush(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
    if (!this.#front || this.#chat === null || this.#shown <= this.#told) return
    this.#told = this.#shown
    this.#tell(this.#chat, this.#shown)
  }
}

/** The reports of a terminal that comes to the front or goes behind another window, once it was asked for them. */
export const FOCUS_IN = '\x1b[I'
export const FOCUS_OUT = '\x1b[O'

/**
 * Whether input says that the terminal is in front now, `null` when it says nothing about it, and the input without
 * those reports.
 */
export function focusIn(data: string): { front: boolean | null; rest: string } {
  const lastIn = data.lastIndexOf(FOCUS_IN)
  const lastOut = data.lastIndexOf(FOCUS_OUT)
  if (lastIn === -1 && lastOut === -1) return { front: null, rest: data }
  return { front: lastIn > lastOut, rest: data.replaceAll(FOCUS_IN, '').replaceAll(FOCUS_OUT, '') }
}
