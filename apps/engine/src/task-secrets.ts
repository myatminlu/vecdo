import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { isSignIn } from '@vecdo/protocol'
import { readFileItself, removeItself } from './as-agent.ts'

// The secrets of a task, as the owner decided on 2026-12-10: passwords, keys and tokens that the user or an agent gives
// it, like the login of a test server. Not the keys of accounts and MCP servers, which the keychain keeps (secrets.ts).
// Each value is a file of its own, readable by the user alone (600), in a folder of the task outside of every project
// and of git. The database, the chat and the backups never have a value, only its name and a note. In the data guard
// only the agent of the task can read its folder (`readable` of the turn), and the folder goes away with the task.
//
// The engine reads and writes these files outside the guard, as the user. So it never goes through a link here, and
// never waits for a pipe: with a link in the place of a file, it would write a value that an agent chose into any file
// of the user, like one that the shell runs, or read any file for an agent, like the key of the engine. The guard keeps
// the whole folder closed for writing (`keepClosed`), so nothing in it can put something in the place of a file of the
// engine. What got there another way is still never followed: a folder of secrets is a folder itself, a value is read
// only from a file itself, and it is written as a new file of a name of its own, which is then moved into its place.
// And the engine removes no folder that it did not make, nor what is where a folder of the secrets belongs, like a link
// or a file: those stay as they are, whosever they are, and no secret is kept there until they are moved away.

/** A secret without its value: what the chat, Storage and the terminal show. */
export interface SecretInfo {
  name: string
  note: string
  by: 'agent' | 'user'
  at: number
}

type About = Omit<SecretInfo, 'name'>

/** Why a secret was not kept, in words for the agent or the user. */
export class SecretRefused extends Error {}

const INDEX = '.secrets.json'
/** A password or a key, not a file: 64 KB is more than a private key needs. */
export const MOST_SECRET = 64 * 1024
/** As many secrets as a task can have: far more than one needs, and few enough to look through for each new one. */
export const MOST_SECRETS = 500
/** More than the names and notes of so many secrets take. */
const MOST_INDEX = 4 * 1024 * 1024
const NAME_LENGTH = 40
const NOTE_LENGTH = 200
const CHAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A file that is still being written, or was when the engine stopped: never a secret, whose name has no dot. */
const PART = /^\..+\.[0-9a-f]{16}\.new$/

/** A name of a secret: small letters, digits and dashes, like "test-admin". */
export function secretName(words: string): string {
  return words
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, NAME_LENGTH)
    .replace(/-+$/, '')
}

/** A name with a number, like password-2, which is a name too: never longer than one, however long `base` is. */
function numbered(base: string, n: number): string {
  const end = `-${n}`
  return `${base.slice(0, NAME_LENGTH - end.length).replace(/-+$/, '')}${end}`
}

/**
 * A note as it is kept: one line, not longer than a note, and without the colon or "=" at its end that led to the value
 * where it was written, like in "Staging DB:", after which the card goes on with who kept it.
 */
function noted(words: string): string {
  // The end is looked at only once it is short: before, a long run of colons would take a step for each pair of them.
  return words
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NOTE_LENGTH)
    .replace(/[\s:：=]+$/, '')
}

/** What is at a path itself, not what a link there leads to. `undefined` when nothing is, or it cannot be looked at. */
function itself(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}

/** Why no secret is kept where something that Vecdo did not make is in the place of a folder or a file of the secrets. */
function notVecdos(path: string, is: string, belongs: string): SecretRefused {
  return new SecretRefused(
    `${path} is ${is}, where Vecdo keeps ${belongs}. Vecdo does not go through it and does not remove it, so no secret is kept there until it is moved away.`,
  )
}

/**
 * Makes a folder of the secrets if it is not there: a folder itself, which only the user opens. A link or a file in its
 * place is not Vecdo's, which makes folders alone here: it is refused, never gone through, and never removed either,
 * since the engine did not make it and cannot know whose it is.
 */
