import { execFile, spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'
import { createOwn, makeOwnFolder } from './own-files.ts'
import { windowsHelper } from './windows-helper.ts'

const exec = promisify(execFile)

/**
 * Keeps API keys and the logins of MCP servers outside the database and the files of the engine, sealed (`sealed`), so
 * that only the engine reads them. No CLI ever gets one: an API key reaches its API through Vecdo's proxy
 * (key-proxy.ts), as the owner decided on 2026-12-10 (2A).
 */
export interface Secrets {
  save(id: string, secret: string): Promise<void>
  /** A secret that `save` has kept, `null` when there is none. Only for the engine itself. */
  read(id: string): Promise<string | null>
  /** Forgets a secret that `save` has kept. Nothing happens when there is none. */
  remove(id: string): Promise<void>
  /** Any text of any length, for the engine itself. `null` removes it. */
  saveText(id: string, text: string | null): Promise<void>
  /** `null` when there is none. */
  readText(id: string): Promise<string | null>
}

const SERVICE = 'Vecdo'
const SECURITY = '/usr/bin/security'
/** `security -i` takes lines of about 4,000 bytes, and a sealed piece is a third longer and has a name. */
const MAC_PIECE = 2_400
/** The Credential Manager of Windows keeps at most 2,560 bytes of a secret, also when it is sealed. */
const WINDOWS_PIECE = 1_800

/** The file with the key that seals the secrets, in the folder of the engine's data. Nothing in the guard reads it. */
export const sealKeyFile = (dataDir: string) => join(dataDir, 'seal.key')

/** The words that a key and the name of a secret may have, which are safe in a command line. */
const isWord = (word: string) => /^[\w.-]+$/.test(word)

/** How one place keeps short secrets, from which `inPieces` makes texts of any length. */
interface Store {
  read(id: string): Promise<string | null>
  save(id: string, secret: string): Promise<void>
  remove(id: string): Promise<void>
}

/** Texts of any length, in pieces of letters and digits that the store takes without problems. */
function inPieces(store: Store, size: number): Pick<Secrets, 'saveText' | 'readText'> {
  const { read, save, remove } = store
  return {
    async saveText(id, text) {
      const pieces =
        text === null
          ? []
          : Buffer.from(text)
              .toString('base64url')
              .match(new RegExp(`.{1,${size}}`, 'g'))
      const before = Number((await read(id))?.replace('pieces-', '') || 0)
      for (const [n, piece] of (pieces ?? []).entries()) await save(`${id}.${n + 1}`, piece)
      for (let n = (pieces?.length ?? 0) + 1; n <= before; n++) await remove(`${id}.${n}`)
      if (text === null) await remove(id)
      else await save(id, `pieces-${pieces?.length ?? 0}`)
    },
    async readText(id) {
      const count = Number((await read(id))?.replace('pieces-', ''))
      if (!Number.isInteger(count)) return null
      const pieces: string[] = []
      for (let n = 1; n <= count; n++) pieces.push((await read(`${id}.${n}`)) ?? '')
      return Buffer.from(pieces.join(''), 'base64url').toString()
    },
  }
}

/** What a sealed secret starts with, and the start of the names that sealed secrets are kept under. */
const SEALED = 'v1.'
const SEALED_NAME = 'sealed.'

/**
 * Seals every secret before the store keeps it, with AES-256-GCM and `key`, which the engine made and keeps in its memory
 * (`ownSealKey`), under a name of its own. The keychain cannot be closed to what runs in the data guard, because the
 * system reads it in the process that asks, so anything there could print a secret with `security`: sealed, it only gets
 * what cannot be used. A secret kept before is sealed under the new name, checked, and only then removed under the old
 * one (`migrate`), so that it is never lost on the way, also as a text in pieces of another size. `before`: whether
 * secrets of before may still be there; once they are all sealed, a secret under an old name is never taken, as something
 * else could have put it there.
 */
export function sealed(
  store: Store,
  key: Buffer,
  size: number,
  before: () => boolean = () => true,
): Secrets & { migrate(ids: SecretIds): Promise<boolean> } {
  const seal = (id: string, secret: string): string => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(id))
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return SEALED + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
  }
  const open = (id: string, kept: string): string | null => {
    if (!kept.startsWith(SEALED)) return null
    try {
      const all = Buffer.from(kept.slice(SEALED.length), 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12)).setAAD(Buffer.from(id))
      decipher.setAuthTag(all.subarray(12, 28))
      return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8')
    } catch {
      return null // sealed with another key, like one of a data folder that is gone, or changed
    }
  }
  /** The sealed secrets, under their own names. */
  const now: Store = {
    read: async (id) => {
      const kept = await store.read(SEALED_NAME + id)
      return kept === null ? null : open(id, kept)
    },
    save: async (id, secret) => store.save(SEALED_NAME + id, seal(id, secret)),
    remove: (id) => store.remove(SEALED_NAME + id),
  }
  const texts = inPieces(now, size)
  /** Those kept before secrets were sealed, under their names then. Only read, and removed. */
  const old = inPieces(store, size)
  // Until it is sealed, which is tried again the next time, it stays as it was. A text only counts once its index is
  // there, which is written last, so half of one is never read.
  const fromBefore = {
    async read(id: string): Promise<string | null> {
      const secret = await store.read(id)
      if (secret === null || secret.startsWith(SEALED)) return null
      try {
        await now.save(id, secret)
        if ((await now.read(id)) === secret) await store.remove(id)
      } catch {}
      return secret
    },
    async readText(id: string): Promise<string | null> {
      const text = await old.readText(id)
      if (text === null) return null
      try {
        await texts.saveText(id, text)
        if ((await texts.readText(id)) === text) await old.saveText(id, null)
      } catch {}
      return text
    },
  }
  return {
    async save(id, secret) {
      if (!isWord(secret)) throw new RequestError('invalid', 'This is not a key')
      await now.save(id, secret)
      await store.remove(id)
    },
    read: async (id) => (await now.read(id)) ?? (before() ? fromBefore.read(id) : null),
    async remove(id) {
      await now.remove(id)
      await store.remove(id)
    },
    async saveText(id, text) {
      await texts.saveText(id, text)
      await old.saveText(id, null)
    },
    readText: async (id) => (await texts.readText(id)) ?? (before() ? fromBefore.readText(id) : null),
    async migrate({ keys, texts: ids }) {
      let all = true
      for (const id of keys) {
        await fromBefore.read(id).catch(() => null)
        if ((await store.read(id).catch(() => '')) !== null) all = false
      }
      for (const id of ids) {
        await fromBefore.readText(id).catch(() => null)
        if ((await old.readText(id).catch(() => '')) !== null) all = false
      }
      return all
    },
  }
}

