import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { gitWith } from './backups.ts'
import { gitEnv, gitProgram, isWhereItShouldBe, unguardedGit } from './guard.ts'
import { readItself, removeTree, renameOver } from './own-files.ts'
import { isWindows } from './platform.ts'
import { execFile } from './processes.ts'
import { LEAVING } from './workspaces.ts'

const exec = promisify(execFile)

// Freeing what Vecdo's own repositories, the histories of folders without git and the backups, keep more than once, as
// the owner asked on 2026-12-27: without losing one object. `git gc --prune=now`, which this was before, also took
// what no branch names, and Undo needs that: the copy before the last turn, by which the next one sends only what is
// new, the files of a task that were never committed, and commits that only the log of a removed folder knew.
//
// Nothing is written anew. Upkeep that could not take its old packs away (`withoutUpkeep`) left whole packs whose
// objects are all in later ones too: in a history of 62 GB with 34 packs, 3 packs of 7 GB have everything. So it only
// takes away files of which every object is in a pack that stays, and needs no room, also on a full disk. A `git repack`
// would write those 7 GB once more, leave half a pack behind when it is cut off, and prove nothing before it deletes.

/** A repository in which less than this is there twice is left alone: proving what stays reads all of it. */
const WORTH = 1_000_000
/** What git was writing when it was killed goes when it is older than this. No git writes one file for so long. */
const LEFT_MS = 24 * 60 * 60_000
/** The longest list of a pack that is read, of about 18 million objects. A pack with a longer one stays as it is. */
const LIST_LIMIT = 512 * 1024 * 1024
/** What git calls a file that it has not finished, in the folders of the objects. */
export const UNFINISHED = /^(tmp_|\.tmp-|bitmap-ref-tips_)/
/** The list over several packs, which would lead git to packs that are gone. Git makes it again. */
export const OVER_PACKS = /^multi-pack-index/

/** What a repository keeps more than once. */
export interface Doubled {
  /** What goes, by its path in the folder of the objects, the list of a pack before the pack. */
  goes: string[]
  /** The lists of the packs that have all of it, by their path in the folder of the objects. */
  in: string[]
  /** What the disk gets back. */
  bytes: number
}

const NOTHING: Doubled = { goes: [], in: [], bytes: 0 }

/**
 * What a repository keeps more than once, by the lists of its packs, which are read and nothing else. Nothing when it is
 * too little to be worth it.
 */
export async function doubledIn(repository: string): Promise<Doubled> {
  const objects = join(repository, 'objects')
  const folder = join(objects, 'pack')
  if (!existsSync(folder) || !isWhereItShouldBe(folder)) return NOTHING
  const names = await readdir(folder)
  const packs = packsIn(folder, names)
  // The biggest first, so that what stays is small.
  const staying = new Set(packs)
  for (const pack of packs.toSorted((a, b) => b.size - a.size)) {
    staying.delete(pack)
    if (!everyIn(pack, [...staying])) staying.add(pack)
    await pause()
  }
  const needed = new Set<Pack>()
  const goes: string[] = []
  for (const pack of packs.filter((one) => !staying.has(one))) {
    // Each object once more, now against what really stays: also which packs have to be proven.
    for (let n = 0; n < pack.count; n++) needed.add(packWith(pack.names, pack.at(n), pack.length, staying))
    const own = names.filter((name) => name.startsWith(`${pack.name}.`))
    goes.push(...own.toSorted((a, b) => Number(b.endsWith('.idx')) - Number(a.endsWith('.idx'))).map(inPacks))
    await pause()
  }
  if (goes.length > 0) goes.unshift(...names.filter((name) => OVER_PACKS.test(name)).map(inPacks))
  for (const name of names) if (await isLeft(join(folder, name))) goes.push(inPacks(name))
  const stay = [...staying]
  for (const entry of await readdir(objects, { withFileTypes: true })) {
    if (await isLeft(join(objects, entry.name))) goes.push(entry.name)
    if (!entry.isDirectory() || !/^[0-9a-f]{2}$/.test(entry.name)) continue
    for (const file of await readdir(join(objects, entry.name))) {
      const path = join(entry.name, file)
      if (await isLeft(join(objects, path))) goes.push(path)
      if (!/^([0-9a-f]{38}|[0-9a-f]{62})$/.test(file)) continue
      const object = Buffer.from(entry.name + file, 'hex')
      const pack = stay.find((one) => one.has(object, 0, object.length))
      if (!pack) continue
      needed.add(pack)
      goes.push(path)
    }
  }
  let bytes = 0
  for (const path of goes) bytes += await onlyHere(join(objects, path))
  return bytes < WORTH ? NOTHING : { goes, in: [...needed].map(({ name }) => inPacks(`${name}.idx`)), bytes }
}

