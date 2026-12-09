import { type Dirent, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { RequestError, type SharedFolder } from '@vecdo/protocol'
import { realPath } from './platform.ts'

/** What is not counted: git, installed packages and what builds make, which an agent does not read. */
const LEFT_OUT = new Set(['.git', 'node_modules', '.next', '.turbo', '.cache', '.venv', '__pycache__', 'dist', 'build'])

/** Names that are never shown at its top. */
const HIDDEN = new Set(['.git', '.DS_Store'])

/** At most this many files are counted, so that a huge folder does not hold up the message. */
const MOST = 20_000

/** At most this many names of its top are shown in the chat. */
const SHOWN = 60

/**
 * A folder that the user adds to a message, as the owner chose on 2026-12-08: the agent reads it where it is, and
 * nothing of it is copied. Not the home folder or the whole disk, and not the data of Vecdo.
 */
export function sharedFolder(path: string, dataDir: string): SharedFolder {
  const given = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  if (!isAbsolute(given)) throw new RequestError('invalid', `Add a folder with its whole path, not ${path}`)
  if (!statSync(given, { throwIfNoEntry: false })?.isDirectory())
    throw new RequestError('not_found', `No folder ${path}`)
  const folder = realPath(given)
  if (folder === realPath(homedir()) || dirname(folder) === folder) {
    throw new RequestError('invalid', `Add the folder of the work, not ${folder} as a whole`)
  }
  const data = realPath(dataDir)
  const isInside = (parent: string, child: string) => `${child}${sep}`.startsWith(`${parent}${sep}`)
  if (isInside(data, folder) || isInside(folder, data)) {
    throw new RequestError('invalid', `${folder} holds the data of Vecdo`)
  }
  let files = 0
  let bytes = 0
  let more = false
  const waiting = [folder]
  while (waiting.length > 0 && !more) {
    const current = waiting.pop() as string
    for (const entry of entriesOf(current)) {
      if (LEFT_OUT.has(entry.name) || HIDDEN.has(entry.name) || entry.isSymbolicLink()) continue
      const path = join(current, entry.name)
      if (entry.isDirectory()) waiting.push(path)
      else if (entry.isFile()) {
        files += 1
        bytes += statSync(path, { throwIfNoEntry: false })?.size ?? 0
        if (files >= MOST) {
          more = true
          break
        }
      }
    }
  }
  const top = entriesOf(folder)
    .filter((entry) => !HIDDEN.has(entry.name) && (entry.isDirectory() || entry.isFile()))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .slice(0, SHOWN)
    .map((entry) => ({
      name: entry.name,
      folder: entry.isDirectory(),
      size: entry.isFile() ? (statSync(join(folder, entry.name), { throwIfNoEntry: false })?.size ?? 0) : null,
    }))
  return { path: folder, name: basename(folder), files, bytes, more, entries: top }
}

/** The entries of a folder, none when it cannot be read. */
function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
}
