import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { Worker } from 'node:worker_threads'

// The engine runs outside the data guard, as the user. Where something in the guard can write or make new files, a link
// in the place of a file or of a folder would lead the engine to read or write any file of the computer, also one that
// the guard keeps from agents, like the key of the engine or the startup files of the shell: the engine would be their
// deputy, as the reviews of 2026-12-10 showed. So there the engine reads and writes only files themselves, never
// through a link, and only in folders that are where they should be.

/** The way from `root` to `path`, `null` when `path` is not `root` or inside it. */
function wayFrom(root: string, path: string): string[] | null {
  const way = relative(root, path)
  if (way === '..' || way.startsWith(`..${sep}`) || isAbsolute(way)) return null
  return way.split(sep).filter(Boolean)
}

/**
 * Whether `folder` is `root` or a folder inside it with no link on the way from `root`: each folder after `root` is a
 * folder itself, not a link to one. `root` is trusted as it is.
 */
export function isOwnFolder(folder: string, root: string): boolean {
  const way = wayFrom(root, folder)
  if (!way) return false
  let path = root
  for (const name of way) {
    path = join(path, name)
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return false // missing, a link or a file
  }
  return true
}

/**
 * Whether the folders from `root` to `folder` that are there are folders themselves, so that `makeOwnFolder` can make
 * the rest: no link and no file on the way.
 */
export function wayIsClear(folder: string, root: string): boolean {
  const way = wayFrom(root, folder)
  if (!way) return false
  let path = root
  for (const name of way) {
    path = join(path, name)
    const kind = lstatSync(path, { throwIfNoEntry: false })
    if (!kind) return true
    if (!kind.isDirectory()) return false
  }
  return true
}

/**
 * Makes the folders from `root` to `folder` one after another, never through a link. `false` when a link or a file is
 * in the way, which is left as it is. `heal`: in a folder of the engine, where nothing but the engine should be, a link
 * or a file in the way is removed first, without following it, and the log says so.
 */
export function makeOwnFolder(
  folder: string,
  root: string,
  { heal = false, mode = 0o700 }: { heal?: boolean; mode?: number } = {},
): boolean {
  const way = wayFrom(root, folder)
  if (!way) return false
  let path = root
  for (const name of way) {
    path = join(path, name)
    let kind = lstatSync(path, { throwIfNoEntry: false })
    if (kind && !kind.isDirectory() && heal) {
      const what = kind.isSymbolicLink() ? 'a link' : 'a file'
      console.error(
        `${path} was ${what}, where Vecdo keeps a folder of its own, so Vecdo removed it, not what it led to`,
      )
      rmSync(path, { force: true }) // a link itself, never what it leads to
      kind = undefined
    }
    if (!kind) {
      try {
        mkdirSync(path, { mode }) // not recursive: also refuses a link made in between
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false // else made in between: looked at below
      }
      kind = lstatSync(path, { throwIfNoEntry: false })
    }
    if (!kind?.isDirectory()) return false
  }
  return true
}

/**
 * macOS: an open that refuses a link anywhere on the way, not only at the end (O_NOFOLLOW_ANY), so that a folder that
 * is swapped for a link between the look at the folders and the open cannot lead it elsewhere. Other systems have none.
 */
const NO_LINK_ON_THE_WAY = process.platform === 'darwin' ? 0x20000000 : 0

/** `flags` that never follow a link at the end either. macOS refuses O_NOFOLLOW next to O_NOFOLLOW_ANY, which has it. */
const noLink = (flags: number) => (flags & NO_LINK_ON_THE_WAY ? flags : flags | (constants.O_NOFOLLOW ?? 0))

/**
 * `flags` of an open that refuses every link: at the end, and on macOS anywhere on the way, so only for a path as the
 * system finds it, like one under the real path of a folder that is trusted.
 */
export const refusingLinks = (flags: number) => noLink(flags | NO_LINK_ON_THE_WAY)

/**
 * `file` as the system finds it, when its folder is `root` or inside it with no link on the way: only the links of
 * `root` itself are resolved, which is trusted, so that an open with NO_LINK_ON_THE_WAY refuses every other link, also
 * one put there after this look. `null` when a link or something else than a folder is in the way.
 */
function ownPath(file: string, root: string): string | null {
  try {
    return isOwnFolder(dirname(file), root) ? join(realpathSync(root), relative(root, file)) : null
  } catch {
    return null // root is not there
  }
}

/** How much `readItself` and `readOwn` read at most, unless they are told: notes and settings are never as big. */
const READ_LIMIT = 16 * 1024 * 1024

/** What `readItself` takes: see there. */
type ReadOptions = { limit?: number; flags?: number; follow?: boolean; most?: number; last?: number }

