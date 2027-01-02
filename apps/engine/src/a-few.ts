/**
 * Runs the same work for many, a few at once, in the order in which it is asked for: what starts git or reads the disk for
 * each of a hundred tasks would else do it for all of them in the same moment.
 */
export class AFew {
  readonly #atOnce: number
  readonly #waiting: (() => void)[] = []
  #running = 0

  constructor(atOnce: number) {
    this.#atOnce = atOnce
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.#running < this.#atOnce) this.#running++
    else await new Promise<void>((begin) => this.#waiting.push(begin))
    try {
      return await work()
    } finally {
      // Its place goes to the next one, so nobody who comes meanwhile is before that.
      const next = this.#waiting.shift()
      if (next) next()
      else this.#running--
    }
  }
}
