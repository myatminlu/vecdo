import { createHash } from 'node:crypto'
import { type BigIntStats, constants } from 'node:fs'
import { chmod, lstat, mkdir, open, readdir, readlink, symlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { refusingLinks } from './own-files.ts'

// The files that the engine keeps before a command takes them away (`Backups.keep`), and puts back on Undo. The engine
// copies outside the data guard, as the user, from and into folders that an agent writes in: so it reads only files
// themselves, never what a link in their place leads to, never waits for a pipe, and looks again whether the folders
// it went through are still the ones it saw. What it read is what it proves: the copy is read once more and compared.

/** One file, folder or link of a tree. `path`: from the top, with `/`, and `''` for the top itself. */
export interface TreeEntry {
  path: string
  type: 'file' | 'folder' | 'link'
  /** The bytes of a file, 0 for the others. */
  size: number
  /** Its rights, as they are put back. */
  mode: number
  /** When a file was last changed, which tools go by. */
  changed: number
  /** The sha256 of a file, where a link leads, `''` for a folder. */
  hash: string
}

/** Why a tree is not kept, in words for the user. */
export class NotKept extends Error {}

/** How much of a tree is read at most. */
export interface TreeLimits {
  bytes: number
  entries: number
}

/** What a tree has, without reading its files: for what a backup would take. Throws `NotKept`. */
export async function lookAtTree(
  top: string,
  limits: TreeLimits,
): Promise<{ entries: number; folders: number; bytes: number }> {
  let entries = 0
  let folders = 0
  let bytes = 0
  const first = await lstat(top, { bigint: true })
  const walk = async (path: string, seen: BigIntStats): Promise<void> => {
    entries++
    if (entries > limits.entries) throw new NotKept(`it has more than ${limits.entries.toLocaleString('en')} files`)
    if (seen.dev !== first.dev) throw new NotKept('a part of it is on another disk')
    if (seen.isFile()) bytes += Number(seen.size)
    else if (seen.isDirectory()) {
      folders++
      for (const name of (await readdir(path)).sort()) await walk(join(path, name), await lstat(join(path, name), BIG))
    } else if (!seen.isSymbolicLink()) throw new NotKept('it holds something that is no file, folder or link')
    if (bytes > limits.bytes) throw new NotKept(tooBig(limits.bytes))
  }
  await walk(top, first)
  return { entries, folders, bytes }
}

const BIG = { bigint: true } as const

export const tooBig = (most: number) => `it is bigger than the ${Math.round(most / 1e8) / 10} GB that Vecdo keeps`

/** How much of a file is in memory at once. */
const PART = 1024 * 1024

/**
 * Copies the tree at `from` to `to`, where nothing is, and gives what it read, each file with its hash. `from` and `to`
 * as the system finds them, with no link on the way. `rights`: the entries whose rights and times the copy gets, like
 * those of a backup that is put back; else the copy is Vecdo's own, which only the user reads. Throws `NotKept` when
 * something is no file, folder or link, when it is too big, or when it changed while it was read.
 */
export async function copyTree(
  from: string,
  to: string,
  limits: TreeLimits,
  rights?: readonly TreeEntry[],
): Promise<TreeEntry[]> {
  const entries: TreeEntry[] = []
  const folders: { path: string; ino: bigint; dev: bigint }[] = []
  const given = new Map(rights?.map((entry) => [entry.path, entry]))
  let bytes = 0
  const first = await lstat(from, BIG)
  const walk = async (path: string, source: string, target: string, seen: BigIntStats): Promise<void> => {
    if (entries.length >= limits.entries) {
      throw new NotKept(`it has more than ${limits.entries.toLocaleString('en')} files`)
    }
    if (seen.dev !== first.dev) throw new NotKept('a part of it is on another disk')
    const entry = { path, size: 0, mode: Number(seen.mode) & 0o7777, changed: Number(seen.mtimeMs), hash: '' }
    if (seen.isSymbolicLink()) {
      const leads = await readlink(source)
      await symlink(leads, target)
      entries.push({ ...entry, type: 'link', hash: leads })
    } else if (seen.isDirectory()) {
      entries.push({ ...entry, type: 'folder' })
      folders.push({ path: source, ino: seen.ino, dev: seen.dev })
      await mkdir(target, { mode: 0o700 }) // not recursive: nothing is there
      for (const name of (await readdir(source)).sort()) {
        const next = join(source, name)
        await walk(path ? `${path}/${name}` : name, next, join(target, name), await lstat(next, BIG))
      }
    } else if (seen.isFile()) {
      const { size, hash } = await copyFile(source, target, seen, limits.bytes - bytes)
      bytes += size
      entries.push({ ...entry, type: 'file', size, hash })
    } else throw new NotKept('it holds something that is no file, folder or link')
  }
  await walk('', from, to, first)
  // A folder that was swapped for a link while its files were read would have led elsewhere: each is still itself.
  for (const { path, ino, dev } of folders) {
    const now = await lstat(path, BIG).catch(() => null)
    if (!now?.isDirectory() || now.ino !== ino || now.dev !== dev) throw new NotKept('it changed while Vecdo read it')
  }
  if (rights) {
    // The deepest first, so that a folder nobody may write in gets its files before its rights.
    for (const { path, type } of entries.toReversed()) {
      const was = given.get(path)
      if (!was || type === 'link') continue
      const target = path ? join(to, ...path.split('/')) : to
      await chmod(target, was.mode)
      if (type === 'file') await utimes(target, new Date(was.changed), new Date(was.changed))
    }
  }
  return entries
}

/** One file, read only as itself and without waiting for a pipe, into a new file. Gives what was read. */
async function copyFile(
  source: string,
  target: string,
  seen: BigIntStats,
  room: number,
): Promise<{ size: number; hash: string }> {
  const reading = await open(source, refusingLinks(constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))).catch(() => null)
  if (!reading) throw new NotKept('it changed while Vecdo read it')
  try {
    const opened = await reading.stat(BIG)
    if (!opened.isFile() || opened.ino !== seen.ino || opened.dev !== seen.dev) {
      throw new NotKept('it changed while Vecdo read it')
    }
    const writing = await open(target, refusingLinks(constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL), 0o600)
    try {
      const sha = createHash('sha256')
      const part = Buffer.alloc(PART)
      let size = 0
      for (;;) {
        const { bytesRead } = await reading.read(part, 0, PART, null)
        if (bytesRead === 0) break
        size += bytesRead
        if (size > room) throw new NotKept('it grew while Vecdo read it')
        const read = part.subarray(0, bytesRead)
        sha.update(read)
        for (let done = 0; done < bytesRead; ) done += (await writing.write(read, done, bytesRead - done)).bytesWritten
      }
      return { size, hash: sha.digest('hex') }
    } finally {
      await writing.close()
    }
  } finally {
    await reading.close()
  }
}

