import { accessSync, constants, type Dirent, readdirSync, type Stats, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { RequestError, type SharedFolder } from '@vecdo/protocol'
import { isSecretFile } from './attachments.ts'
import { isInside, realPath } from './platform.ts'

// What the user adds to a message by its place, and an agent reads where it is: a folder, as the owner chose on
// 2026-12-08, and since 2026-12-28 a file that is too large, or one too many, to come with the message. Nothing of it is
// copied. An agent gets no right by it, only where it is: what its guard closes stays closed there. So what no agent
// reads is refused here already, before Send, and the user hears why, and not later from an agent that cannot open it.

/** What is not counted: git, installed packages and what builds make, which an agent does not read. */
const LEFT_OUT = new Set(['.git', 'node_modules', '.next', '.turbo', '.cache', '.venv', '__pycache__', 'dist', 'build'])

/** Names that are never shown at its top. */
const HIDDEN = new Set(['.git', '.DS_Store'])

/** At most this many files are counted, so that a huge folder does not hold up the message. */
const MOST = 20_000

/** Of each folder of a message at least this many, when others of it took all of `MOST` already. */
const LEAST = 200

/** At most this many names of its top are shown in the chat. */
const SHOWN = 60

/**
 * Looks at the places of one message, one after the other. All of them together are counted about as far as one alone,
 * so that a hundred huge folders do not hold up the engine. `most`: another number only in tests.
 */
export function sharedWith(dataDir: string, most = MOST): (path: string) => SharedFolder {
  let left = most
  return (path) => {
    const shared = sharedAt(path, dataDir, Math.max(left, LEAST))
    left -= shared.files
    return shared
  }
}

function sharedAt(path: string, dataDir: string, most: number): SharedFolder {
  const given = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  if (!isAbsolute(given)) throw new RequestError('invalid', `Add a file or a folder with its whole path, not ${path}`)
  let there: Stats | undefined
  try {
    there = statSync(given, { throwIfNoEntry: false })
  } catch {
    throw new RequestError('invalid', closed(given))
  }
  if (!there) {
    const from = `${basename(given)} is not in ${dirname(given)} any more.`
    throw new RequestError('not_found', `${from} Add it again from where it is now.`)
  }
  // The agent gets the path in the middle of the words of the user, and could take what stands after a line break for
  // words of theirs, like in the name of a file that somebody sent them.
  if (/[\p{Cc}\u2028\u2029]/u.test(realPath(given))) {
    throw new RequestError('invalid', `${oneLine(given)} has a line break in its name. Give it another name first.`)
  }
  return there.isDirectory() ? folderAt(given, dataDir, most) : fileAt(given, there, dataDir)
}

const oneLine = (path: string) => basename(path).replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')

const closed = (path: string) => `This computer does not let Vecdo read ${basename(path)}`

/** Not the home folder or the whole disk, and not the data of Vecdo. */
function folderAt(given: string, dataDir: string, most: number): SharedFolder {
  const folder = realPath(given)
  if (folder === realPath(homedir()) || dirname(folder) === folder) {
    throw new RequestError('invalid', `Add the folder of the work, not ${folder} as a whole`)
  }
  const data = realPath(dataDir)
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
        if (files >= most) {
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

/**
 * Only a real file, by where a link leads, and nothing of it is read. Not one of Vecdo itself, but of the folders of its
 * tasks, like a video that an agent made there. Nor one with passwords, keys or tokens: to add it whole gives its content
 * to the agent, as the user decides, while at its place no agent reads it.
 */
function fileAt(given: string, there: Stats, dataDir: string): SharedFolder {
  const file = realPath(given)
  const name = basename(file)
  if (!there.isFile()) throw new RequestError('invalid', `${name} is no file that an agent can read`)
  const data = realPath(dataDir)
  if (isInside(data, file) && !isInside(join(data, 'workspaces'), file)) {
    throw new RequestError('invalid', `${name} is a file of Vecdo itself`)
  }
  if (isSecretFile(given)) {
    throw new RequestError(
      'invalid',
      `${name} can hold passwords or keys, so no agent reads it where it is. It can only come whole: up to 10 MB, in a message with fewer files.`,
    )
  }
  try {
    accessSync(file, constants.R_OK)
  } catch {
    throw new RequestError('invalid', closed(file))
  }
  return { path: file, name, file: true, files: 1, bytes: there.size, more: false, entries: [] }
}

/** The entries of a folder, none when it cannot be read. */
function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
}
