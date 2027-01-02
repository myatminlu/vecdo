import { appendFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { gitWith } from './backups.ts'
import { readOwn, writeOwn } from './own-files.ts'

// What loses its name in a repository of the backups, like the copies of a task that is deleted, is noted there first, in
// a folder of Vecdo's own that git does not know. Without that nobody could tell any more what it was, and it would stay
// on the disk for good. What of it goes, and how, is in `erase.ts`.

const NOTES = 'vecdo'
/**
 * `tips`: the commits whose names were taken away. `goes`: the objects that were found to be needless and may not all
 * have gone yet. `looked`: it is there once Vecdo has looked for the copies of tasks that were deleted before it took
 * them from the disk.
 */
type Note = 'tips' | 'goes' | 'looked'

const noteAt = (repository: string, note: Note) => join(repository, NOTES, note)

/** The longest list that is read, of about 12 million objects. */
const LIST_LIMIT = 512 * 1024 * 1024

/** The name of an object of git. */
export const OBJECT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
/** What a log of git has where there was none, like before a branch began. */
const NONE = /^0+$/

export const linesOf = (text: string) => text.split('\n').filter(Boolean)

export const isNoted = (repository: string, note: Note) => existsSync(noteAt(repository, note))

/** The objects of a note, none when it is not there. */
export const notedIn = (repository: string, note: Note): string[] =>
  linesOf(readOwn(noteAt(repository, note), undefined, LIST_LIMIT)).filter((line) => OBJECT.test(line))

/**
 * Writes a note in the place of the one that is there, on the disk before the next step builds on it. `null`: it goes, as
 * does one of no objects.
 */
export function note(repository: string, name: Note, objects: readonly string[] | 'yes' | null): void {
  if (objects === null || objects.length === 0) {
    rmSync(noteAt(repository, name), { force: true })
    return
  }
  makeNotes(repository)
  const lines = objects === 'yes' ? [] : objects.map((object) => `${object}\n`)
  writeOwn(noteAt(repository, name), Buffer.from(lines.join('')), { sync: true })
}

/** Never with the folders above it: a repository that went meanwhile does not begin again with an empty folder. */
function makeNotes(repository: string): void {
  if (!existsSync(join(repository, NOTES))) mkdirSync(join(repository, NOTES), { mode: 0o700 })
}

/**
 * Takes names away, and notes first what they led to, with what each had before, so that it can go from the disk later.
 * What another name leads to as well stays then. `names`: each as a whole, or with `/` at its end all below it. Returns
 * whether there were any.
 */
export async function unname(repository: string, names: readonly string[]): Promise<boolean> {
  const listed = await gitWith(repository, ['for-each-ref', '--format=%(refname) %(objectname)', ...names], '')
  const there = linesOf(listed)
    .map((line) => line.split(' ', 2) as [string, string])
    // For git, `a/b` is also what begins with `a/b/`.
    .filter(([ref]) => names.some((name) => (name.endsWith('/') ? ref.startsWith(name) : ref === name)))
  if (there.length === 0) return false
  const tips = there.flatMap(([ref, object]) => [object, ...before(repository, ref)])
  makeNotes(repository)
  // At its end, and at once: several may do this at the same time.
  appendFileSync(noteAt(repository, 'tips'), `${[...new Set(tips)].join('\n')}\n`, { mode: 0o600, flush: true })
  await gitWith(repository, ['update-ref', '--stdin'], there.map(([ref]) => `delete ${ref}\n`).join(''))
  return true
}

/**
 * Gives other names to those that begin with `from`, all below `to`, also to what each had before. For copies that nobody
 * puts back any more and that stay all the same until the user deletes their task.
 */
export async function rename(repository: string, from: string, to: string): Promise<void> {
  const listed = await gitWith(repository, ['for-each-ref', '--format=%(refname) %(objectname)', from], '')
  const there = linesOf(listed).map((line) => line.split(' ', 2) as [string, string])
  if (there.length === 0) return
  const commits = new Set(there.flatMap(([ref, object]) => [object, ...before(repository, ref)]))
  const made = [...commits].map((commit, n) => `create ${to}${n} ${commit}\n`)
  await gitWith(repository, ['update-ref', '--stdin'], [...made, ...there.map(([ref]) => `delete ${ref}\n`)].join(''))
}

/** What a name led to before, by the log of git, which goes with the name. */
const before = (repository: string, ref: string): string[] =>
  linesOf(readOwn(join(repository, 'logs', ref), undefined, LIST_LIMIT))
    .flatMap((line) => line.split(' ', 2))
    .filter((object) => OBJECT.test(object) && !NONE.test(object))

/**
 * Who uses a repository of the backups: many at once, or one alone. Objects go from it only while nobody else uses it,
 * because a copy that is just made counts on what it found there. Who uses it may do so again within that, also while
 * somebody waits to have it alone, so that the two never wait for each other.
 */
export class Gates {
  readonly #gates = new Map<string, { users: number; alone: Promise<void> | null; left: (() => void) | null }>()

  #gate(name: string) {
    const gate = this.#gates.get(name) ?? { users: 0, alone: null, left: null }
    this.#gates.set(name, gate)
    return gate
  }

  async using<T>(name: string, work: () => Promise<T>): Promise<T> {
    const gate = this.#gate(name)
    while (gate.alone) await gate.alone
    gate.users++
    try {
      return await work()
    } finally {
      gate.users--
      if (gate.users === 0) gate.left?.()
    }
  }

  /** One after another: whoever calls this sees to that (`Backups.alone`). */
  async alone<T>(name: string, work: () => Promise<T>): Promise<T> {
    const gate = this.#gate(name)
    while (gate.users > 0) {
      await new Promise<void>((resolve) => {
        gate.left = resolve
      })
    }
    gate.left = null
    let done = () => {}
    gate.alone = new Promise((resolve) => {
      done = resolve
    })
    try {
      return await work()
    } finally {
      gate.alone = null
      done()
    }
  }
}
