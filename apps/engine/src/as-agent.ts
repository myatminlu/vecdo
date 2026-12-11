import { execFile } from 'node:child_process'
import { constants, lstatSync, readdirSync } from 'node:fs'
import { chmod, copyFile, lstat, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { type Guard, NoGuard } from './guard.ts'
import { readItself } from './own-files.ts'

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

/**
 * How the scripts end when something is not there, or when the guard refuses it: that is EPERM. On macOS and Linux a
 * file that the user cannot read either is EACCES, which is no secret of Vecdo and ends like any other failure. Windows
 * has one error for both: Node is told EPERM for every refusal there, also for a file that its own rights keep from
 * the user, so in the guard that one ends as closed too. It is refused either way, and only the words to the user
 * differ: "agents may not read it" is true of it as well.
 */
const ENDS_BY_ERROR =
  "const ends = (error) => process.exit(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 3 : error.code === 'EPERM' ? 5 : 1);"

/**
 * What Node runs in the guard to copy a file, from its first argument to its second, when it is a file of at most as
 * many bytes as its third says. It looks at the file itself, so that the engine does not touch what an agent named: it
 * opens it once, and looks at and copies what it opened, never more than it may be, into a file that is not there yet.
 */
const COPY_FILE = `const fs = require('node:fs'); const [from, to] = process.argv.slice(1); const most = Number(process.argv[3]); ${ENDS_BY_ERROR}
let file; try { file = fs.openSync(from, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)) } catch (error) { ends(error) }
const kind = fs.fstatSync(file);
if (!kind.isFile()) process.exit(3);
if (kind.size > most) process.exit(4);
try {
  const copy = fs.openSync(to, 'wx', 0o600); const part = Buffer.allocUnsafe(1 << 20);
  for (let all = 0, some = fs.readSync(file, part); some > 0; some = fs.readSync(file, part)) { all += some; if (all > most) process.exit(4); fs.writeSync(copy, part, 0, some) }
} catch (error) { ends(error) }`

/**
 * The same for a folder, without its links and without `.git`. Every folder and file of the copy is made anew, by this
 * script itself: a folder that its owner changes, a file that its owner reads, and runs when the file of the agent ran.
 * So nothing of the copy is a link, whatever the agent puts in the place of its folder while it is copied; nothing is
 * written into what was put in the place of the copy before, like a link to a file of the user; and no folder of it
 * keeps the engine from removing the copy, like one of the agent that may not be changed. It takes at most as many files
 * and folders as its third argument says, and as many bytes as its fourth, and ends at once when there is more, before
 * the disk is full.
 */
const COPY_FOLDER = `const fs = require('node:fs'), path = require('node:path'); const [from, to] = process.argv.slice(1); ${ENDS_BY_ERROR}
const mostEntries = Number(process.argv[3]), mostBytes = Number(process.argv[4]); let entries = 0, bytes = 0;
const part = Buffer.allocUnsafe(1 << 20);
const itself = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0) | (fs.constants.O_NOFOLLOW || 0);
const copy = (source, target, top) => {
  const kind = fs.lstatSync(source);
  if (top && !kind.isDirectory()) process.exit(3);
  if (kind.isSymbolicLink()) return;
  if (!top && ++entries > mostEntries) process.exit(4);
  if (kind.isDirectory()) {
    fs.mkdirSync(target, 0o700);
    for (const name of fs.readdirSync(source)) if (name !== '.git') copy(path.join(source, name), path.join(target, name), false);
    return;
  }
  if (!kind.isFile()) process.exit(1);
  const file = fs.openSync(source, itself), opened = fs.fstatSync(file);
  if (!opened.isFile()) process.exit(1);
  const made = fs.openSync(target, 'wx', opened.mode & 0o100 ? 0o700 : 0o600);
  for (let some = fs.readSync(file, part); some > 0; some = fs.readSync(file, part)) { bytes += some; if (bytes > mostBytes) process.exit(4); fs.writeSync(made, part, 0, some) }
  fs.closeSync(made); fs.closeSync(file);
};
try { copy(from, to, true) } catch (error) { ends(error) }`

/**
 * What Node runs in the guard to look at paths that an agent named, without a copy: whether each is a file or a folder
 * that the guard lets agents read, how large a file is, and whether it has the bytes of a file that the chat keeps
 * already. Its first argument is how large a file may be to be compared; then a path and the file to compare it with,
 * or "-", for each. It opens a file once, without waiting for a pipe that was put in its place, and looks at what it
 * opened; it reads no more of it than its size says, and only when the two are as large. A folder is opened too: that
 * is where the guard refuses one. It writes what it saw as JSON, in the order of its arguments.
 */
const LOOK = `const fs = require('node:fs'); const [most, ...asked] = process.argv.slice(1);
const read = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0);
const real = (path) => { try { return fs.realpathSync(path) } catch { return path } };
const part = Buffer.allocUnsafe(1 << 16), other = Buffer.allocUnsafe(1 << 16);
const same = (file, size, like) => {
  if (size > Number(most)) return false;
  let kept;
  try {
    kept = fs.openSync(like, read); const it = fs.fstatSync(kept);
    if (!it.isFile() || it.size !== size) return false;
    for (let at = 0; at < size; ) {
      const some = fs.readSync(file, part, 0, Math.min(part.length, size - at), at);
      if (some === 0 || fs.readSync(kept, other, 0, some, at) !== some || part.compare(other, 0, some, 0, some) !== 0) return false;
      at += some;
    }
    return fs.fstatSync(file).size === size;
  } catch { return false } finally { if (kept !== undefined) fs.closeSync(kept) }
};
const look = (path, like) => {
  let file;
  try {
    if (fs.statSync(path).isDirectory()) { fs.opendirSync(path).closeSync(); return { kind: 'folder', real: real(path) } }
    file = fs.openSync(path, read); const it = fs.fstatSync(file);
    if (!it.isFile()) return { kind: 'missing' };
    return { kind: 'file', size: it.size, real: real(path), same: like !== '-' && same(file, it.size, like) };
  } catch (error) {
    return { kind: error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'missing' : error.code === 'EPERM' ? 'closed' : 'failed' };
  } finally { if (file !== undefined) fs.closeSync(file) }
};
const seen = []; for (let at = 0; at < asked.length; at += 2) seen.push(look(asked[at], asked[at + 1]));
process.stdout.write(JSON.stringify(seen))`

/** How long a copy may take. */
const COPY_MS = 60_000

/** How much a copy may hold at most. Without a number, as much as there is. */
export interface Most {
  /** The bytes of a file, or of all files of a folder. */
  bytes?: number
  /** The files and folders in a folder. */
  files?: number
}

const count = (most: number | undefined) => String(most ?? Number.MAX_SAFE_INTEGER)

/**
 * Copies a folder by the engine itself, outside the guard, like the copy in the guard does: without links and without
 * `.git`, so that nothing of it points elsewhere, into a folder that is not there yet, of which every folder and file is
 * new. It never writes into something that is there already, like a link that an agent put in the place of a file of
 * the copy, which would lead the engine to any file of the user. In a process of its own, so that the engine goes on
 * meanwhile.
 */
export async function copyFolder(source: string, target: string, most: Most = {}): Promise<Copied> {
  const script = [process.execPath, '-e', COPY_FOLDER, '--', source, target, count(most.files), count(most.bytes)]
  const how = await copiedIn(script, source)
  // Outside the guard nothing is closed to agents: what the system refuses there is a failure like any other.
  return how === 'closed' ? 'failed' : how
}

/** A path of another computer, like `\\server\share`: looking at it would sign the user in to that server. */
export const isElsewhere = (path: string) => /^[\\/]{2}/.test(path.trim())

/**
 * Copies a file or a folder that an agent named to `to`, as the agent could read it itself: in the data guard, with only
 * `into` open for writing, the folder that `to` is in. Only up to `most`: the bytes of a file, the files, folders and
 * bytes of a folder. `from` and `to` are whole paths. What was copied of a folder until it ended badly is left to the
 * caller. The engine waits for it without being held up.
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
  most: Most = {},
): Promise<Copied> {
  // Not even looked at: see `isElsewhere`.
  if (isElsewhere(from)) return 'missing'
  let guarded: string[] | null = null
  try {
    // After "--", so that no path is ever read as an option of Node.
    const command =
      kind === 'file'
        ? [process.execPath, '-e', COPY_FILE, '--', from, to, count(most.bytes)]
        : [process.execPath, '-e', COPY_FOLDER, '--', from, to, count(most.files), count(most.bytes)]
    guarded = guard?.(command, [into]) ?? null
  } catch (error) {
    if (!(error instanceof NoGuard)) {
      console.error(`The data guard could not be made for a copy of ${from}, so nothing was copied`, error)
      return 'failed'
    }
  }
  return guarded ? copiedIn(guarded, from) : copiedHere(kind, from, to, most)
}

/** Runs a copy, in the guard or not, and says how it ended. What the guard or Node said when it failed goes to the log. */
function copiedIn([program = '', ...args]: string[], from: string): Promise<Copied> {
  return new Promise((done) => {
    execFile(program, args, { timeout: COPY_MS, windowsHide: true }, (error, _stdout, stderr) => {
      if (!error) return done('copied')
      const how = typeof error.code === 'number' ? ENDS[error.code as keyof typeof ENDS] : undefined
      // What the guard or Node said, never the whole command with its long profile.
      if (!how)
        console.error(`The copy of ${from} failed`, stderr.trim() || `(${error.code ?? error.signal ?? 'no word why'})`)
      done(how ?? 'failed')
    })
  })
}

/** The same copy by the engine itself, on a computer without a guard. */
async function copiedHere(kind: 'file' | 'folder', from: string, to: string, most: Most): Promise<Copied> {
  if (kind === 'folder') return copyFolder(from, to, most)
  try {
    const found = await stat(from)
    if (!found.isFile()) return 'missing'
    if (found.size > (most.bytes ?? Number.MAX_SAFE_INTEGER)) return 'large'
    // Only a new file: never into what is there already.
    await copyFile(from, to, constants.COPYFILE_EXCL)
    return 'copied'
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'failed'
  }
}

/**
 * Removes a folder of the engine's own with all that is in it, also when something in it was made hard to remove: a
 * folder that may not be changed, which an agent can make and a copy of its folder once kept, or a file that is locked
 * (macOS). A link goes itself, never what it leads to. Says whether it is gone, and never fails: what only cleans up
 * must not keep the engine from starting, nor an answer from ending.
 */
export async function removeItself(path: string): Promise<boolean> {
  const gone = (retries: number) =>
    rm(path, { recursive: true, force: true, maxRetries: retries }).then(
      () => true,
      () => false,
    )
  if (await gone(0)) return true
  // What keeps it there: locks, which also keep a folder from being opened up, and folders that may not be changed.
  // Twice, for the locks in folders that could not be read before.
  await unlock(path)
  await openUp(path, { folders: 100_000 }).catch(() => {})
  await unlock(path)
  if (await gone(3)) return true
  console.error(`${path} could not be removed`)
  return false
}

/** Takes the locks of macOS from a folder and all in it, without following a link (`-P`). */
function unlock(path: string): Promise<void> {
  if (process.platform !== 'darwin') return Promise.resolve()
  return new Promise((done) => {
    execFile('/usr/bin/chflags', ['-R', '-P', 'nouchg,nouappnd', path], { timeout: COPY_MS }, () => done())
  })
}

/** Lets the user change a folder and the folders in it again. Each is looked at itself, never through a link. */
async function openUp(path: string, left: { folders: number }): Promise<void> {
  const kind = await lstat(path).catch(() => null)
  if (!kind?.isDirectory() || left.folders-- <= 0) return
  await chmod(path, 0o700)
  for (const name of await readdir(path)) await openUp(join(path, name), left).catch(() => {})
}

/** What is at a path that an agent named, as the agent could see it itself. */
export type Seen =
  /**
   * A file: how large it is, where it is once its links are followed, and whether it has the bytes of the file it was
   * compared with.
   */
  | { kind: 'file'; size: number; real: string; same: boolean }
  | { kind: 'folder'; real: string }
  /** Nothing is there, or something that is no file and no folder, like a pipe. */
  | { kind: 'missing' }
  /** The guard keeps it from agents, like the key of the engine or the login of another account. */
  | { kind: 'closed' }
  /**
   * It could not be looked at, like when the guard could not start, or on macOS and Linux a file that the user cannot
   * read either. On Windows such a file is closed in the guard, as for a copy (see `ENDS_BY_ERROR`).
   */
  | { kind: 'failed' }

/** A path to look at, and a file of the engine's own that it may have the bytes of. Both are whole paths. */
export interface Asked {
  path: string
  like?: string | null
}

/**
 * So many paths are looked at in one go, and so many letters of them and of the files that they are compared with: the
 * command line of Windows holds 32 767 letters, with the script and the guard, and a path that an agent names may have
 * 2 000.
 */
const LOOKED_AT_ONCE = 32
const LOOKED_LETTERS = 16_000

/**
 * Looks at paths that an agent named without touching them in the engine: in the data guard, as the agent could see
 * them itself, so that the engine does not even say whether something is there, how large it is or what it has in it,
 * when it is closed to agents. Files larger than `most` bytes are not compared. All of them in one process, in which no
 * pipe and no file without an end holds the engine up, and never longer than a copy may take.
 *
 * Only a computer without a guard looks without one, like it copies (see `copyAsAgent`), in a process of its own all
 * the same. Whatever else goes wrong while the guard is made looks at nothing.
 */
export async function lookAsAgent(guard: Guard | null, asked: Asked[], most: number): Promise<Seen[]> {
  const seen: Seen[] = []
  for (const some of inGoes(asked)) seen.push(...(await lookedAt(guard, some, most)))
  return seen
}

/** The paths in the goes in which they are looked at, in their order: each fits in one command line. */
function inGoes(asked: Asked[]): Asked[][] {
  const goes: Asked[][] = []
  let letters = 0
  for (const one of asked) {
    const more = one.path.length + (one.like?.length ?? 0)
    const go = goes.at(-1)
    if (go && go.length < LOOKED_AT_ONCE && letters + more <= LOOKED_LETTERS) {
      go.push(one)
      letters += more
    } else {
      goes.push([one])
      letters = more
    }
  }
  return goes
}

async function lookedAt(guard: Guard | null, asked: Asked[], most: number): Promise<Seen[]> {
  // Not even looked at: see `isElsewhere`.
  const here = asked.filter(({ path }) => !isElsewhere(path))
  if (here.length === 0) return asked.map(() => ({ kind: 'missing' }))
  const pairs = here.flatMap(({ path, like }) => [path, like && !isElsewhere(like) ? like : '-'])
  // After "--", so that no path is ever read as an option of Node.
  const command = [process.execPath, '-e', LOOK, '--', String(most), ...pairs]
  let guarded: string[] | null = null
  try {
    guarded = guard?.(command, []) ?? null
  } catch (error) {
    if (!(error instanceof NoGuard)) {
      console.error(
        'The data guard could not be made for a look at what an agent named, so nothing was looked at',
        error,
      )
      return asked.map(() => ({ kind: 'failed' }))
    }
  }
  const [program = '', ...args] = guarded ?? command
  const found = await new Promise<Seen[] | null>((done) => {
    execFile(program, args, { timeout: COPY_MS, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return done(seenIn(stdout, here.length))
      console.error(
        'The look at what an agent named failed',
        String(stderr).trim() || `(${error.code ?? error.signal ?? 'no word why'})`,
      )
      done(null)
    })
  })
  let next = 0
  return asked.map(({ path }): Seen => {
    if (isElsewhere(path)) return { kind: 'missing' }
    const one = found?.[next++] ?? { kind: 'failed' }
    // Outside the guard nothing is closed to agents: what the system refuses there is a failure like any other.
    return one.kind === 'closed' && !guarded ? { kind: 'failed' } : one
  })
}

/** What the look wrote, `null` when it is not what a look writes. */
function seenIn(written: string, count: number): Seen[] | null {
  let all: unknown
  try {
    all = JSON.parse(written)
  } catch {
    return null
  }
  if (!Array.isArray(all) || all.length !== count) return null
  const seen: Seen[] = []
  for (const one of all as Record<string, unknown>[]) {
    const { kind, size, real, same } = one ?? {}
    if (kind === 'missing' || kind === 'closed' || kind === 'failed') seen.push({ kind })
    else if (kind === 'folder' && typeof real === 'string') seen.push({ kind, real })
    else if (kind === 'file' && typeof real === 'string' && typeof size === 'number' && size >= 0)
      seen.push({ kind, size, real, same: same === true })
    else return null
  }
  return seen
}

/**
 * The text of a file that an agent wrote, or may have put something else in the place of, for the engine to read
 * outside the guard: only of a file itself, and at most `most` bytes of it. `null` for what a link leads to, like the
 * login of another account, for a pipe, which would hold the engine up for good, and for what is not there. With
 * `links`, what a link leads to counts, like in a folder of the user's own, where files are often links.
 */
export function readFileItself(file: string, { links = false, most = 1024 * 1024 } = {}): string | null {
  // As the engine reads its own files: one way of opening a file itself, also for what lies in a folder of the user.
  return readItself(file, { follow: links, limit: Number.MAX_SAFE_INTEGER, most })?.toString('utf8') ?? null
}

/**
 * Why a folder is not one that the engine reads and copies outside the guard, `null` when it is: a folder itself, with
 * nothing in it but folders and files, not more of them than `most` says. A link in it, or in its place, would lead the
 * engine to what an agent may not read, and a pipe would hold it up.
 */
export function notPlainFolder(folder: string, most: { files: number; bytes: number }): string | null {
  let entries = 0
  let bytes = 0
  const look = (path: string): string | null => {
    const kind = lstatSync(path, { throwIfNoEntry: false })
    if (!kind) return 'it is not there'
    if (kind.isSymbolicLink()) return 'it has a link'
    if (!kind.isFile() && !kind.isDirectory()) return 'it has something that is no file'
    // Folders count too: thousands of empty ones would hold the engine up as well.
    if (path !== folder && ++entries > most.files) return `it has more than ${most.files} files and folders`
    if (kind.isFile()) {
      bytes += kind.size
      return bytes > most.bytes ? 'it is too large' : null
    }
    for (const name of readdirSync(path)) {
      const why = look(join(path, name))
      if (why) return why
    }
    return null
  }
  try {
    return lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ? look(folder) : 'it is no folder'
  } catch {
    return 'it cannot be read'
  }
}
