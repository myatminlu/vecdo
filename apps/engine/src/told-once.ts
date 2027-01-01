/** How many turns are kept at most. What one of them was told is forgotten at its end anyway. */
const MOST = 200

/**
 * What the agent of a turn was told to do before what it asks for, each once: what it asks for again without having
 * changed anything is the user's, so that nothing goes round for ever. It counts for one run of its CLI alone. A run may
 * end in the middle of a turn, like at the end of a budget or with a lost connection, while Vecdo still looks at what it
 * asked for. Nobody has read the answer then, and the next run, which asks for the same, has to hear it.
 */
export class ToldOnce {
  readonly #told = new Map<string, Set<string>>()

  /**
   * What the run that goes now was told. It is taken when that asks for something, so that what is found once the run has
   * ended counts for no later one.
   */
  of(turnId: string): Set<string> {
    const told = this.#told.get(turnId) ?? new Set()
    if (this.#told.size > MOST) this.#told.clear()
    this.#told.set(turnId, told)
    return told
  }

  /** The run that went, or its whole turn, ended. */
  forget(turnId: string): void {
    this.#told.delete(turnId)
  }
}

/** Whether a run is told something for the first time, which it is with that. */
export function isNew(told: Set<string>, about: string): boolean {
  if (told.has(about)) return false
  told.add(about)
  return true
}
