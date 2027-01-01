import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { type Backups, gitWith, KEEP_LIMITS, US } from './backups.ts'
import { everyIn, isLeft, OVER_PACKS, type Pack, packAt, stampOf, UNFINISHED } from './doubles.ts'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { removeTree, renameOver } from './own-files.ts'
import { endTree, freeOn, isWindows } from './platform.ts'
import { spawn } from './processes.ts'
import { isNoted, linesOf, note, notedIn, OBJECT } from './unnamed.ts'
import { jobbed } from './windows-helper.ts'
import { LEAVING } from './workspaces.ts'

// What nothing names any more in a repository of the backups goes from the disk, as the owner decided on 2027-01-01: the
// copies before each message of a task that the user deleted, also the files that were never committed. Before, only
// their names went, and git never cleaned up what was in them, because the engine's git never does (`UNGUARDED_GIT`).
//
// All tasks of a project share one repository there, so the danger is to take what another one needs. Undo finds all that
// it puts back by a name, a ref of the repository, or by what the name had before, which only the log of the ref has
// (`core.logAllRefUpdates`). So an object goes only when both are so:
//
// - It was reached from a copy whose name was taken away (`unname`), or from a copy that `save` made and that has no name
//   at all, like of a task that was deleted before this was here.
// - No ref and no log of a ref reaches it, by a walk of git through everything that they have.
//
// Anything else that no name reaches stays where it is: `git gc --prune=now` would take that as well, and nobody has
// proven that it is needless. Where git cannot read everything, nothing goes, and it is tried again another day.
//
// A pack has objects of many tasks. Nothing in it is changed: it may be a link to a pack of the user's own repository
// (`git clone --local`). It is written anew without what goes, git reads the new one to the last byte, and only then the
// old one goes. So an engine that ends in between leaves too much and never too little. What goes was written down
// before the first of it went, so that the next engine goes on with it.

/** What `erase` needs to know of the repository that it works in. */
export interface Erasing {
  /** Runs `work` while nothing else of the engine uses the repository: no copy, no Undo, no Compact. */
  alone: <T>(work: () => Promise<T>) => Promise<T>
  /** The free bytes of its disk, `null` when nobody can tell. */
  free: () => Promise<number | null>
  /** What has to stay free while a pack is written anew. */
  spare: number
  /** Ends it at a safe point, like when the engine ends. */
  signal: AbortSignal
}

/** Whether something is to go from a repository, or Vecdo has never looked. */
export const isUntidy = (repository: string): boolean =>
  isNoted(repository, 'tips') || isNoted(repository, 'goes') || !isNoted(repository, 'looked')

/**
 * Takes from the disk what nothing names any more, see above. `room`: a pack that has to be written anew does not fit on
 * the disk now, and waits with what goes from it. Throws when git cannot tell what is needed: then nothing went.
 */
