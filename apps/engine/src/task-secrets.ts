import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isSignIn } from './chat-secrets.ts'

// The secrets of a task, as the owner decided on 2026-12-10: passwords, keys and tokens that the user or an agent gives
// it, like the login of a test server. Not the keys of accounts and MCP servers, which the keychain keeps (secrets.ts).
// Each value is a file of its own, readable by the user alone (600), in a folder of the task outside of every project
// and of git. The database, the chat and the backups never have a value, only its name and a note. In the data guard
// only the agent of the task can read its folder (`readable` of the turn), and the folder goes away with the task.

/** A secret without its value: what the chat, Storage and the terminal show. */
export interface SecretInfo {
  name: string
  note: string
  by: 'agent' | 'user'
  at: number
}

/** Why a secret was not kept, in words for the agent or the user. */
export class SecretRefused extends Error {}

const INDEX = '.secrets.json'
/** A password or a key, not a file: 64 KB is more than a private key needs. */
export const MOST_SECRET = 64 * 1024
const NOTE_LENGTH = 200
const CHAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A name of a secret: small letters, digits and dashes, like "test-admin". */
export function secretName(words: string): string {
  return words
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
}

export class TaskSecrets {
  readonly #root: string

  constructor(root: string) {
    this.#root = root
  }

  /** The folder of all secrets, which nothing in the data guard reads but the folder of its own task. */
  get root(): string {
    return this.#root
  }

  /** The folder of the secrets of a chat. */
  folderOf(chatId: string): string {
    if (!CHAT.test(chatId)) throw new SecretRefused('There is no such task')
    return join(this.#root, chatId.toLowerCase())
  }

  /** The folder of the secrets of a chat, made now if it is not there, so that the guard of a turn can open it. */
  ensure(chatId: string): string {
    const folder = this.folderOf(chatId)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(this.#root, 0o700)
    return folder
  }

  /** The file with the value of a secret, which the agent of the task reads. */
  pathOf(chatId: string, name: string): string {
    return join(this.folderOf(chatId), name)
  }

  list(chatId: string): SecretInfo[] {
    const index = this.#index(chatId)
    return Object.entries(index)
      .filter(([name]) => this.#exists(chatId, name))
      .map(([name, about]) => ({ name, ...about }))
      .sort((a, b) => a.at - b.at)
  }

  /** The chats that have secrets. */
  chats(): string[] {
    try {
      return readdirSync(this.#root).filter((name) => CHAT.test(name) && this.list(name).length > 0)
    } catch {
      return []
    }
  }

  read(chatId: string, name: string): string | null {
    if (!this.#index(chatId)[name]) return null
    try {
      return readFileSync(this.pathOf(chatId, name), 'utf8')
    } catch {
      return null
    }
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
    const value = secret.value
    if (!value.trim()) throw new SecretRefused('The secret is empty')
    if (Buffer.byteLength(value) > MOST_SECRET) throw new SecretRefused('A secret can have at most 64 KB')
    if (isSignIn(value.trim())) {
      throw new SecretRefused(
        'This is the sign-in of Claude, ChatGPT or Google, which Vecdo never keeps. Sign in with the CLI of the account.',
      )
    }
    const base = secretName(secret.name) || 'secret'
    const index = this.#index(chatId)
    const same = Object.keys(index).find((name) => this.read(chatId, name) === value)
    if (same) return { name: same, note: index[same]?.note ?? '', added: false }
    let name = base
    if (!replace) for (let n = 2; index[name] && this.#exists(chatId, name); n++) name = `${base}-${n}`.slice(0, 40)
    const folder = this.folderOf(chatId)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(this.#root, 0o700)
    chmodSync(folder, 0o700)
    // Whole or not at all: a file that is half written is never the secret.
    const file = join(folder, name)
    writeFileSync(`${file}.new`, value, { mode: 0o600 })
    chmodSync(`${file}.new`, 0o600)
    renameSync(`${file}.new`, file)
    const note = secret.note.replace(/\s+/g, ' ').trim().slice(0, NOTE_LENGTH)
    index[name] = { note, by: secret.by, at: Date.now() }
    this.#write(chatId, index)
    return { name, note, added: true }
  }

  remove(chatId: string, name: string): boolean {
    const index = this.#index(chatId)
    if (!index[name]) return false
    rmSync(this.pathOf(chatId, name), { force: true })
    delete index[name]
    this.#write(chatId, index)
    return true
  }

  /** Removes all secrets of a task that is deleted. */
  forget(chatId: string): void {
    rmSync(this.folderOf(chatId), { recursive: true, force: true })
  }

  #exists(chatId: string, name: string): boolean {
    try {
      return statSync(this.pathOf(chatId, name)).isFile()
    } catch {
      return false
    }
  }

  #index(chatId: string): Record<string, Omit<SecretInfo, 'name'>> {
    try {
      const kept: unknown = JSON.parse(readFileSync(join(this.folderOf(chatId), INDEX), 'utf8'))
      if (typeof kept !== 'object' || kept === null) return {}
      return Object.fromEntries(
        Object.entries(kept as Record<string, Omit<SecretInfo, 'name'>>).filter(
          ([name, about]) => secretName(name) === name && typeof about?.at === 'number',
        ),
      )
    } catch {
      return {}
    }
  }

  #write(chatId: string, index: Record<string, Omit<SecretInfo, 'name'>>): void {
    const file = join(this.folderOf(chatId), INDEX)
    writeFileSync(`${file}.new`, JSON.stringify(index, null, 2), { mode: 0o600 })
    renameSync(`${file}.new`, file)
  }
}