/** The secrets that the engine keeps: API keys by themselves, and texts, like the logins of MCP servers. */
export interface SecretIds {
  keys: string[]
  texts: string[]
}

/** The key in `file`, `null` when there is none. Only a regular file with a whole key, never through a link. */
function readSealKey(file: string): Buffer | null {
  let fd: number
  try {
    // Not through a link, and not waiting for a writer, which a pipe planted there would do.
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error(`${file} cannot be read`, { cause: error })
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is not a file`)
    const key = Buffer.from(readFileSync(fd, 'utf8').trim(), 'base64')
    if (key.length !== 32) throw new Error(`${file} does not hold a key`)
    return key
  } finally {
    closeSync(fd)
  }
}

/** What a key is known by, without telling anything of it. */
export const fingerprintOf = (key: Buffer): string =>
  createHash('sha256').update('vecdo-seal-key').update(key).digest('base64url').slice(0, 22)

/** The key in `file`, `null` when there is none or it is no whole key in a file of its own, like a link or a pipe. */
function keyIn(file: string): Buffer | null {
  try {
    return readSealKey(file)
  } catch {
    return null
  }
}

/**
 * The key that seals the secrets, from `file`, where this engine made it and knows it by the fingerprint `recorded`. Any
 * other there, like one that something put there before the engine made its own, a link, a folder or half a key, is set
 * aside under a name of its own, never removed, and a new key is made: with a key that it knows, something could open
 * every secret. The new key is written in `parts`, a folder that nothing in the guard reads, put in place only where
 * nothing is, and read back. A key that something else put there in between is never taken, but set aside as well, and
 * the engine tries again. `null` when its own key could not be put in place: the engine keeps no secrets then, rather
 * than seal them with a key of someone else. The engine calls it only once it holds its database, so no other engine of
 * the same folder makes a key at the same time.
 */
export function ownSealKey(file: string, parts: string, recorded: string | null): Buffer | null {
  for (let tries = 0; tries < 3; tries++) {
    if (lstatSync(file, { throwIfNoEntry: false })) {
      const found = keyIn(file)
      if (found && fingerprintOf(found) === recorded) return found
      try {
        // A name that nothing could have taken before, so that a folder planted at it cannot stop this.
        renameSync(file, `${file}.unknown-${randomBytes(8).toString('hex')}`)
      } catch {
        continue
      }
    }
    const made = makeKey(file, parts)
    if (made) return made
  }
  return null
}

/**
 * A new key, put in `file` where there is none: written in full in `parts` first, then linked in place at once, and read
 * back. `null` when something else was there first, or there after.
 */
function makeKey(file: string, parts: string): Buffer | null {
  if (!makeOwnFolder(parts, dirname(file), { heal: true })) return null
  const key = randomBytes(32)
  const part = join(parts, `seal-${randomBytes(8).toString('hex')}.key`)
  createOwn(part, `${key.toString('base64')}\n`)
  try {
    linkSync(part, file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null
    // A disk without hard links, like one of FAT: moved in place instead, which replaces a link, never writes through it.
    try {
      renameSync(part, file)
    } catch {
      return null
    }
  } finally {
    rmSync(part, { force: true })
  }
  return keyIn(file)?.equals(key) ? key : null
}

function macKeychain(service: string): Store {
  const keychain: Store = {
    async read(id) {
      const found = await exec(SECURITY, ['find-generic-password', '-s', service, '-a', id, '-w']).catch(() => null)
      return found ? found.stdout.trim() : null
    },
    async remove(id) {
      await exec(SECURITY, ['delete-generic-password', '-s', service, '-a', id]).catch(() => {}) // there was none
    },
    async save(id, secret) {
      // Both stand in quotes below.
      if (![id, secret, service].every(isWord)) throw new RequestError('invalid', 'This is not a key')
      // Through the input, because other programs can see the arguments of a command.
      const security = spawn(SECURITY, ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] })
      security.stdin.end(`add-generic-password -U -s "${service}" -a "${id}" -w "${secret}"\n`)
      await once(security, 'close')
      if ((await keychain.read(id)) !== secret) throw new RequestError('internal', 'The keychain did not take the key')
    },
  }
  return keychain
}

/**
 * The Credential Manager of Windows, through vecdo-windows.exe, which keeps each secret as "Vecdo/<id>" for this user.
 * `prefix` keeps those of tests apart.
 */
export function windowsCredentials(helper: string, prefix = SERVICE): Store {
  const env = { ...process.env, VECDO_SECRETS: prefix }
  const run = (args: string[], input = '') =>
    new Promise<{ code: number | null; output: string }>((resolve) => {
      const child = spawn(helper, args, { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
      let output = ''
      child.stdout.on('data', (data) => {
        output += data
      })
      child.on('error', () => resolve({ code: null, output: '' }))
      child.on('close', (code) => resolve({ code, output }))
      // Through the input, because other programs can see the arguments of a command.
      child.stdin.end(input)
    })
  const store: Store = {
    async read(id) {
      const { code, output } = await run(['secret', 'get', id])
      return code === 0 ? output : null
    },
    async remove(id) {
      await run(['secret', 'delete', id])
    },
    async save(id, secret) {
      if (![id, secret].every(isWord)) throw new RequestError('invalid', 'This is not a key')
      await run(['secret', 'set', id], secret)
      if ((await store.read(id)) !== secret) {
        throw new RequestError('internal', 'The Credential Manager of Windows did not take the key')
      }
    },
  }
  return store
}

/**
 * The secrets of the engine, which `migrate` seals when some were kept before they were sealed. `true`: none is left
 * unsealed.
 */
export type HostSecrets = Secrets & { migrate?(ids: SecretIds): Promise<boolean> }

/**
 * The place for secrets on this computer, sealed with `key` (`ownSealKey`): the keychain of macOS, the Credential Manager
 * of Windows. `null`: the engine has no key of its own, and keeps no secrets. `before`: whether secrets of before may
 * still be there (`sealed`).
 */
export function hostSecrets(key: Buffer | null, before: () => boolean = () => true): HostSecrets {
  const helper = process.platform === 'darwin' ? null : windowsHelper()
  if (key && process.platform === 'darwin') return sealed(macKeychain(SERVICE), key, MAC_PIECE, before)
  if (key && helper) return sealed(windowsCredentials(helper), key, WINDOWS_PIECE, before)
  const refuse = () => {
    throw new RequestError(
      'invalid',
      process.platform === 'darwin' || helper
        ? 'Vecdo could not make the key that seals secrets in its data folder, so it keeps none now. Quit Vecdo and open it again'
        : process.platform === 'win32'
          ? 'Secrets need vecdo-windows.exe, which keeps them in the Credential Manager of Windows'
          : 'Secrets only work on macOS and Windows for now, because they are kept in the keychain of the system',
    )
  }
  return {
    save: async () => refuse(),
    read: async () => null, // nothing can have been kept
    remove: async () => {}, // nothing can have been kept
    // Nothing can have been kept, so there is nothing to remove.
    saveText: async (_, text) => (text === null ? undefined : refuse()),
    readText: async () => null,
  }
}

/** For the tests of Windows: the Credential Manager with names of their own, sealed like the engine's. */
export const testCredentials = (helper: string, prefix: string, key: Buffer) =>
  sealed(windowsCredentials(helper, prefix), key, WINDOWS_PIECE)

/** For the tests of macOS: the keychain with a service of their own, sealed like the engine's. */
export const testKeychain = (service: string, key: Buffer) => sealed(macKeychain(service), key, MAC_PIECE)