export async function erase(repository: string, how: Erasing): Promise<'done' | 'room'> {
  const { signal } = how
  const before = new Set(notedIn(repository, 'goes'))
  // Without reading everything again each time, while the disk is full.
  const isOnlyRest = before.size > 0 && !isNoted(repository, 'tips') && isNoted(repository, 'looked')
  if (isOnlyRest && !(await hasRoom(repository, before, how))) return 'room'
  // Both while nobody is just about to take away a name that is noted already.
  let { tips, named } = await how.alone(async () => ({
    tips: notedIn(repository, 'tips'),
    named: await namesOf(repository),
  }))
  const gone = new Set([...tips, ...(await unnamedCopies(repository, named, signal))].filter((tip) => !before.has(tip)))
  const goes = new Set(before)
  const from = await commitsThere(repository, gone)
  await walk(repository, { from, without: named, signal }, (object, there) => {
    if (there) goes.add(object)
  })
  await leaveNamed(repository, goes, named, signal)
  // What was noted meanwhile, for another task, waits for the next time. Nothing comes between these two.
  note(repository, 'goes', [...goes])
  note(repository, 'tips', notedIn(repository, 'tips').slice(tips.length))
  note(repository, 'looked', 'yes')

  /** Takes out of `goes` what was named since the walk. Only right before something goes, while nothing else names it. */
  const lookAgain = async (): Promise<Set<string>> => {
    signal.throwIfAborted()
    const now = await namesOf(repository)
    const known = new Set(named)
    const back = new Set<string>()
    const from = now.filter((object) => !known.has(object))
    await walk(repository, { from, without: named, signal }, (object) => {
      if (goes.delete(object)) back.add(object)
    })
    named = now
    return back
  }

  let waits = false
  for (let round = 0; goes.size > 0; round++) {
    // Each round begins with what is there now: a copy of another task may bring an object once more.
    const loose = looseIn(repository, goes)
    const packs = packsWith(repository, goes)
    if (loose.length === 0 && packs.length === 0) break
    if (round === ROUNDS) throw new Error(`What goes from ${repository} comes back again and again`)
    for (let n = 0; n < loose.length; n += REMOVES) {
      await how.alone(async () => {
        await lookAgain()
        for (const object of loose.slice(n, n + REMOVES)) {
          if (goes.has(object)) rmSync(looseAt(repository, object), { force: true })
        }
      })
    }
    waits = false
    for (const file of packs) {
      signal.throwIfAborted()
      if (!(await withoutIn(repository, file, goes, lookAgain, how))) waits = true
    }
    if (waits && looseIn(repository, goes).length === 0) return 'room'
  }
  await how.alone(async () => {
    for (const path of await leftIn(repository)) rmSync(path, { recursive: true, force: true })
  })
  note(repository, 'goes', null)
  return 'done'
}

/** How often it begins again when copies bring back what goes, before it waits for another day. */
const ROUNDS = 5
/** So many files are removed at once. Then a message that waits for its copy comes first. */
const REMOVES = 500

/**
 * All that has a name: each ref, and what each had before. In a repository in which nothing has one, like one that is
 * damaged, it cannot be told what is needed.
 */
async function namesOf(repository: string): Promise<string[]> {
  const refs = linesOf(await gitWith(repository, ['for-each-ref', '--format=%(objectname)'], ''))
  if (refs.length === 0) throw new Error(`Nothing has a name in ${repository}`)
  const logged = await gitWith(repository, ['rev-list', '--no-walk=unsorted', '--all', '--reflog'], '')
  return [...new Set([...refs, ...linesOf(logged)])]
}

/**
 * The copies that `save` made and that no name leads to, also not through a later copy: those of tasks that were deleted
 * before Vecdo took them from the disk, and of a copy that was cut off before it had its name. By who made the commit and
 * its first words, which only Vecdo writes. Any other commit without a name is not known, and stays.
 */
async function unnamedCopies(repository: string, named: readonly string[], signal: AbortSignal): Promise<string[]> {
  const commits = new Set<string>()
  const all = ['cat-file', '--batch-all-objects', '--unordered', '--batch-check=%(objecttype) %(objectname)']
  await gitLines(repository, all, [], signal, (line) => {
    if (line.startsWith('commit ')) commits.add(line.slice('commit '.length))
  })
  await gitLines(repository, ['rev-list', '--stdin'], named, signal, (line) => void commits.delete(line))
  if (commits.size === 0) return []
  const copies: string[] = []
  let commit = ''
  const said = ['rev-list', '--no-walk=unsorted', '--stdin', '--format=%an%x09%ae%x09%s']
  await gitLines(repository, said, commits, signal, (line) => {
    if (line.startsWith('commit ')) commit = line.slice('commit '.length)
    else if (line.startsWith(`${US.GIT_AUTHOR_NAME}\t${US.GIT_AUTHOR_EMAIL}\tBefore `)) copies.push(commit)
  })
  return copies
}

/** Those of these objects that are commits and there. What was noted may have gone already. */
async function commitsThere(repository: string, objects: ReadonlySet<string>): Promise<string[]> {
  if (objects.size === 0) return []
  const answers = await gitWith(repository, ['cat-file', '--batch-check'], `${[...objects].join('\n')}\n`)
  return linesOf(answers).flatMap((line) => {
    const [object = '', type] = line.split(' ')
    return type === 'commit' ? [object] : []
  })
}

/**
 * Every object that `from` leads to, each by its name, `there` or only named. `without`: not what these lead to, as far
 * as git sees that without reading all of it, so some of theirs may be among them, and never one of the others missing.
 * `each` says `false` when it has seen enough.
 */