function ownFolder(path: string): void {
  let kind = lstatSync(path, { throwIfNoEntry: false })
  if (!kind) {
    try {
      mkdirSync(path, { mode: 0o700 }) // not with its parents: that would take a link made in between for the folder
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error // else made in between: looked at below
    }
    kind = lstatSync(path, { throwIfNoEntry: false })
  }
  if (!kind?.isDirectory()) {
    throw notVecdos(
      path,
      kind?.isSymbolicLink() ? 'a link' : 'no folder',
      'the secrets of tasks in a folder of its own',
    )
  }
  // Windows has no such modes: there the folder of the user's data is theirs alone.
  if (process.platform === 'win32') return
  // On the folder that was opened, and only a folder itself: never on what a link put in its place leads to.
  const opened = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    if ((fstatSync(opened).mode & 0o777) !== 0o700) fchmodSync(opened, 0o700)
  } finally {
    closeSync(opened)
  }
}

/**
 * Moves `from` into the place of `to`. Windows refuses it for a moment while something else has one of them open, like a
 * virus scanner that looks at every new file, so there it tries again for about a second.
 */
function moveOver(from: string, to: string): void {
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
 * Writes a file of a folder of secrets, whole or not at all, which only the user reads: as a new file of a name of its
 * own, made only where nothing is, so never through a link or into a pipe, and then moved into its place. That replaces
 * what is there itself, also a link or a pipe, instead of writing through it. A folder there is not Vecdo's and is not
 * removed with all that is in it: the file is refused.
 */
function writeWhole(folder: string, name: string, text: string): void {
  const file = join(folder, name)
  if (itself(file)?.isDirectory()) throw notVecdos(file, 'a folder', 'a file of the secrets of a task')
  const part = join(folder, `.${name}.${randomBytes(8).toString('hex')}.new`)
  let opened: number | null = null
  try {
    const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)
    opened = openSync(part, flags, 0o600)
    const bytes = Buffer.from(text)
    for (let at = 0; at < bytes.length; ) at += writeSync(opened, bytes, at)
    fchmodSync(opened, 0o600)
    closeSync(opened)
    opened = null
    moveOver(part, file)
  } catch (error) {
    if (opened !== null) closeSync(opened)
    rmSync(part, { force: true })
    throw error
  }
}

export class TaskSecrets {
  readonly #root: string
  readonly #most: number

  /** `most`: as many secrets as a task can have. */
  constructor(root: string, { most = MOST_SECRETS }: { most?: number } = {}) {
    this.#root = root
    this.#most = most
  }

  /** The folder of all secrets, which nothing in the data guard reads but the folder of its own task, nor changes. */
  get root(): string {
    return this.#root
  }

  /**
   * Makes the folder of all secrets, when the engine starts: before anything runs in the guard, which keeps it closed
   * from then on. Never fails: without it no secret is kept, and everything else goes on.
   */
  prepare(): void {
    try {
      this.#makeRoot()
    } catch (error) {
      console.error('The folder for the secrets of tasks could not be made:', error)
    }
  }

