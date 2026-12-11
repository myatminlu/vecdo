import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { isSignIn, KnownValues } from '@vecdo/protocol'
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
//
// The engine remembers the values of a chat once it has read them (`#remember`), so that a new one is not compared with
// every file again, and so that the chat can hide a value wherever an agent writes it again (`known`). What it remembers
// is compared with the folder, by what each file is and when it changed, before every secret that is kept and at most
// once a second otherwise.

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
/** The values of so many chats are remembered at once, those that were asked for last. */
const MOST_REMEMBERED = 32
/** And of so many letters together, so that tasks with many long secrets never fill the memory of the engine. */
const MOST_REMEMBERED_LENGTH = 4_000_000
/** For so long what is remembered of a chat counts without a look at its folder. */
const REMEMBERED_MS = 1_000

/** What the engine remembers of the secrets of a chat, as its folder had them when it last looked. */
interface Remembered {
  /** What the list of the secrets and each of their files was: which file, how long and changed when. */
  listed: string
  looks: Map<string, string>
  index: Map<string, About>
  values: Map<string, string>
  /** The name that has a value: the first that was kept with it. */
  names: Map<string, string>
  /** Made when it is asked for, and again only when something changed. */
  known: KnownValues | null
  /** How long the values are together. */
  length: number
  checked: number
}

const NO_VALUES = new KnownValues([])