async function walk(
  repository: string,
  { from, without = [], signal }: { from: readonly string[]; without?: readonly string[]; signal: AbortSignal },
  each: (object: string, there: boolean) => unknown,
): Promise<void> {
  if (from.length === 0) return
  const input = (function* () {
    yield* from
    for (const object of without) yield `^${object}`
  })()
  const args = ['rev-list', '--objects', '--missing=print', '--stdin']
  await gitLines(repository, args, input, signal, (line) => {
    const there = !line.startsWith('?')
    const object = (there ? line : line.slice(1)).split(' ', 1)[0] ?? ''
    return OBJECT.test(object) ? each(object, there) : undefined
  })
}

/** Takes out of `goes` all that has a name, by reading everything that these names lead to, and not only what is new. */
async function leaveNamed(
  repository: string,
  goes: Set<string>,
  named: readonly string[],
  signal: AbortSignal,
): Promise<void> {
  if (goes.size === 0) return
  let missing = false
  await walk(repository, { from: named, signal }, (object, there) => {
    goes.delete(object)
    if (!there) missing = true
    return goes.size > 0
  })
  if (goes.size === 0 || !missing) return
  // Files may be missing, like in a clone that leaves them on its server. But a folder or a commit that is missing would
  // hide what is in it, so this fails then.
  const folders = ['rev-list', '--objects', '--filter=blob:none', '--stdin']
  await gitLines(repository, folders, named, signal, () => {})
}

const looseAt = (repository: string, object: string) => join(repository, 'objects', object.slice(0, 2), object.slice(2))

/** Those of `goes` that are files of their own. */
function looseIn(repository: string, goes: ReadonlySet<string>): string[] {
  const objects = join(repository, 'objects')
  return readdirSync(objects)
    .filter((name) => /^[0-9a-f]{2}$/.test(name))
    .flatMap((name) => readdirSync(join(objects, name)).map((file) => `${name}${file}`))
    .filter((object) => goes.has(object))
}

const packsAt = (repository: string) => join(repository, 'objects', 'pack')

/** The list of each pack that has something of `goes`. Read one after another, as all of them may be big. */
function packsWith(repository: string, goes: ReadonlySet<string>): string[] {
  const folder = packsAt(repository)
  return readdirSync(folder).filter((file) => {
    if (!file.endsWith('.idx') || !existsSync(join(folder, `${basename(file, '.idx')}.pack`))) return false
    const pack = packAt(folder, file)
    // Nobody could say then that all of it has gone.
    if (!pack) throw new Error(`The list ${join(folder, file)} could not be read`)
    return hasAny(pack, goes)
  })
}

function hasAny(pack: Pack, goes: ReadonlySet<string>): boolean {
  for (const object of goes) if (hasObject(pack, object)) return true
  return false
}

const hasObject = (pack: Pack, object: string) => pack.has(Buffer.from(object, 'hex'), 0, object.length / 2)

/** The objects of a pack that stay. */
function* stayingIn(pack: Pack, goes: ReadonlySet<string>): Generator<string> {
  for (let n = 0; n < pack.count; n++) {
    const object = pack.names.toString('hex', pack.at(n), pack.at(n) + pack.length)
    if (!goes.has(object)) yield object
  }
}

/** Whether anything of what goes can go now: a file of its own, or a pack for which the disk has room. */
async function hasRoom(repository: string, goes: ReadonlySet<string>, how: Erasing): Promise<boolean> {
  if (looseIn(repository, goes).length > 0) return true
  const packs = packsWith(repository, goes)
  if (packs.length === 0) return true
  for (const file of packs) if (await fits(packAt(packsAt(repository), file), goes, how)) return true
  return false
}

/** Whether a pack can be written anew without what goes. Nothing is written when nothing of it stays. */
async function fits(pack: Pack | null, goes: ReadonlySet<string>, { free, spare }: Erasing): Promise<boolean> {
  if (!pack || stayingIn(pack, goes).next().done) return true
  const room = await free()
  return room !== null && room - pack.size >= spare
}

/**
 * Puts a pack without what goes in the place of one that has it. Returns `false` when the disk has no room for it. When
 * something changed meanwhile, the old one stays, and the next round looks at it again.
 */