  /** The folder of the secrets of a chat. */
  folderOf(chatId: string): string {
    if (!CHAT.test(chatId)) throw new SecretRefused('There is no such task')
    return join(this.#root, chatId.toLowerCase())
  }

  /**
   * The folder of the secrets of a chat, made now if it is not there, so that the guard of a turn can open it. `null`
   * when it cannot be made, like on a full disk: the turn goes on without secrets.
   */
  ensure(chatId: string): string | null {
    try {
      const folder = this.#make(chatId)
      // What the engine was writing when it stopped is half a secret at most.
      for (const name of readdirSync(folder)) {
        // A file that the engine made, never a folder of such a name with all that is in it.
        if (PART.test(name) && !itself(join(folder, name))?.isDirectory()) rmSync(join(folder, name), { force: true })
      }
      return folder
    } catch (error) {
      console.error('The folder for the secrets of a task could not be made:', error)
      return null
    }
  }

  /** The file with the value of a secret, which the agent of the task reads. */
  pathOf(chatId: string, name: string): string {
    return join(this.folderOf(chatId), name)
  }

  list(chatId: string): SecretInfo[] {
    const folder = this.#there(chatId)
    return [...this.#index(folder)]
      .filter(([name]) => folder !== null && this.#isFile(folder, name))
      .map(([name, about]) => ({ name, ...about }))
      .sort((a, b) => a.at - b.at)
  }

  /** The chats that have secrets. */
  chats(): string[] {
    if (!itself(this.#root)?.isDirectory()) return []
    try {
      return readdirSync(this.#root).filter((name) => CHAT.test(name) && this.list(name).length > 0)
    } catch {
      return []
    }
  }

  /** The value of a secret of a chat. `null` when there is none of this name. */
  read(chatId: string, name: string): string | null {
    const folder = this.#there(chatId)
    if (folder === null || !this.#index(folder).has(name)) return null
    return this.#value(folder, name)
  }

  /** The values of the secrets of a chat, for what must never hold one, like a diagnostics file. Never fails. */
  values(chatId: string): string[] {
    if (!CHAT.test(chatId)) return []
    const folder = this.#there(chatId)
    if (folder === null) return []
    return [...this.#index(folder).keys()].flatMap((name) => this.#value(folder, name) ?? [])
  }

  /**
   * Keeps a value and gives its name. The same value keeps the name it has. `replace`: a secret of this name gets the new
   * value, like a password that the agent made again; otherwise the name gets a number, like password-2. Never a sign-in
   * of Claude, ChatGPT or Google, which the app does not keep.
   */
  keep(
    chatId: string,
    secret: { name: string; value: string; note: string; by: 'agent' | 'user' },
    { replace = false }: { replace?: boolean } = {},
  ): { name: string; note: string; added: boolean } {
    // As it is written and read again: half a character of two has no bytes of its own.
    const value = secret.value.toWellFormed()
    if (!value.trim()) throw new SecretRefused('The secret is empty')
    if (Buffer.byteLength(value) > MOST_SECRET) throw new SecretRefused('A secret can have at most 64 KB')
    if (isSignIn(value.trim())) {
      throw new SecretRefused(
        'This is the sign-in of Claude, ChatGPT or Google, which Vecdo never keeps. Sign in with the CLI of the account.',
      )
    }
    const base = secretName(secret.name) || 'secret'
    // Before anything is made: a chat that is none has no folder.
    this.folderOf(chatId)
    try {
      return this.#keep(chatId, base, value, secret, replace)
    } catch (error) {
      if (error instanceof SecretRefused) throw error
      // Why, for the log, which never has the value: the system names the file alone.
      console.error('A secret could not be written:', error)
      throw new SecretRefused('Vecdo could not write the file of the secret on this computer, so it is not kept')
    }
  }

  #keep(
    chatId: string,
    base: string,
    value: string,
    secret: { note: string; by: 'agent' | 'user' },
    replace: boolean,
  ): { name: string; note: string; added: boolean } {
    const folder = this.#make(chatId)
    const index = this.#index(folder)
    // Those whose file is gone, like one that the user deleted in Finder, are forgotten with the next one kept.
    for (const name of [...index.keys()]) if (!this.#isFile(folder, name)) index.delete(name)
    for (const [name, about] of index) {
      if (this.#value(folder, name) === value) return { name, note: about.note, added: false }
    }
    let name = base
    // A name is taken by its secret, and by anything else that is there, which is never written over for another value.
    const taken = (other: string) => index.has(other) || itself(join(folder, other)) !== undefined
    if (!replace) for (let n = 2; taken(name); n++) name = numbered(base, n)
    if (!index.has(name) && index.size >= this.#most) {
      throw new SecretRefused(
        `A task can have at most ${this.#most} secrets, and this one has as many. Remove one that is no longer needed.`,
      )
    }
    writeWhole(folder, name, value)
    const note = noted(secret.note)
    const was = index.has(name)
    // Last among the names, so that the list has it last also when another was kept in the same millisecond.
    index.delete(name)
    index.set(name, { note, by: secret.by, at: Date.now() })
    try {
      this.#write(folder, index)
    } catch (error) {
      // Without its name it would be a file that nothing shows: a new one goes again.
      if (!was) rmSync(join(folder, name), { force: true })
      throw error
    }
    return { name, note, added: true }
  }

  remove(chatId: string, name: string): boolean {
    const folder = this.#there(chatId)
    if (folder === null) return false
    const index = this.#index(folder)
    if (!index.has(name)) return false
    // Itself, also when it is a link: never what it leads to, nor a folder that is in its place with all that is in it.
    if (!itself(join(folder, name))?.isDirectory()) rmSync(join(folder, name), { force: true })
    index.delete(name)
    this.#write(folder, index)
    return true
  }

  /** Removes all secrets of a task that is deleted. A link in the place of its folder goes itself. Never fails. */
  forget(chatId: string): void {
    if (!CHAT.test(chatId)) return
    const folder = this.folderOf(chatId)
    try {
      rmSync(folder, { recursive: true, force: true })
    } catch {
      // What was made hard to remove, like a file that is locked: the secrets still go with their task.
      void removeItself(folder)
    }
  }

  #makeRoot(): void {
    // Its parent is the data folder of the engine, which is trusted as it is.
    if (!itself(this.#root)) mkdirSync(dirname(this.#root), { recursive: true, mode: 0o700 })
    ownFolder(this.#root)
  }

  /** The folder of a chat, made now if it is not there, with the folder of all secrets: both folders themselves. */
  #make(chatId: string): string {
    const folder = this.folderOf(chatId)
    this.#makeRoot()
    ownFolder(folder)
    return folder
  }

  /** The folder of a chat when it is there as a folder itself, in the folder of all secrets itself. Nothing is made. */
  #there(chatId: string): string | null {
    const folder = this.folderOf(chatId)
    return itself(this.#root)?.isDirectory() && itself(folder)?.isDirectory() ? folder : null
  }

  /** Whether a secret has its file: a file itself, not a link to one. */
  #isFile(folder: string, name: string): boolean {
    return itself(join(folder, name))?.isFile() ?? false
  }

  /** The value in a file of a folder of secrets: only of a file itself, never through a link or from a pipe. */
  #value(folder: string, name: string): string | null {
    const text = readFileItself(join(folder, name), { most: MOST_SECRET + 4 })
    return text === null || Buffer.byteLength(text) > MOST_SECRET ? null : text
  }

  /** The names and notes of the secrets of a folder, as it says itself: only what a secret can have. */
  #index(folder: string | null): Map<string, About> {
    const index = new Map<string, About>()
    if (folder === null) return index
    try {
      const kept: unknown = JSON.parse(readFileItself(join(folder, INDEX), { most: MOST_INDEX }) ?? '')
      if (typeof kept !== 'object' || kept === null) return index
      for (const [name, about] of Object.entries(kept as Record<string, Partial<About> | null>)) {
        if (!name || secretName(name) !== name || typeof about !== 'object' || about === null) continue
        if (typeof about.at !== 'number' || !Number.isFinite(about.at)) continue
        index.set(name, {
          note: typeof about.note === 'string' ? about.note.slice(0, NOTE_LENGTH) : '',
          by: about.by === 'user' ? 'user' : 'agent',
          at: about.at,
        })
      }
    } catch {
      // No secrets yet, or not what Vecdo wrote.
    }
    return index
  }

  #write(folder: string, index: Map<string, About>): void {
    writeWhole(folder, INDEX, JSON.stringify(Object.fromEntries(index), null, 2))
  }
}