/**
 * `file` opened for reading as `readItself` reads it, with its size when it was opened: `null` when it is no such file,
 * or bigger than `limit`. The caller closes it.
 */
function openItself(
  file: string,
  { limit = READ_LIMIT, flags = 0, follow = false }: ReadOptions,
): { fd: number; size: number } | null {
  let fd: number | null = null
  try {
    // Windows has no O_NOFOLLOW: there the look at the link comes first, and the file opened has to be the one looked
    // at. As big numbers, because the ids of files on NTFS have more digits than a Number keeps.
    const looked = (follow ? statSync : lstatSync)(file, { bigint: true })
    if (!looked.isFile()) return null
    const how = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | flags
    fd = openSync(file, follow ? how : noLink(how))
    const opened = fstatSync(fd, { bigint: true })
    const same = opened.isFile() && opened.ino === looked.ino && opened.dev === looked.dev
    if (!same || opened.size > BigInt(limit)) return null
    const open = { fd, size: Number(opened.size) }
    fd = null // the caller's now
    return open
  } catch {
    return null // not there, or not a file
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/**
 * The bytes of `file`: only of a regular file itself, never of what a link in its place leads to, and without waiting
 * for a writer, as a pipe in its place would make it. `null` when it is no such file, or bigger than `limit`. `follow`:
 * also of the file that a link in its place leads to, like settings of the user that are kept elsewhere. `most`: only
 * that many bytes of it, however big it is. `last`: only that many of its end, like of a log.
 */
export function readItself(file: string, options: ReadOptions = {}): Buffer | null {
  const open = openItself(file, options)
  if (!open) return null
  try {
    // As much as it had when it was opened, also when something keeps writing to it.
    const bytes = Buffer.alloc(Math.min(open.size, options.most ?? options.last ?? open.size))
    const from = options.last === undefined ? 0 : open.size - bytes.length
    let at = 0
    while (at < bytes.length) {
      const read = readSync(open.fd, bytes, at, bytes.length - at, from + at)
      if (read === 0) break
      at += read
    }
    return bytes.subarray(0, at)
  } catch {
    return null
  } finally {
    closeSync(open.fd)
  }
}

/**
 * The text of `file`, read as `readItself` does. `''` when it is no such file, and with `root`, when its folder is not
 * `root` or inside it with no link on the way, also one put there while it reads.
 */
export function readOwn(file: string, root?: string, limit = READ_LIMIT): string {
  return readOwnBytes(file, root, limit)?.toString('utf8') ?? ''
}

/** `file` opened as `readOwn` reads it. `null` when it is no such file. */
function openOwn(file: string, root?: string, limit = READ_LIMIT): { fd: number; size: number } | null {
  const path = root === undefined ? file : ownPath(file, root)
  if (path === null) return null
  return openItself(path, { limit, flags: root === undefined ? 0 : NO_LINK_ON_THE_WAY })
}

/** The bytes of `file`, read as `readOwn` reads it. `null` when it is no such file. */
function readOwnBytes(file: string, root?: string, limit = READ_LIMIT): Buffer | null {
  const path = root === undefined ? file : ownPath(file, root)
  if (path === null) return null
  return readItself(path, { limit, flags: root === undefined ? 0 : NO_LINK_ON_THE_WAY })
}

/** What `writeOwn` and `linkOwn` call right before the new one takes its place. */
type Writing = { ready?: (() => void) | undefined }

/**
 * Writes `text` into `file` in one step, so that nothing reads half of it: into a new file next to it, with a name of
 * its own and made only where nothing is (`wx`, which never writes through a link), then moved into the place of
 * `file`, which replaces a link there instead of writing through it. With `root`, only in a folder that is `root` or
 * inside it with no link on the way, also one put there while it writes; else it throws. `sync`: it is on the disk
 * before it takes its place, for what nothing else has, so that a power cut never leaves an empty file. `ready` is
 * called when the new file is whole, right before it takes its place: what it throws leaves the old one there.
 */
export function writeOwn(
  file: string,
  text: string | Buffer,
  { root, mode = 0o600, sync = false, ready }: Writing & { root?: string; mode?: number; sync?: boolean } = {},
): void {
  const bytes = typeof text === 'string' ? Buffer.from(text) : text
  writeOwnWith(file, { root, mode, ready }, (fd) => {
    writeAll(fd, bytes)
    if (sync) fsyncSync(fd)
    return true
  })
}

/**
 * A name of its own next to `path`, for what takes its place (`new`) or steps aside for it (`old`). Short, and without
 * the name of `path`, which may have as many letters as the disk takes already: 85 of Burmese are all on Linux.
 */
const beside = (path: string, as: 'new' | 'old') => join(dirname(path), `.${randomBytes(6).toString('hex')}.${as}`)

/**
 * `writeOwn` with what `write` writes into the new file, which it has open. When `write` says `false`, the new file is
 * removed and nothing moves into the place of `file`.
 */
function writeOwnWith(
  file: string,
  { root, mode = 0o600, ready }: Writing & { root?: string | undefined; mode?: number },
  write: (fd: number) => boolean,
): boolean {
  const path = root === undefined ? file : ownPath(file, root)
  if (path === null) throw new Error(`${dirname(file)} is not where it should be, so Vecdo does not write there`)
  const part = beside(path, 'new')
  try {
    if (!createOwnWith(part, mode, root === undefined ? 0 : NO_LINK_ON_THE_WAY, write)) {
      rmSync(part, { force: true })
      return false
    }
    ready?.()
    takePlace(part, path)
    return true
  } catch (error) {
    rmSync(part, { force: true })
    throw error
  }
}

/**
 * Makes a link at `file` that says `target`, as `writeOwn` writes a file: what is there stays until the new link is
 * made, also where this computer lets nobody make one, like a Windows without its Developer Mode.
 */
export function linkOwn(file: string, target: string, { root, ready }: Writing & { root: string }): void {
  const path = ownPath(file, root)
  if (path === null) throw new Error(`${dirname(file)} is not where it should be, so Vecdo does not write there`)
  const part = beside(path, 'new')
  try {
    symlinkSync(target, part)
    ready?.()
    takePlace(part, path)
  } catch (error) {
    rmSync(part, { force: true }) // the link itself, never what it leads to
    throw error
  }
}

/**
 * Moves the new file or link `from` into the place of `to`, which stays as it is when that fails. Windows moves nothing
 * over a link to a folder or a file that is only to read, so there these step aside first.
 */
function takePlace(from: string, to: string): void {
  const there = process.platform === 'win32' ? lstatSync(to, { throwIfNoEntry: false }) : undefined
  if (!there || there.isDirectory() || (there.isFile() && there.mode & 0o200)) {
    renameOver(from, to)
    return
  }
  const aside = insteadOf(to, () => renameInto(from, to))
  try {
    if (there.isFile()) chmodSync(aside, 0o600) // Windows removes no file that is only to read
    rmSync(aside, { force: true })
  } catch {
    // Something holds the old one: the new one is in its place all the same.
  }
}

/**
 * Does `make`, which puts something into the place of `path`, while what is there waits under a name next to it, which
 * `make` is told: that comes back when `make` fails. Returns that name, for the caller to remove what is there now. An
 * engine that ends in the middle leaves the old one there (`.old`), and what `writeOwn` had made of the new one
 * (`.new`), so never neither: nothing removes these later, as they are in a folder that may be the user's.
 */
export function insteadOf(path: string, make: (aside: string) => void): string {
  const aside = beside(path, 'old')
  renameOver(path, aside)
  try {
    make(aside)
  } catch (error) {
    try {
      renameInto(aside, path)
    } catch {
      throw new Error(`What was there could not come back, and is now at ${aside}`, { cause: error })
    }
    throw error
  }
  return aside
}

/** Writes all of `bytes` into the open file `fd`. */
function writeAll(fd: number, bytes: Buffer): true {
  for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at)
  return true
}

/**
 * Moves `from` into the place of `to`. Windows refuses it for a moment while something else has `to` or the new file
 * open, like a virus scanner that looks at every new file, so there it tries again for about a second.
 */
export function renameOver(from: string, to: string): void {
  moveWhile(from, to, () => true)
}

/**
 * Moves the folder `from` to `to`, where nothing is. Tried again like `renameOver`, but not when something has taken the
 * place meanwhile: Windows says the same of that, and a folder is not moved over another one however long it waits.
 */
export function renameInto(from: string, to: string): void {
  moveWhile(from, to, () => lstatSync(to, { throwIfNoEntry: false }) === undefined)
}

function moveWhile(from: string, to: string, again: () => boolean): void {
  for (let tries = 1; ; tries++) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      const busy = ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')
      if (process.platform !== 'win32' || !busy || tries === 10 || !again()) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * tries)
    }
  }
}