async function withoutIn(
  repository: string,
  file: string,
  goes: ReadonlySet<string>,
  lookAgain: () => Promise<Set<string>>,
  how: Erasing,
): Promise<boolean> {
  const folder = packsAt(repository)
  const objects = dirname(folder)
  const pack = packAt(folder, file)
  if (!pack) return true
  if (!(await fits(pack, goes, how))) return false
  let stamp = stampOf(folder, file)
  const before = new Set(readdirSync(folder))
  /** What was made for nothing. A new pack only while the old one is there as it was, which has all of it. */
  const takeBack = () =>
    how.alone(async () => removeNeedless(folder, before, stampOf(folder, file) === stamp ? pack : null))
  const aside = join(dirname(repository), `${LEAVING}${randomUUID()}`)
  let moved: string[] | null = null
  try {
    const made = stayingIn(pack, goes).next().done ? [] : await written(repository, pack, goes, how.signal)
    const stamps = made.map((name) => stampOf(folder, name))
    await how.alone(async () => {
      const back = await lookAgain()
      const changed = stampOf(folder, file) !== stamp || made.some((name, n) => stampOf(folder, name) !== stamps[n])
      if (changed || [...back].some((object) => hasObject(pack, object))) return
      // Lists that name what goes, which git makes again: it would look for it in a pack that is not there.
      for (const name of readdirSync(folder)) {
        if (OVER_PACKS.test(name)) rmSync(join(folder, name), { recursive: true, force: true })
      }
      for (const name of ['commit-graph', 'commit-graphs']) {
        rmSync(join(objects, 'info', name), { recursive: true, force: true })
      }
      moved = movePack(folder, aside, basename(file, '.idx'))
    })
    // The new one is proven already (`written`). Git itself is asked once more, while the old one can still come back,
    // and others go on meanwhile, because this takes long for millions of them.
    if (moved) await allThere(repository, stayingIn(pack, goes), how.signal)
  } catch (error) {
    if (moved) {
      bringBack(aside, folder, moved)
      stamp = stampOf(folder, file)
    }
    await takeBack()
    throw error
  }
  if (!moved) await takeBack()
  // One that cannot go now goes when the engine starts again (`Workspaces.removeLeftovers`).
  if (existsSync(aside)) await removeTree(aside)
  return true
}

/**
 * Writes what stays of a pack into a new one, which git then reads to the last byte. Its data is copied as it is, without
 * looking for what its files share. Returns the lists of what was written.
 */
async function written(
  repository: string,
  pack: Pack,
  goes: ReadonlySet<string>,
  signal: AbortSignal,
): Promise<string[]> {
  const folder = packsAt(repository)
  const settings = ['-c', 'pack.packSizeLimit=0', '-c', 'core.fsync=pack,pack-metadata']
  const args = [...settings, 'pack-objects', '-q', '--window=0', '--delta-base-offset', join(folder, 'pack')]
  const made: string[] = []
  await gitLines(repository, args, stayingIn(pack, goes), signal, (line) => {
    if (OBJECT.test(line)) made.push(`pack-${line}.idx`)
  })
  for (const name of made) await gitLines(repository, ['verify-pack', join(folder, name)], [], signal, () => {})
  const packs = made.flatMap((name) => packAt(folder, name) ?? [])
  for (const object of stayingIn(pack, goes)) {
    if (!packs.some((one) => hasObject(one, object)))
      throw new Error(`${object} is not in the new pack of ${repository}`)
  }
  return made
}

/** Throws when git does not find one of these objects. */
async function allThere(repository: string, objects: Iterable<string>, signal: AbortSignal): Promise<void> {
  let missing = ''
  await gitLines(repository, ['cat-file', '--batch-check=%(objectname)'], objects, signal, (line) => {
    if (line.endsWith(' missing')) missing = line
    return missing === ''
  })
  if (missing) throw new Error(`${missing} in ${repository} after a pack was written anew`)
}

/** The files of a pack: itself first, which Windows does not move while a program has it open, so nothing else did then. */
const filesOf = (folder: string, pack: string) =>
  readdirSync(folder)
    .filter((name) => name.startsWith(`${pack}.`))
    .sort((a, b) => Number(b.endsWith('.pack')) - Number(a.endsWith('.pack')))