const inPacks = (name: string) => join('pack', name)

/** Lets the engine go on with other work in between. */
const pause = () => new Promise((resolve) => setImmediate(resolve))

/** Whether something is what a git that was killed left unfinished. */
export async function isLeft(path: string): Promise<boolean> {
  if (!UNFINISHED.test(basename(path))) return false
  const found = await lstat(path).catch(() => null)
  return found !== null && Date.now() - found.mtimeMs > LEFT_MS
}

/**
 * What the disk gets back when `path` goes. Nothing for a file that has another name too: the backups of a repository
 * begin as links to its packs (`git clone --local`), which take their room until the last name is gone.
 */
async function onlyHere(path: string): Promise<number> {
  const found = await lstat(path).catch(() => null)
  if (!found) return 0
  if (found.isDirectory()) {
    let bytes = 0
    for (const name of await readdir(path)) bytes += await onlyHere(join(path, name))
    return bytes
  }
  if (found.nlink > 1) return 0
  return isWindows ? found.size : found.blocks * 512
}

/** A pack by its list (`.idx`), in which the names of its objects stand in order. */
export class Pack {
  /** Like `pack-1f3c…`, without an ending. */
  readonly name: string
  readonly size: number
  readonly names: Buffer
  readonly count: number
  /** The bytes of a name: 20, or 32 with SHA-256. */
  readonly length: number

  constructor(name: string, size: number, names: Buffer, count: number, length: number) {
    this.name = name
    this.size = size
    this.names = names
    this.count = count
    this.length = length
  }

  /** Where the name of its object `n` begins in the list. */
  at(n: number): number {
    return LIST_HEAD + n * this.length
  }

  /** Whether it has the object whose name stands at `from` in `names`. */
  has(names: Buffer, from: number, length: number): boolean {
    if (length !== this.length) return false
    const first = names[from] ?? 0
    let low = first === 0 ? 0 : this.names.readUInt32BE(8 + (first - 1) * 4)
    let high = this.names.readUInt32BE(8 + first * 4)
    while (low < high) {
      const middle = (low + high) >>> 1
      const order = this.names.compare(names, from, from + length, this.at(middle), this.at(middle) + length)
      if (order === 0) return true
      if (order < 0) low = middle + 1
      else high = middle
    }
    return false
  }
}

/** What stands in a list before the names: four letters, the version, and how many names begin with up to each byte. */
const LIST_HEAD = 8 + 256 * 4

/**
 * The packs of a folder that count: not one that git is still fetching (`.keep`) or that leaves objects to a server
 * (`.promisor`), nor one whose list is not of the kind that git writes since 2007, or not whole.
 */
function packsIn(folder: string, names: string[]): Pack[] {
  const there = new Set(names)
  return names.flatMap((file) => {
    const name = basename(file, '.idx')
    if (there.has(`${name}.keep`) || there.has(`${name}.promisor`)) return []
    return packAt(folder, file) ?? []
  })
}

