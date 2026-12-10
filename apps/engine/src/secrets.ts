import { execFile, spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'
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

/** How one place keeps short secrets, from which `inPieces` makes the rest of `Secrets`. */
interface Store {
  read(id: string): Promise<string | null>
  save(id: string, secret: string): Promise<void>
  remove(id: string): Promise<void>
}

/** Any text of any length, in pieces of letters and digits that the store takes without problems. */
function inPieces(store: Store, size: number): Secrets {
  const { read, save, remove } = store
  return {
    ...store,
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

/** What a sealed secret starts with. Nothing that was kept before starts like it: keys, "pieces-" and base64url. */
const SEALED = 'v1.'

/**
 * Seals every secret before the store keeps it, with AES-256-GCM and a key in `keyFile`. The keychain cannot be closed
 * to what runs in the data guard, because the system reads it in the process that asks, so anything there could print
 * a secret with `security`: sealed, it only gets what it cannot use. The key file is closed to the guard like
 * engine.json. A secret kept before is sealed when the engine reads it.
 */
export function sealed(store: Store, keyFile: string): Store {
  let key: Buffer | null = null
  const sealKey = (): Buffer => {
    key ??= readOrMakeKey(keyFile)
    return key
  }
  const seal = (id: string, secret: string): string => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', sealKey(), iv).setAAD(Buffer.from(id))
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return SEALED + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
  }
  const open = (id: string, kept: string): string | null => {
    try {
      const all = Buffer.from(kept.slice(SEALED.length), 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', sealKey(), all.subarray(0, 12)).setAAD(Buffer.from(id))
      decipher.setAuthTag(all.subarray(12, 28))
      return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8')
    } catch {
      return null // sealed with another key, like one of a data folder that is gone
    }
  }
  return {
    async read(id) {
      const kept = await store.read(id)
      if (kept === null) return null
      if (kept.startsWith(SEALED)) return open(id, kept)
      // Kept before secrets were sealed: from now on sealed. It still counts when that does not work this time.
      try {
        await store.save(id, seal(id, kept))
      } catch {
        // The next read tries again.
      }
      return kept
    },
    async save(id, secret) {
      if (!isWord(secret)) throw new RequestError('invalid', 'This is not a key')
      await store.save(id, seal(id, secret))
    },
    remove: (id) => store.remove(id),
  }
}

/** The key in `file`, made the first time, readable only by this user. */
function readOrMakeKey(file: string): Buffer {
  try {
    const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')
    if (key.length === 32) return key
    throw new Error(`${file} does not hold a key`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const key = randomBytes(32)
  try {
    // Only if there is none yet: another engine of the same folder may make it at the same time.
    const fd = openSync(file, 'wx', 0o600)
    writeSync(fd, `${key.toString('base64')}\n`)
    closeSync(fd)
    return key
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return readOrMakeKey(file)
    throw error
  }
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
 * The place for secrets on this computer, sealed with the key in `keyFile`: the keychain of macOS, the Credential
 * Manager of Windows.
 */
export function hostSecrets(keyFile: string): Secrets {
  if (process.platform === 'darwin') return inPieces(sealed(macKeychain(SERVICE), keyFile), MAC_PIECE)
  const helper = windowsHelper()
  if (helper) return inPieces(sealed(windowsCredentials(helper), keyFile), WINDOWS_PIECE)
  const refuse = () => {
    throw new RequestError(
      'invalid',
      process.platform === 'win32'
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

/** For the tests of Windows: the Credential Manager with names of their own, sealed and in pieces like the engine's. */
export const testCredentials = (helper: string, prefix: string, keyFile: string): Secrets =>
  inPieces(sealed(windowsCredentials(helper, prefix), keyFile), WINDOWS_PIECE)

/** For the tests of macOS: the keychain with a service of their own, sealed and in pieces like the engine's. */
export const testKeychain = (service: string, keyFile: string): Secrets =>
  inPieces(sealed(macKeychain(service), keyFile), MAC_PIECE)
