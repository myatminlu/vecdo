import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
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
 * or a file in the way is removed first, without following it.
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
      rmSync(path, { force: true }) // a link itself, never what it leads to
      kind = undefined
    }
    if (!kind) {
      try {
        mkdirSync(path, { mode }) // not recursive: also refuses a link made in between
      } catch {
        return false
      }
      kind = lstatSync(path, { throwIfNoEntry: false })
    }
    if (!kind?.isDirectory()) return false
  }
  return true
}

/**
 * The text of `file`: only of a regular file itself, never of what a link in its place leads to, and without waiting
 * for a writer, as a pipe in its place would make it. `''` when it is no such file, and with `root`, when its folder is
 * not `root` or inside it with no link on the way.
 */
export function readOwn(file: string, root?: string): string {
  if (root !== undefined && !isOwnFolder(dirname(file), root)) return ''
  let fd: number | null = null
  try {
    // Windows has no O_NOFOLLOW: there the look at the link comes first, and the file opened has to be the one looked at.
    const looked = lstatSync(file)
    if (!looked.isFile()) return ''
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.ino !== looked.ino || opened.dev !== looked.dev) return ''
    return readFileSync(fd, 'utf8')
  } catch {
    return '' // not there, or not a file
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/**
 * Writes `text` into `file` in one step, so that nothing reads half of it: into a new file next to it, with a name of
 * its own and made only where nothing is (`wx`, which never writes through a link), then moved into the place of
 * `file`, which replaces a link there instead of writing through it. With `root`, only in a folder that is `root` or
 * inside it with no link on the way; else it throws.
 */
export function writeOwn(
  file: string,
  text: string | Buffer,
  { root, mode = 0o600 }: { root?: string; mode?: number } = {},
): void {
  if (root !== undefined && !isOwnFolder(dirname(file), root)) {
    throw new Error(`${dirname(file)} is not where it should be, so Vecdo does not write there`)
  }
  const part = `${file}.${randomBytes(6).toString('hex')}.new`
  try {
    createOwn(part, text, mode)
    renameSync(part, file)
  } catch (error) {
    rmSync(part, { force: true })
    throw error
  }
}

/**
 * Makes `file` as a new file with `text`, only where nothing is: never through a link or into a file that is there.
 * `mode` is set on the file itself, not through its name.
 */
export function createOwn(file: string, text: string | Buffer, mode = 0o600): void {
  const fd = openSync(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
    mode,
  )
  try {
    const bytes = typeof text === 'string' ? Buffer.from(text) : text
    for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at)
    fchmodSync(fd, mode)
  } finally {
    closeSync(fd)
  }
}