/** The pack of a list, `null` for what is no such list or not whole. */
export function packAt(folder: string, file: string): Pack | null {
  const name = /^(pack-(?:[0-9a-f]{40}|[0-9a-f]{64}))\.idx$/.exec(file)?.[1]
  if (!name) return null
  const pack = lstatSync(join(folder, `${name}.pack`), { throwIfNoEntry: false })
  const list = pack?.isFile() ? readItself(join(folder, file), { limit: LIST_LIMIT }) : null
  if (!pack || !list || list.length < LIST_HEAD || list.readUInt32BE(0) !== 0xff744f63) return null
  const length = name.length === 45 ? 20 : 32
  const count = list.readUInt32BE(LIST_HEAD - 4)
  for (let byte = 1; byte < 256; byte++) {
    if (list.readUInt32BE(8 + byte * 4) < list.readUInt32BE(4 + byte * 4)) return null
  }
  if (list.readUInt32BE(4) !== 2 || list.length < LIST_HEAD + count * (length + 8) + 2 * length) return null
  return new Pack(name, pack.size, list, count, length)
}

/** Whether others have every object of a pack. */
export function everyIn(pack: Pack, others: Pack[]): boolean {
  // The one that had the last object most likely has the next one too.
  let last = others[0]
  for (let n = 0; n < pack.count; n++) {
    if (last?.has(pack.names, pack.at(n), pack.length)) continue
    last = others.find((other) => other.has(pack.names, pack.at(n), pack.length))
    if (!last) return false
  }
  return true
}

function packWith(names: Buffer, from: number, length: number, packs: Set<Pack>): Pack {
  for (const pack of packs) if (pack.has(names, from, length)) return pack
  throw new Error('An object of a pack that would go is in no other pack')
}

/** Who uses a repository of Vecdo's own (`Workspaces.usersOf`). */
export interface Users {
  /** The tasks that work or wait for the user now, of which each may write in it. */
  working: () => string[]
  /** Runs `work` alone: the engine does nothing else in it meanwhile, and no turn begins that uses it. */
  alone: <T>(work: () => Promise<T>) => Promise<T>
}

/** What came of a repository: how much the disk got back, or why it is as it was, with the tasks that work. */
export type Freed = { freed: number } | { why: 'works' | 'held' | 'damaged' | 'failed'; tasks: string[] }

const stays = (why: 'held' | 'damaged' | 'failed'): Freed => ({ why, tasks: [] })

/**
 * Takes away what a repository keeps more than once. What stays is proven first, by git and to the last byte, because
 * then nothing else has it: `verify-pack` reads each object and makes the list of the pack anew from it, so that no list
 * can name an object that its pack does not have, also not one that an agent made. That takes a while and changes
 * nothing, so a task may begin meanwhile.
 *
 * The rest is quick, and only while no task uses the repository: it looks again, sets aside what goes, on the same disk,
 * and asks git for every object that was there before. Only when it has them all, what was set aside goes; else it comes
 * back. An engine that ends in between puts it back when it starts (`putAllBack`).
 */
export async function freeDoubled(repository: string, users: Users): Promise<Freed> {
  putBack(repository)
  const objects = join(repository, 'objects')
  const first = await doubledIn(repository)
  if (first.goes.length === 0) return { freed: 0 }
  const working = (): Freed | null => {
    const tasks = users.working()
    return tasks.length > 0 ? { why: 'works', tasks } : null
  }
  const busy = working()
  if (busy) return busy
  const proven = new Map<string, string>()
  for (const list of first.in) {
    const stamp = stampOf(objects, list)
    try {
      await exec(gitProgram(), [...unguardedGit(repository), 'verify-pack', join(objects, list)], { env: gitEnv() })
    } catch (error) {
      console.error(`${join(objects, list)} could not be verified, so nothing of ${repository} goes`, error)
      // Git says with its exit code that a pack is damaged, and a pack that went or changed meanwhile is another matter.
      const damaged = typeof (error as { code?: unknown }).code === 'number' && stampOf(objects, list) === stamp
      return stays(damaged ? 'damaged' : 'failed')
    }
    proven.set(list, stamp)
  }
  const aside = asideOf(repository)
  const gone = join(dirname(repository), `${LEAVING}${randomUUID()}`)
  const refused = await users.alone(async (): Promise<Freed | null> => {
    const began = working()
    if (began) return began
    try {
      // As it is now: a task may have worked meanwhile, or git has written its packs anew.
      const { goes, in: needed } = await doubledIn(repository)
      if (goes.length === 0) return { freed: 0 }
      if (needed.some((list) => proven.get(list) !== stampOf(objects, list))) return stays('failed')
      const all = await gitWith(repository, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname)'], '')
      for (const [n, path] of goes.entries()) {
        mkdirSync(dirname(join(aside, path)), { recursive: true, mode: 0o700 })
        renameOver(join(objects, path), join(aside, path))
        if (n % MOVES === 0) await pause()
      }
      // With its type, for which git opens the pack.
      const found = await gitWith(repository, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], all)
      if (!sameObjects(all, found)) throw new Error('Git does not find every object any more')
      renameOver(aside, gone)
      return null
    } catch (error) {
      putBack(repository)
      console.error(`Nothing of ${repository} went`, error)
      return stays(HELD.includes((error as NodeJS.ErrnoException).code ?? '') ? 'held' : 'failed')
    }
  })
  if (refused) return refused
  const freed = await onlyHere(gone)
  try {
    await removeTree(gone)
    return { freed }
  } catch (error) {
    // It goes when the engine starts again (`Workspaces.removeLeftovers`), and is not told as freed before.
    console.error(`${gone} could not be removed, Vecdo tries again when it starts`, error)
    return stays('held')
  }
}