/**
 * Makes `file` as a new file with `text`, only where nothing is: never through a link or into a file that is there.
 * `mode` is set on the file itself, not through its name. `flags` are more for the open, like NO_LINK_ON_THE_WAY.
 */
export function createOwn(
  file: string,
  text: string | Buffer,
  mode = 0o600,
  flags = 0,
  beforeWrite?: () => void,
): void {
  const bytes = typeof text === 'string' ? Buffer.from(text) : text
  createOwnWith(file, mode, flags, (fd) => {
    beforeWrite?.()
    return writeAll(fd, bytes)
  })
}

/** `createOwn` with what `write` writes into the new file. `false` when `write` says so; the file is there all the same. */
function createOwnWith(file: string, mode: number, flags: number, write: (fd: number) => boolean): boolean {
  const fd = openSync(file, noLink(constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | flags), mode)
  try {
    if (!write(fd)) return false
    fchmodSync(fd, mode)
    return true
  } finally {
    closeSync(fd)
  }
}

/** How much of a file `copyOwn` has in memory at once. */
const COPY_PART = 1024 * 1024

/**
 * Copies `from`, read as `readOwn` reads it with `fromRoot`, to `to` as `writeOwn` writes it with `toRoot`: never from
 * or into what a link leads to, and never waiting for a pipe. A part at a time, so that a big file, like a sparse one
 * that an agent made just below `limit`, never has to fit in memory. `false` when `from` is no such file, or cannot be
 * read to its end.
 */
