import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'
import { windowsHelper } from './windows-helper.ts'

const exec = promisify(execFile)

/** Keeps API keys and the logins of MCP servers outside the database and the files of the engine. */
export interface Secrets {
  save(id: string, secret: string): Promise<void>
  /** Forgets a secret that `save` has kept. Nothing happens when there is none. */
  remove(id: string): Promise<void>
  /** A shell command that prints the secret. CLIs run it themselves, so that it is never in their environment. */
  command(id: string): string
  /** Any text of any length, for the engine itself. `null` removes it. */
  saveText(id: string, text: string | null): Promise<void>
  /** `null` when there is none. */
  readText(id: string): Promise<string | null>
}

const SERVICE = 'Vecdo'
const SECURITY = '/usr/bin/security'
/** `security -i` takes lines of about 4,000 bytes. */
const MAC_PIECE = 3_000
/** The Credential Manager of Windows keeps at most 2,560 bytes of a secret. */
const WINDOWS_PIECE = 2_000

/** The words that a key and the name of a secret may have, which are safe in a command line. */
const isWord = (word: string) => /^[\w.-]+$/.test(word)

/** How one place keeps short secrets, from which `inPieces` makes the rest of `Secrets`. */
interface Store {
  read(id: string): Promise<string | null>
  save(id: string, secret: string): Promise<void>
  remove(id: string): Promise<void>
  command(id: string): string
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

const macKeychain: Store = {
  async read(id) {
    const found = await exec(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', id, '-w']).catch(() => null)
    return found ? found.stdout.trim() : null
  },
  async remove(id) {
    await exec(SECURITY, ['delete-generic-password', '-s', SERVICE, '-a', id]).catch(() => {}) // there was none
  },
  async save(id, secret) {
    // Both stand in quotes below.
    if (![id, secret].every(isWord)) throw new RequestError('invalid', 'This is not a key')
    // Through the input, because other programs can see the arguments of a command.
    const security = spawn(SECURITY, ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] })
    security.stdin.end(`add-generic-password -U -s "${SERVICE}" -a "${id}" -w "${secret}"\n`)
    await once(security, 'close')
    if ((await macKeychain.read(id)) !== secret) throw new RequestError('internal', 'The keychain did not take the key')
  },
  command: (id) => `${SECURITY} find-generic-password -s ${SERVICE} -a ${id} -w`,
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
    // Claude Code runs it with cmd.exe on Windows.
    command: (id) => `"${helper}" secret get ${id}`,
  }
  return store
}

/** The place for secrets on this computer: the keychain of macOS, the Credential Manager of Windows. */
export function hostSecrets(): Secrets {
  if (process.platform === 'darwin') return inPieces(macKeychain, MAC_PIECE)
  const helper = windowsHelper()
  if (helper) return inPieces(windowsCredentials(helper), WINDOWS_PIECE)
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
    remove: async () => {}, // nothing can have been kept
    command: refuse,
    // Nothing can have been kept, so there is nothing to remove.
    saveText: async (_, text) => (text === null ? undefined : refuse()),
    readText: async () => null,
  }
}

/** For the tests of Windows: the Credential Manager with names of their own, in pieces like the engine keeps them. */
export const testCredentials = (helper: string, prefix: string): Secrets =>
  inPieces(windowsCredentials(helper, prefix), WINDOWS_PIECE)