function movePack(folder: string, to: string, pack: string): string[] {
  mkdirSync(to, { mode: 0o700 })
  const moved: string[] = []
  try {
    for (const name of filesOf(folder, pack)) {
      renameOver(join(folder, name), join(to, name))
      moved.push(name)
    }
  } catch (error) {
    bringBack(to, folder, moved)
    throw error
  }
  return moved
}

function bringBack(from: string, folder: string, files: readonly string[]): void {
  for (const name of files) renameOver(join(from, name), join(folder, name))
  rmSync(from, { recursive: true, force: true })
}

function removePack(folder: string, pack: string): void {
  for (const name of filesOf(folder, pack).reverse()) unlinkSync(join(folder, name))
}

/**
 * What was written into the folder of the packs for nothing, which can be as large as all of a pack: what git left
 * unfinished when it was ended, and a whole pack, which it may still have finished by then without saying so, as on
 * Windows, where ending it takes a moment. A whole one goes only when `pack`, which stays, has every object of it, so it
 * does not matter who wrote it. Only while nobody else writes there. `before`: what was there before.
 */
function removeNeedless(folder: string, before: ReadonlySet<string>, pack: Pack | null): void {
  const names = readdirSync(folder)
  const lists = new Set(names.filter((name) => name.endsWith('.idx')))
  for (const name of names) {
    if (before.has(name)) continue
    if (lists.has(name)) {
      const one = pack && packAt(folder, name)
      if (one && everyIn(one, [pack])) removePack(folder, basename(name, '.idx'))
    } else if (UNFINISHED.test(name) || (name.startsWith('pack-') && !lists.has(`${name.replace(/\..*$/, '')}.idx`)))
      rmSync(join(folder, name), { recursive: true, force: true, maxRetries: 5 })
  }
}

/** What a git that was killed left unfinished, like half of a copy. */
async function leftIn(repository: string): Promise<string[]> {
  const left: string[] = []
  for (const folder of [join(repository, 'objects'), packsAt(repository)]) {
    for (const name of readdirSync(folder)) if (await isLeft(join(folder, name))) left.push(join(folder, name))
  }
  return left
}

/**
 * Git with a list of any length, line by line, as what it reads and as what it answers, of which nothing is kept here.
 * `each` says `false` when it has seen enough. However it ends, nothing of it runs any more then: the git of Windows
 * starts another one, which works on when only the first is ended, and its folder could not be removed meanwhile.
 */
export function gitLines(
  cwd: string,
  args: readonly string[],
  input: Iterable<string>,
  signal: AbortSignal,
  each: (line: string) => unknown,
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    // In a group of its own, which `endTree` ends as a whole, and on Windows in a job, which ends with its helper.
    const line = [gitProgram(), ...unguardedGit(cwd), ...args]
    const [file = '', ...words] = isWindows ? jobbed(line) : line
    const child = spawn(file, words, { env: gitEnv(), detached: !isWindows })
    let ending: Promise<void> | null = null
    let problem: { error: unknown } | null = null
    let enough = false
    let rest = ''
    let said = ''
    // On Windows by the handle that Node.js has of it, and never by its number as `killTree` does: most of these take only
    // a moment, and when one has ended by itself meanwhile, Windows may have given its number to another program, which
    // would be ended in its place. Without the helper only the first git ends, and `close` waits for the other one.
    const end = () => {
      if (isWindows) child.kill()
      else ending ??= endTree(child)
    }
    const fail = (error: unknown) => {
      problem ??= { error }
      end()
    }
    const cut = () => fail(signal.reason)
    const take = (line: string) => {
      if (enough || problem) return
      try {
        enough = each(line) === false
        if (enough) end()
      } catch (error) {
        fail(error)
      }
    }
    signal.addEventListener('abort', cut, { once: true })
    child.stdout.setEncoding('latin1').on('data', (text: string) => {
      const lines = `${rest}${text}`.split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) take(line)
    })
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      said = `${said}${text}`.slice(-2_000)
    })
    child.on('error', (error) => {
      if (child.pid === undefined) signal.removeEventListener('abort', cut)
      // It did not start, so nothing is there to end.
      if (child.pid === undefined) reject(error)
      else fail(error)
    })
    child.on('close', async (code) => {
      signal.removeEventListener('abort', cut)
      if (rest) take(rest)
      await ending
      if (problem) reject(problem.error)
      else if (enough || code === 0) resolve()
      else reject(new Error(`git ${args[0]} failed in ${cwd}: ${said.trim() || code}`))
    })
    // Git may end before it has read everything.
    child.stdin.on('error', () => {})
    Readable.from(chunksOf(input)).pipe(child.stdin)
  })
}

