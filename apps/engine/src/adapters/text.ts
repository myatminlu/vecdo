import type { AgentEvent } from '@vecdo/protocol'

/** Puts an empty line between separate pieces of text, so that they do not run into each other. */
export class TextBlocks {
  #written = false
  #pending = false

  start(): void {
    this.#pending = this.#written
  }

  delta(text: string): AgentEvent[] {
    if (!text) return []
    const gap = this.#pending ? '\n\n' : ''
    this.#pending = false
    this.#written = true
    return [{ type: 'text.delta', text: gap + text }]
  }
}
