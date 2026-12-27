/** How long a restart into a new version waits for an engine that is just being opened. */
const OPENING_MS = 15_000

/**
 * Nobody opens the engine while a new version is installed. The window connects again by itself as soon as its engine is
 * gone, which started the engine of the old version again in the middle of the update: it then held the files that the
 * installer replaces, and ran on beside the new version (measured on 2026-12-27). No Electron here, for the tests.
 */
export class EngineGate {
  #closed: Promise<void> | null = null
  readonly #opening = new Set<Promise<unknown>>()

  /** Opens the engine with `open`, once the gate is open. */
  async through<T>(open: () => Promise<T>): Promise<T> {
    while (this.#closed) await this.#closed
    const opening = open()
    this.#opening.add(opening)
    try {
      return await opening
    } finally {
      this.#opening.delete(opening)
    }
  }

  /** Closes the gate, after what is just being opened is there. Gives what opens it again. */
  async close(waitMs = OPENING_MS): Promise<() => void> {
    let open = () => {}
    this.#closed = new Promise((resolve) => {
      open = () => {
        this.#closed = null
        resolve()
      }
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, waitMs)
    })
    await Promise.race([Promise.allSettled([...this.#opening]), late])
    clearTimeout(timer)
    return open
  }
}

/** The one of the app. */
export const engineGate = new EngineGate()
