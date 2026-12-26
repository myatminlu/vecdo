// When the page of the window stops, macOS and Windows leave an empty window behind, in the colour of the theme, and
// Electron starts no page again by itself. On 2026-12-26 a pkill of an agent stopped the page of the owner this way, and
// the window stayed black while the engine and the agents went on. No Electron here, so that tests can check it.

/** So many times within `WITHIN_MS` the page comes back by itself. One that stops more often would only flicker. */
const TIMES = 3
const WITHIN_MS = 60_000

/** Says each time the page stopped whether it comes back by itself, or whether the user is asked first. */
export class ComesBack {
  #stops: number[] = []

  stopped(now: number): 'reload' | 'ask' {
    this.#stops = [...this.#stops.filter((at) => now - at < WITHIN_MS), now]
    return this.#stops.length > TIMES ? 'ask' : 'reload'
  }

  /** The user opened it again: it gets all its times again. */
  startOver(): void {
    this.#stops = []
  }
}
