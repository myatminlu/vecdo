import { execFile, execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, lstatSync } from 'node:fs'
import { copyFile, readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Guard } from './guard.ts'

// The engine runs outside the data guard, as the user. So when an agent names a path and the engine reads or copies it
// with its own rights, into a place that agents read, the agent gets what the guard keeps from it, like the key of the
// engine in engine.json or the login of another account: the engine would be its deputy. What an agent names is
// therefore copied here, in the guard, where the system refuses what is closed to agents at the moment a file is opened:
// also behind a link, and also when a link is changed between a look at the path and the copy, which no check of the
// path in the engine can rule out.

/** What Node runs in the guard to copy a file: from its first argument to its second. */
const COPY_FILE = "require('node:fs').copyFileSync(process.argv[1], process.argv[2])"

/** The same for a folder, like `copyFolder` below. */
const COPY_FOLDER =
  "const fs = require('node:fs'), path = require('node:path'); fs.cpSync(process.argv[1], process.argv[2], { recursive: true, dereference: false, filter: (file) => path.basename(file) !== '.git' && !fs.lstatSync(file).isSymbolicLink() })"

/** Ends well when its two files have the same bytes. */
const SAME =
  "const fs = require('node:fs'); const [one, other] = process.argv.slice(1, 3).map((file) => fs.readFileSync(file)); process.exit(one.equals(other) ? 0 : 1)"

/** How long a copy in the guard may take. */
const COPY_MS = 60_000

/** Copies a folder without links and without `.git`, so that nothing of it points elsewhere. */
export function copyFolder(source: string, target: string): void {
  cpSync(source, target, {
    recursive: true,
    dereference: false,
    filter: (path) => basename(path) !== '.git' && !lstatSync(path).isSymbolicLink(),
  })
}

/**
 * Copies a file or a folder that an agent named to `to`, as the agent could read it itself: in the data guard, with only
 * `into` open for writing, the folder that `to` is in. `false` when it could not be copied there, like a file that is
 * closed to agents; what was copied of a folder until then is left to the caller. `from` and `to` are whole paths.
 *
 * A computer without a guard runs agents only as the user, with Full access, and has nothing to keep from them: there
 * the engine copies itself.
 */
export function copyAsAgent(
  guard: Guard | null,
  kind: 'file' | 'folder',
  from: string,
  to: string,
  into: string,
): boolean {
  const script = kind === 'file' ? COPY_FILE : COPY_FOLDER
  let guarded: string[] | null = null
  try {
    guarded = guard?.([process.execPath, '-e', script, from, to], [into]) ?? null
  } catch {} // this computer has no guard
  try {
    if (!guarded) {
      if (kind === 'file') copyFileSync(from, to)
      else copyFolder(from, to)
      return true
    }
    const [program = '', ...args] = guarded
    execFileSync(program, args, { stdio: 'ignore', timeout: COPY_MS })
    return true
  } catch {
    return false
  }
}

/** The command that runs a script of Node with these paths in the guard, `null` on a computer without one. */
function inGuard(guard: Guard | null, script: string, paths: string[], writable: string[]): string[] | null {
  try {
    return guard?.([process.execPath, '-e', script, ...paths], writable) ?? null
  } catch {
    return null // this computer has no guard
  }
}

/** Runs a command without holding the engine up, and says whether it ended well. */
const endsWell = ([program = '', ...args]: string[]): Promise<boolean> =>
  new Promise((done) => execFile(program, args, { timeout: COPY_MS }, (error) => done(!error)))

/**
 * Like `copyAsAgent` for a file, without holding the engine up while it is copied: for several files after each other,
 * like those that an agent hands over at the end of an answer.
 */
export function copyFileAsAgent(guard: Guard | null, from: string, to: string, into: string): Promise<boolean> {
  const guarded = inGuard(guard, COPY_FILE, [from, to], [into])
  if (guarded) return endsWell(guarded)
  return copyFile(from, to).then(
    () => true,
    () => false,
  )
}

/**
 * Whether two files have the same bytes, of which an agent named at least one: read as the agent could read them itself,
 * in the data guard, so that the engine does not even compare what is closed to agents. `false` also when one of them
 * cannot be read there.
 */
export function sameAsAgent(guard: Guard | null, one: string, other: string): Promise<boolean> {
  const guarded = inGuard(guard, SAME, [one, other], [])
  if (guarded) return endsWell(guarded)
  return Promise.all([readFile(one), readFile(other)]).then(
    ([first, second]) => first.equals(second),
    () => false,
  )
}