/** What a tree has now, each file read and hashed: of a copy, to prove it. As `copyTree` reads. */
export async function readTree(top: string, limits: TreeLimits): Promise<TreeEntry[]> {
  const entries: TreeEntry[] = []
  let bytes = 0
  const walk = async (path: string, source: string, seen: BigIntStats): Promise<void> => {
    if (entries.length >= limits.entries) throw new NotKept('it has more files than it had')
    const entry = { path, size: 0, mode: Number(seen.mode) & 0o7777, changed: Number(seen.mtimeMs), hash: '' }
    if (seen.isSymbolicLink()) entries.push({ ...entry, type: 'link', hash: await readlink(source) })
    else if (seen.isDirectory()) {
      entries.push({ ...entry, type: 'folder' })
      for (const name of (await readdir(source)).sort()) {
        const next = join(source, name)
        await walk(path ? `${path}/${name}` : name, next, await lstat(next, BIG))
      }
    } else if (seen.isFile()) {
      const reading = await open(source, refusingLinks(constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)))
      try {
        const sha = createHash('sha256')
        const part = Buffer.alloc(PART)
        let size = 0
        for (;;) {
          const { bytesRead } = await reading.read(part, 0, PART, null)
          if (bytesRead === 0) break
          size += bytesRead
          if (bytes + size > limits.bytes) throw new NotKept('it is bigger than it was')
          sha.update(part.subarray(0, bytesRead))
        }
        bytes += size
        entries.push({ ...entry, type: 'file', size, hash: sha.digest('hex') })
      } finally {
        await reading.close()
      }
    } else throw new NotKept('it holds something that is no file, folder or link')
  }
  await walk('', top, await lstat(top, BIG))
  return entries
}

/** Whether two trees have the same files, folders and links with the same bytes: the number, each size and each hash. */
export function sameTree(a: readonly TreeEntry[], b: readonly TreeEntry[]): boolean {
  if (a.length !== b.length) return false
  const other = new Map(b.map((entry) => [entry.path, entry]))
  return a.every(({ path, type, size, hash }) => {
    const same = other.get(path)
    return same !== undefined && same.type === type && same.size === size && same.hash === hash
  })
}

/** One number for a tree, which says the same as its list: for what is written down of a backup. */
export function digestOf(entries: readonly TreeEntry[]): string {
  const sha = createHash('sha256')
  for (const { path, type, size, hash } of entries) sha.update(`${type}\0${path}\0${size}\0${hash}\n`)
  return sha.digest('hex')
}
