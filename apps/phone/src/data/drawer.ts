import type { Attached } from './world'

// The one thing of the user's work that this phone keeps over a restart: the ideas that no computer has yet, and what
// they began to note. That is what gets lost first. All of it is closed with a key that only this phone has
// (`phone/safe.ts`).

export interface Safe {
  /** The names of all that it holds. */
  names(): string[]
  /** Fails where something cannot be opened. */
  read(name: string): Promise<string>
  write(name: string, text: string): Promise<void>
  /** Keeps a copy of a file. */
  take(name: string, uri: string): Promise<void>
  /** Opens the copy of a file, and says where it is until the app is closed. */
  give(name: string): Promise<string>
  remove(name: string): void
  /** Throws away the open copies of all files but of those that are shown. */
  tidy(shown: readonly string[]): void
}

/** What somebody wrote and did not send yet. */
export interface Unsent {
  text: string
  files: readonly Attached[]
}

/** An idea as the user wrote it. */
export interface Noted extends Unsent {
  id: string
  project: string | null
  at: number
}

/** What could not be kept: an idea, or only these files of one. */
export type Lost = 'idea' | readonly string[]

/** An idea has its id as its name, what was begun the place where it was written, and a file the name of what it is of. */
const BEGUN = 'begun-'
const fileOf = (name: string, file: string) => `${name}.${file}`

export class Drawer {
  readonly #safe: Safe
  readonly #failed: (lost: Lost) => void
  #line: Promise<unknown> = Promise.resolve()

  constructor(safe: Safe, failed: (lost: Lost) => void = () => {}) {
    this.#safe = safe
    this.#failed = failed
  }

  /** One thing after the other, so that what was thrown away never comes back by a write that took longer. */
  #next<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#line.then(work)
    this.#line = done.catch(() => {})
    return done
  }

  #filesOf = (name: string) => this.#safe.names().filter((one) => one.startsWith(fileOf(name, '')))

  /** The words first, and then each file by itself, so that one that the phone does not give takes nothing along. */
  async #write(name: string, { files, ...words }: Unsent): Promise<string[]> {
    const write = (those: readonly Attached[]) =>
      this.#safe.write(name, JSON.stringify({ ...words, files: those.map((file) => ({ ...file, uri: null })) }))
    await write(files)
    const others = new Set(this.#filesOf(name))
    const lost = new Set<Attached>()
    for (const file of files) {
      const own = fileOf(name, file.id)
      if (others.delete(own) || file.uri === null) continue
      await this.#safe.take(own, file.uri).catch(() => lost.add(file))
    }
    for (const other of others) this.#safe.remove(other)
    if (lost.size > 0) await write(files.filter((file) => !lost.has(file)))
    return [...lost].map((file) => file.name)
  }

  #remove(name: string) {
    for (const file of this.#filesOf(name)) this.#safe.remove(file)
    if (this.#safe.names().includes(name)) this.#safe.remove(name)
  }

  /**
   * All ideas that it holds. The files of one are opened one by one (`file`), because its words are there long before.
   * `unopened`: the ids of those that this phone cannot open, like after a backup of another phone was put on it.
   */
  ideas(): Promise<{ ideas: Noted[]; unopened: string[] }> {
    return this.#next(async () => {
      const ideas: Noted[] = []
      const unopened: string[] = []
      for (const name of this.#safe.names()) {
        if (name.startsWith(BEGUN) || name.includes('.')) continue
        try {
          ideas.push(JSON.parse(await this.#safe.read(name)))
        } catch {
          // It stays where it is: nothing here throws away what somebody wrote.
          unopened.push(name)
        }
      }
      return { ideas, unopened }
    })
  }
  /** Opens a file. `shows` puts it before the user in the same moment, because what nobody sees is thrown away (`tidy`). */
  file(idea: string, file: string, shows: (uri: string) => void): Promise<void> {
    return this.#next(async () => shows(await this.#safe.give(fileOf(idea, file))))
  }
  /** Leaves no open copy of a file but of those that are shown when it comes to it, so after each was kept that has to be. */
  tidy(shown: () => readonly string[]): Promise<void> {
    return this.#next(async () => this.#safe.tidy(shown()))
  }

  /** Keeps an idea as it is now, also one that it holds already. */
  async keep(idea: Noted): Promise<void> {
    try {
      const lost = await this.#next(() => this.#write(idea.id, idea))
      if (lost.length > 0) this.#failed(lost)
    } catch {
      this.#failed('idea')
    }
  }
  drop(id: string): Promise<void> {
    return this.#next(async () => this.#remove(id))
  }

  /**
   * What the user began to write at a place. A file that does not open is not worth to lose the words for. `shows`: as for
   * `file`.
   */
  begun(place: string, shows: (begun: Unsent | null) => void): Promise<void> {
    const name = `${BEGUN}${place}`
    return this.#next(async () => {
      if (!this.#safe.names().includes(name)) return shows(null)
      const { text, files }: Unsent = JSON.parse(await this.#safe.read(name))
      const opened: Attached[] = []
      for (const file of files) {
        const uri = await this.#safe.give(fileOf(name, file.id)).catch(() => null)
        if (uri !== null) opened.push({ ...file, uri })
      }
      shows({ text, files: opened })
    })
  }
  begin(place: string, { text, files }: Unsent): Promise<void> {
    const name = `${BEGUN}${place}`
    return this.#next(async () => {
      if (text.trim() === '' && files.length === 0) this.#remove(name)
      else await this.#write(name, { text, files })
    })
  }
}
