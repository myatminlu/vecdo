import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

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

/**
 * The bytes of `file`: only of a regular file itself, never of what a link in its place leads to, and without waiting
 * for a writer, as a pipe in its place would make it. `null` when it is no such file, or bigger than `limit`. `follow`:
 * also of the file that a link in its place leads to, like settings of the user that are kept elsewhere.
 */
export function readItself(
  file: string,
  { limit = READ_LIMIT, flags = 0, follow = false }: { limit?: number; flags?: number; follow?: boolean } = {},
): Buffer | null {
  let fd: number | null = null
  try {
    // Windows has no O_NOFOLLOW: there the look at the link comes first, and the file opened has to be the one looked
    // at. As big numbers, because the ids of files on NTFS have more digits than a Number keeps.
    const looked = (follow ? statSync : lstatSync)(file, { bigint: true })
    if (!looked.isFile()) return null
    const how = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | flags
    fd = openSync(file, follow ? how : noLink(how))
    const opened = fstatSync(fd, { bigint: true })
    if (!opened.isFile() || opened.ino !== looked.ino || opened.dev !== looked.dev) return null
    if (opened.size > BigInt(limit)) return null
    // As much as it had when it was opened, also when something keeps writing to it.
    const bytes = Buffer.alloc(Number(opened.size))
    let at = 0
    while (at < bytes.length) {
      const read = readSync(fd, bytes, at, bytes.length - at, null)
      if (read === 0) break
      at += read
    }
    return bytes.subarray(0, at)
  } catch {
    return null // not there, or not a file
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/**
 * The text of `file`, read as `readItself` does. `''` when it is no such file, and with `root`, when its folder is not
 * `root` or inside it with no link on the way, also one put there while it reads.
 */
export function readOwn(file: string, root?: string, limit = READ_LIMIT): string {
  return readOwnBytes(file, root, limit)?.toString('utf8') ?? ''
}

/** The bytes of `file`, read as `readOwn` reads it. `null` when it is no such file. */
function readOwnBytes(file: string, root?: string, limit = READ_LIMIT): Buffer | null {
  const path = root === undefined ? file : ownPath(file, root)
  if (path === null) return null
  return readItself(path, { limit, flags: root === undefined ? 0 : NO_LINK_ON_THE_WAY })
}

/**
 * Writes `text` into `file` in one step, so that nothing reads half of it: into a new file next to it, with a name of
 * its own and made only where nothing is (`wx`, which never writes through a link), then moved into the place of
 * `file`, which replaces a link there instead of writing through it. With `root`, only in a folder that is `root` or
 * inside it with no link on the way, also one put there while it writes; else it throws.
 */
export function writeOwn(
  file: string,
  text: string | Buffer,
  { root, mode = 0o600 }: { root?: string; mode?: number } = {},
): void {
  const path = root === undefined ? file : ownPath(file, root)
  if (path === null) throw new Error(`${dirname(file)} is not where it should be, so Vecdo does not write there`)
  const part = `${path}.${randomBytes(6).toString('hex')}.new`
  try {
    createOwn(part, text, mode, root === undefined ? 0 : NO_LINK_ON_THE_WAY)
    renameOver(part, path)
  } catch (error) {
    rmSync(part, { force: true })
    throw error
  }
}

/**
 * Moves `from` into the place of `to`. Windows refuses it for a moment while something else has `to` or the new file
 * open, like a virus scanner that looks at every new file, so there it tries again for about a second.
 */
function renameOver(from: string, to: string): void {
  for (let tries = 1; ; tries++) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      const busy = ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')
      if (process.platform !== 'win32' || !busy || tries === 10) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * tries)
    }
  }
}

/**
 * Makes `file` as a new file with `text`, only where nothing is: never through a link or into a file that is there.
 * `mode` is set on the file itself, not through its name. `flags` are more for the open, like NO_LINK_ON_THE_WAY.
 */
export function createOwn(file: string, text: string | Buffer, mode = 0o600, flags = 0): void {
  const fd = openSync(file, noLink(constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | flags), mode)
  try {
    const bytes = typeof text === 'string' ? Buffer.from(text) : text
    for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at)
    fchmodSync(fd, mode)
  } finally {
    closeSync(fd)
  }
}

/**
 * Copies `from`, read as `readOwn` reads it with `fromRoot`, to `to` as `writeOwn` writes it with `toRoot`: never from
 * or into what a link leads to, and never waiting for a pipe. `false` when `from` is no such file.
 */
export function copyOwn(
  from: string,
  to: string,
  { limit, fromRoot, toRoot }: { limit?: number; fromRoot?: string; toRoot?: string } = {},
): boolean {
  const bytes = readOwnBytes(from, fromRoot, limit)
  if (!bytes) return false
  writeOwn(to, bytes, { root: toRoot })
  return true
}