/** What is at a path, to see whether it changed since: `-` when nothing is there. */
function lookOf(path: string): string {
  const at = itself(path)
  if (!at) return '-'
  return `${at.ino}:${at.size}:${at.mtimeMs}:${at.isFile() ? 'file' : 'other'}`
}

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
    // On the disk before it takes its place: a power cut leaves the secret that was there, or this one, never an empty one.
    fsyncSync(opened)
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
  readonly #remembered = new Map<string, Remembered>()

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
      const index = this.#index(folder)
      if (this.#takeIn(folder, index)) {
        this.#write(folder, index)
        this.#remembered.delete(chatId)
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
    try {
      return [...this.#remember(chatId, true).values.values()]
    } catch {
      return []
    }
  }

  /**
   * The values that a chat has as secrets, to hide one wherever an agent writes it again, under the name it has. As the
   * folder had them at most a second ago, and at once what the engine kept itself. Never fails.
   */
  known(chatId: string): KnownValues {
    if (!CHAT.test(chatId)) return NO_VALUES
    try {
      const remembered = this.#remember(chatId)
      remembered.known ??= new KnownValues([...remembered.values].map(([name, value]) => ({ name, value })))
      return remembered.known
    } catch {
      return NO_VALUES
    }
  }

  /** The name that a value has as a secret of a chat already, or `null`. Never fails. */
  nameOf(chatId: string, value: string): string | null {
    if (!CHAT.test(chatId)) return null
    try {
      return this.#remember(chatId).names.get(value.toWellFormed()) ?? null
    } catch {
      return null
    }
  }

  /**
   * Keeps a value and gives its name. The same value keeps the name it has. `replace`: a secret of this name gets the new
   * value, like a password that the agent made again, but only one that the same side kept: a secret that the user gave
   * is never written over by an agent, nor one of the agent by the user, since nothing else has its value. Then, and
   * without `replace`, the name gets a number, like password-2. Never a sign-in of Claude, ChatGPT or Google, nor a
   * value that has one in it, which the app does not keep.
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
    if (isSignIn(value)) {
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
    let tidied = false
    for (const name of [...index.keys()]) if (!this.#isFile(folder, name)) tidied = index.delete(name) || tidied
    // And a value without its name, like one that was written when the engine stopped, has it again.
    if (this.#takeIn(folder, index) || tidied) this.#write(folder, index)
    const remembered = this.#remember(chatId, true)
    const same = remembered.names.get(value)
    const about = same === undefined ? undefined : index.get(same)
    if (same !== undefined && about) return { name: same, note: about.note, added: false }
    let name = base
    // A name is taken by its secret, and by anything else that is there, which is never written over for another value.
    const taken = (other: string) => index.has(other) || itself(join(folder, other)) !== undefined
    // But with `replace` the secret of this name gets the new value, when the same side kept it. A secret of the other
    // side keeps its value: that of the user is never gone because an agent chose the same name.
    const own = (other: string) => replace && (index.get(other)?.by ?? secret.by) === secret.by
    for (let n = 2; taken(name) && !own(name); n++) name = numbered(base, n)
    if (!index.has(name) && index.size >= this.#most) {
      throw new SecretRefused(
        `A task can have at most ${this.#most} secrets, and this one has as many. The user can remove one that is no longer needed with "vecdo secret rm <task> <name>" in a terminal.`,
      )
    }
    writeWhole(folder, name, value)
    // A note says what the secret is for, and never has its value, nor another one of the task.
    const exact = value.trim()
    const words = exact.length >= 4 ? secret.note.split(exact).join('…') : secret.note
    const note = noted(new KnownValues([{ name, value }]).hide(this.known(chatId).hide(words)))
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
    this.#remember(chatId, true)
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
    this.#remembered.delete(chatId)
    return true
  }

  /** Removes all secrets of a task that is deleted. A link in the place of its folder goes itself. Never fails. */
  forget(chatId: string): void {
    if (!CHAT.test(chatId)) return
    this.#remembered.delete(chatId)
    // Only in the folder of all secrets itself: through a link in its place, a folder of someone else would go.
    if (!itself(this.#root)?.isDirectory()) return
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

  /**
   * What the engine remembers of the secrets of a chat, as its folder has them now. `sure`: looked at now; otherwise what
   * it saw less than a second ago counts. Only the values of files that changed since are read again.
   */
  #remember(chatId: string, sure = false): Remembered {
    const before = this.#remembered.get(chatId)
    const now = Date.now()
    if (before && !sure && now - before.checked < REMEMBERED_MS) return before
    const folder = this.#there(chatId)
    const listed = folder === null ? '-' : lookOf(join(folder, INDEX))
    const index = before && before.listed === listed ? before.index : this.#index(folder)
    const looks = new Map<string, string>()
    const values = new Map<string, string>()
    const names = new Map<string, string>()
    // What is new since the last look, and whether anything that was there changed or went.
    const added: { name: string; value: string }[] = []
    let same = before !== undefined
    for (const name of index.keys()) {
      const look = folder === null ? '-' : lookOf(join(folder, name))
      looks.set(name, look)
      const was = before?.looks.get(name)
      let value = was === look ? before?.values.get(name) : undefined
      if (was !== look) {
        if (was !== undefined) same = false
        value = look.endsWith(':file') && folder ? (this.#value(folder, name) ?? undefined) : undefined
        if (value !== undefined) added.push({ name, value })
      }
      if (value === undefined) continue
      values.set(name, value)
      if (!names.has(value)) names.set(value, name)
    }
    for (const name of before?.looks.keys() ?? []) same &&= looks.has(name)
    // With only new ones, those are added to what is known; anything else makes it anew when it is asked for.
    const known = same ? (before?.known ?? null) : null
    for (const secret of known ? added : []) known?.add(secret)
    let length = 0
    for (const value of values.values()) length += value.length
    const remembered: Remembered = { listed, looks, index, values, names, known, length, checked: now }
    // The last one asked for is the last one to go, and it stays however long its values are.
    this.#remembered.delete(chatId)
    this.#remembered.set(chatId, remembered)
    let all = 0
    for (const each of this.#remembered.values()) all += each.length
    for (const [oldest, { length: gone }] of this.#remembered) {
      if (oldest === chatId || (this.#remembered.size <= MOST_REMEMBERED && all <= MOST_REMEMBERED_LENGTH)) break
      this.#remembered.delete(oldest)
      all -= gone
    }
    return remembered
  }

  /**
   * Gives a value without a name its name again: a file of a secret that the list does not have, like one that was
   * written when the engine stopped before its name was. Its name is taken anyway, and nothing else would show or remove
   * it. Only files themselves with the name of a secret; nothing in the guard can make one here. As one of the user, so
   * that no agent writes over it by its name. Whether any was found.
   */
  #takeIn(folder: string, index: Map<string, About>): boolean {
    let found = false
    for (const name of readdirSync(folder)) {
      if (index.has(name) || name === INDEX || PART.test(name) || secretName(name) !== name) continue
      const file = itself(join(folder, name))
      if (!file?.isFile() || file.size > MOST_SECRET || index.size >= this.#most) continue
      index.set(name, { note: '', by: 'user', at: Math.round(file.mtimeMs) })
      found = true
    }
    return found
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
