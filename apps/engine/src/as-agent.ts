import { execFile } from 'node:child_process'
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs'
import { copyFile, cp, lstat, readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { type Guard, NoGuard } from './guard.ts'

// The engine runs outside the data guard, as the user. So when an agent names a path and the engine reads or copies it
// with its own rights, into a place that agents read, the agent gets what the guard keeps from it, like the key of the
// engine in engine.json or the login of another account: the engine would be its deputy. What an agent names is
// therefore looked at and copied here, in the guard, where the system refuses what is closed to agents at the moment a
// file is opened: also behind a link, and also when a link is changed between a look at the path and the copy, which no
// check of the path in the engine can rule out. And what an agent wrote is read here only as a file itself, never
// through a link or from a pipe that it put in its place.

/** How a copy for an agent ended. */
export type Copied =
  | 'copied'
  /** Nothing is there, or what is there is no file, or no folder. */
  | 'missing'
  /** Larger than it may be. */
  | 'large'
  /** The guard keeps it from agents, like the key of the engine or the login of another account. */
  | 'closed'
  /** Anything else, like a guard that could not start. Never copied without the guard then. */
  | 'failed'

/** With what the scripts below end, for each way but the first. */
const ENDS = { 3: 'missing', 4: 'large', 5: 'closed' } as const

/** How the scripts end when the system refuses or does not find something. */
const ENDS_BY_ERROR =
  "const ends = (error) => process.exit(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 3 : error.code === 'EPERM' || error.code === 'EACCES' ? 5 : 1);"

/**
 * What Node runs in the guard to copy a file, from its first argument to its second, when it is a file of at most as
 * many bytes as its third says. It looks at the file itself, so that the engine does not touch what an agent named.
 */
const COPY_FILE = `const fs = require('node:fs'); const [from, to, most] = process.argv.slice(1); ${ENDS_BY_ERROR}
let kind; try { kind = fs.statSync(from) } catch (error) { ends(error) }
if (!kind.isFile()) process.exit(3);
if (kind.size > Number(most)) process.exit(4);
try { fs.copyFileSync(from, to) } catch (error) { ends(error) }`

/** The same for a folder, without its links and without `.git`, like `copyFolder` below. */
const COPY_FOLDER = `const fs = require('node:fs'), path = require('node:path'); const [from, to] = process.argv.slice(1); ${ENDS_BY_ERROR}
let kind; try { kind = fs.lstatSync(from) } catch (error) { ends(error) }
if (!kind.isDirectory()) process.exit(3);
try { fs.cpSync(from, to, { recursive: true, dereference: false, filter: (file) => path.basename(file) !== '.git' && !fs.lstatSync(file).isSymbolicLink() }) } catch (error) { ends(error) }`

/** Ends well when its two files have the same bytes, with 6 when they do not, and like the copies when one is closed. */
const SAME = `const fs = require('node:fs'); const [one, other] = process.argv.slice(1); ${ENDS_BY_ERROR}
let same; try { same = fs.readFileSync(one).equals(fs.readFileSync(other)) } catch (error) { ends(error) }
process.exit(same ? 0 : 6)`

/** How long a copy in the guard may take. */
const COPY_MS = 60_000

/** Copies a folder without links and without `.git`, so that nothing of it points elsewhere. */
export function copyFolder(source: string, target: string): Promise<void> {
  return cp(source, target, {
    recursive: true,
    dereference: false,
    filter: async (path) => basename(path) !== '.git' && !(await lstat(path)).isSymbolicLink(),
  })
}

/** A path of another computer, like `\\server\share`: looking at it would sign the user in to that server. */
export const isElsewhere = (path: string) => /^[\\/]{2}/.test(path.trim())

/**
 * Copies a file or a folder that an agent named to `to`, as the agent could read it itself: in the data guard, with only
 * `into` open for writing, the folder that `to` is in. A file is copied only up to `most` bytes. `from` and `to` are
 * whole paths. What was copied of a folder until it ended badly is left to the caller. The engine waits for it without
 * being held up.
 *
 * Only a computer without a guard copies without one: it runs agents only as the user, with Full access, and has nothing
 * to keep from them. That is the case when no guard is given, or when the guard says so itself (`NoGuard`). Whatever
 * else goes wrong while the guard is made, which an agent may have caused, copies nothing.
 */
export async function copyAsAgent(
  guard: Guard | null,
  kind: 'file' | 'folder',
  from: string,
  to: string,
  into: string,
  most = Number.MAX_SAFE_INTEGER,
): Promise<Copied> {
  // Not even looked at: see `isElsewhere`.
  if (isElsewhere(from)) return 'missing'
  let guarded: string[] | null = null
  try {
    const script = kind === 'file' ? COPY_FILE : COPY_FOLDER
    // After "--", so that no path is ever read as an option of Node.
    guarded = guard?.([process.execPath, '-e', script, '--', from, to, String(most)], [into]) ?? null
  } catch (error) {
    if (!(error instanceof NoGuard)) {
      console.error(`The data guard could not be made for a copy of ${from}, so nothing was copied`, error)
      return 'failed'
    }
  }
  return guarded ? copiedIn(guarded, from) : copiedHere(kind, from, to, most)
}

/** Runs the copy in the guard, and says how it ended. What the guard itself said when it failed goes to the log. */
function copiedIn([program = '', ...args]: string[], from: string): Promise<Copied> {
  return new Promise((done) => {
    execFile(program, args, { timeout: COPY_MS, windowsHide: true }, (error, _stdout, stderr) => {
      if (!error) return done('copied')
      const how = typeof error.code === 'number' ? ENDS[error.code as keyof typeof ENDS] : undefined
      if (!how) console.error(`The copy of ${from} in the data guard failed`, stderr.trim() || error.message)
      done(how ?? 'failed')
    })
  })
}

/** The same copy by the engine itself, on a computer without a guard. */
async function copiedHere(kind: 'file' | 'folder', from: string, to: string, most: number): Promise<Copied> {
  try {
    const found = await (kind === 'file' ? stat(from) : lstat(from))
    if (kind === 'file' ? !found.isFile() : !found.isDirectory()) return 'missing'
    if (kind === 'file' && found.size > most) return 'large'
    await (kind === 'file' ? copyFile(from, to) : copyFolder(from, to))
    return 'copied'
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'failed'
  }
}

/**
 * Whether two files have the same bytes, of which an agent named at least one: read as the agent could read them itself,
 * in the data guard, so that the engine does not even compare what is closed to agents. `false` also when one of them
 * cannot be read there, and when the guard cannot be made.
 */
export async function sameAsAgent(guard: Guard | null, one: string, other: string): Promise<boolean> {
  if (isElsewhere(one) || isElsewhere(other)) return false
  let guarded: string[] | null = null
  try {
    guarded = guard?.([process.execPath, '-e', SAME, '--', one, other], []) ?? null
  } catch (error) {
    if (!(error instanceof NoGuard)) return false
  }
  if (!guarded)
    return Promise.all([readFile(one), readFile(other)]).then(
      ([first, second]) => first.equals(second),
      () => false,
    )
  const [program = '', ...args] = guarded
  return new Promise((done) => {
    execFile(program, args, { timeout: COPY_MS, windowsHide: true }, (error) => done(!error))
  })
}

/**
 * The text of a file that an agent wrote, or may have put something else in the place of, for the engine to read
 * outside the guard: only of a file itself. `null` for what a link leads to, like the login of another account, for a
 * pipe, which would hold the engine up for good, and for what is not there. With `links`, what a link leads to counts,
 * like in a folder of the user's own, where files are often links.
 */
export function readFileItself(file: string, { links = false } = {}): string | null {
  let opened: number | null = null
  try {
    const before = links ? null : lstatSync(file, { bigint: true })
    if (before && !before.isFile()) return null
    // Without waiting for a pipe to be written to, and without following a link where the system can refuse that.
    const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (links ? 0 : (constants.O_NOFOLLOW ?? 0))
    opened = openSync(file, flags)
    const now = fstatSync(opened, { bigint: true })
    if (!now.isFile()) return null
    // Windows cannot refuse to follow a link: what was opened has to be what was looked at before.
    if (before && (now.ino !== before.ino || now.dev !== before.dev)) return null
    return readFileSync(opened, 'utf8')
  } catch {
    return null
  } finally {
    if (opened !== null) closeSync(opened)
  }
}