export function copyOwn(
  from: string,
  to: string,
  { limit, fromRoot, toRoot }: { limit?: number; fromRoot?: string; toRoot?: string } = {},
): boolean {
  const open = openOwn(from, fromRoot, limit)
  if (!open) return false
  try {
    return writeOwnWith(to, { root: toRoot }, (fd) => {
      const part = Buffer.alloc(Math.min(open.size, COPY_PART))
      for (let done = 0; done < open.size; ) {
        let read: number
        try {
          read = readSync(open.fd, part, 0, Math.min(part.length, open.size - done), null)
        } catch {
          return false
        }
        if (read === 0) break // shorter now than when it was opened
        writeAll(fd, part.subarray(0, read))
        done += read
      }
      return true
    })
  } finally {
    closeSync(open.fd)
  }
}

/**
 * Removes `folder` with all that is in it, and a link in its place as a link, never what it leads to. With the rmSync of
 * Node, which removes in the folders as it opened them: it never goes on in a folder that something swaps in for one in
 * it while it removes, as the rm of fs/promises would, which goes by the paths (the review of 2026-12-11: 20,000 files,
 * 3,000 races). A file can be held for a moment, like on Windows by the watch of a folder that is closing or by a virus
 * scanner, and a process that outlived its turn can still make one in it meanwhile, so it tries again for about five
 * seconds, waiting without stopping the engine. The rmSync runs in a thread of its own, so that the engine goes on
 * meanwhile, also while a task with a hundred thousand files of node_modules goes.
 *
 * `opens`: it opens folders of the engine's own user that are closed to writing before it tries again, as the packages of
 * Go are, from which nothing can be removed else. Only for what is Vecdo's own as a whole.
 */
export async function removeTree(folder: string, { opens = false }: { opens?: boolean } = {}): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      await removeInThread(folder, opens)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (!['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes(code) || tries === 10) throw error
      await new Promise((resolve) => setTimeout(resolve, 100 * tries))
    }
  }
}

/**
 * The rmSync of `removeTree`, in a worker thread, with the code of its error when it fails. `opens`: it gives the user of
 * the engine the right to write back in each folder that is theirs, by what it opened and not through a link, so that a
 * folder elsewhere keeps its rights, and not of files, which can have a second name elsewhere.
 */
const REMOVE_IN_THREAD = `
const { closeSync, constants, fchmodSync, fstatSync, openSync, readdirSync, realpathSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { parentPort, workerData } = require('node:worker_threads')
const { folder, opens } = workerData
const remove = () => rmSync(folder, { recursive: true, force: true })
const open = (path) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    const { mode, uid } = fstatSync(fd)
    if (realpathSync(path) !== path || uid !== process.getuid()) return
    if ((mode & 0o700) !== 0o700) fchmodSync(fd, (mode & 0o777) | 0o700)
  } finally {
    closeSync(fd)
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      open(join(path, entry.name))
    } catch {} // It stays closed, and what is in it with it.
  }
}
try {
  try {
    remove()
  } catch (error) {
    if (!opens || process.platform === 'win32' || !['EACCES', 'EPERM', 'ENOTEMPTY'].includes(error.code)) throw error
    try {
      open(realpathSync(folder))
    } catch {}
    remove()
  }
  parentPort.postMessage(null)
} catch (error) {
  parentPort.postMessage({ message: error.message, code: error.code })
}`

function removeInThread(folder: string, opens: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(REMOVE_IN_THREAD, { eval: true, workerData: { folder, opens } })
    worker.once('message', (failed: { message: string; code?: string } | null) =>
      failed ? reject(Object.assign(new Error(failed.message), { code: failed.code })) : resolve(),
    )
    worker.once('error', reject)
    // Only when it ended without saying how, like when it ran out of memory.
    worker.once('exit', (code) => reject(new Error(`Removing ${folder} ended with ${code}`)))
  })
}