/** After so many files that were moved, the engine goes on with other work for a moment. */
const MOVES = 200

/** What Windows says of a file that another program has open. */
const HELD = ['EPERM', 'EACCES', 'EBUSY']

/** Whether git found each object of `all`, which has a name in each line: none is missing, and none was left out. */
function sameObjects(all: string, found: string): boolean {
  const lines = (text: string) => text.split('\n').filter(Boolean)
  const names = lines(all)
  const answers = lines(found)
  return (
    names.length === answers.length &&
    names.every((name, n) => answers[n]?.startsWith(`${name} `) && !answers[n]?.endsWith(' missing'))
  )
}

/** What tells that a pack and its list are the very files that were proven. */
export function stampOf(objects: string, list: string): string {
  return [list, list.replace(/idx$/, 'pack')]
    .map((file) => {
      const found = lstatSync(join(objects, file), { bigint: true, throwIfNoEntry: false })
      return found ? [found.ino, found.size, found.mtimeNs, found.ctimeNs].join(':') : 'gone'
    })
    .join(' ')
}

/** Where what goes waits until git was asked: beside the repository, where no agent in the guard writes. */
const asideOf = (repository: string) => `${repository}.aside`

/**
 * Puts back what was set aside of a repository and not yet found to be needless, like when the engine ended in between:
 * the list of a pack after the pack, and the list over all packs last, so that git never looks for what is not there.
 * Each file by its own name and never what a link leads to. What git has made again meanwhile stays as it made it.
 */
export function putBack(repository: string): void {
  const aside = asideOf(repository)
  if (!lstatSync(aside, { throwIfNoEntry: false })?.isDirectory()) return
  try {
    const last = (path: string) => (OVER_PACKS.test(basename(path)) ? 2 : path.endsWith('.idx') ? 1 : 0)
    const paths = readdirSync(aside).flatMap((name) =>
      /^(pack|[0-9a-f]{2})$/.test(name) ? readdirSync(join(aside, name)).map((file) => join(name, file)) : [name],
    )
    for (const path of existsSync(repository) ? paths.toSorted((a, b) => last(a) - last(b)) : []) {
      const to = join(repository, 'objects', path)
      if (lstatSync(to, { throwIfNoEntry: false })) continue
      mkdirSync(dirname(to), { recursive: true })
      renameOver(join(aside, path), to)
    }
    rmSync(aside, { recursive: true, force: true })
  } catch (error) {
    console.error(`${aside} could not be put back, Vecdo tries again when it starts`, error)
  }
}

/** Puts back what an engine that ended in between had set aside of the repositories in these folders (`putBack`). */
export function putAllBack(...folders: string[]): void {
  for (const folder of folders.filter((path) => existsSync(path))) {
    for (const name of readdirSync(folder)) {
      if (name.endsWith('.git.aside')) putBack(join(folder, name.slice(0, -'.aside'.length)))
    }
  }
}