/** Lines in pieces of some size, because a write for each of millions takes long. */
function* chunksOf(lines: Iterable<string>): Generator<string> {
  let piece = ''
  for (const line of lines) {
    piece += `${line}\n`
    if (piece.length < 64 * 1024) continue
    yield piece
    piece = ''
  }
  if (piece) yield piece
}

/** What takes from the disk what nothing names any more in the backups, in the background, one repository at a time. */
export class Eraser {
  readonly #backups: Backups
  readonly #wasDeleted: (workspaceId: string) => boolean
  readonly #free: () => Promise<number | null>
  readonly #spare: number
  readonly #times: Times
  readonly #end = new AbortController()
  /** When a repository is tried again in which git could not tell what is needed. */
  readonly #later = new Map<string, number>()
  #timer: NodeJS.Timeout | null = null
  #working: Promise<void> = Promise.resolve()

  constructor({ backups, wasDeleted, free, spare = KEEP_LIMITS.spare, times }: Needs) {
    this.#backups = backups
    this.#wasDeleted = wasDeleted
    this.#free = free ?? (() => freeOn(backups.folder))
    this.#spare = spare
    this.#times = { ...TIMES, ...times }
    backups.useEraser((name) => {
      this.#later.delete(name)
      this.#soon(this.#times.afterMs)
    })
    this.#soon(this.#times.firstMs)
  }

  /** Looks for what is left, like what the disk had no room for, or what an engine that ended had not come to. */
  look(): Promise<void> {
    this.#working = this.#working.then(() => this.#all())
    void this.#working.then(() => {
      if (!this.#timer) this.#soon(this.#times.everyMs)
    })
    return this.#working
  }

  /** Ends it, at a point from which the next engine goes on. */
  async close(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer)
    this.#end.abort()
    await this.#working
  }

  /** Several tasks that are deleted one after another are one look. */
  #soon(ms: number): void {
    if (this.#end.signal.aborted) return
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.#timer = null
      void this.look()
    }, ms)
    this.#timer.unref()
  }

  async #all(): Promise<void> {
    for (const name of this.#backups.repositories()) {
      if (this.#end.signal.aborted) return
      const repository = this.#backups.folderOf(name)
      try {
        await this.#backups.forgetDeleted(name, this.#wasDeleted)
        if (!isUntidy(repository) || Date.now() < (this.#later.get(name) ?? 0)) continue
        await erase(repository, {
          alone: (work) => this.#backups.alone(name, work),
          free: this.#free,
          spare: this.#spare,
          signal: this.#end.signal,
        })
        this.#later.delete(name)
      } catch (error) {
        // Its project may have gone meanwhile, and its backups with it.
        if (this.#end.signal.aborted || !existsSync(repository)) continue
        this.#later.set(name, Date.now() + this.#times.againMs)
        console.error(`What deleted tasks left in ${repository} stays until Vecdo looks again`, error)
      }
    }
  }
}

interface Needs {
  backups: Backups
  /** Whether the user deleted this task, as the database has it. Not for one that it does not know. */
  wasDeleted: (workspaceId: string) => boolean
  free?: (() => Promise<number | null>) | undefined
  spare?: number | undefined
  times?: Partial<Times> | undefined
}

interface Times {
  /** After the engine has started, which has enough to do then. */
  firstMs: number
  /** After a task was deleted. */
  afterMs: number
  /** How often it looks for what is left. */
  everyMs: number
  /** After a repository in which git could not tell what is needed. */
  againMs: number
}

const TIMES: Times = { firstMs: 3 * 60_000, afterMs: 3_000, everyMs: 60 * 60_000, againMs: 24 * 60 * 60_000 }
