import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'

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
const PIECE = 3_000

async function read(id: string): Promise<string | null> {
  const found = await exec(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', id, '-w']).catch(() => null)
  return found ? found.stdout.trim() : null
}

async function remove(id: string): Promise<void> {
  await exec(SECURITY, ['delete-generic-password', '-s', SERVICE, '-a', id]).catch(() => {}) // there was none
}

async function save(id: string, secret: string): Promise<void> {
  // Both stand in quotes below.
  if (![id, secret].every((word) => /^[\w.-]+$/.test(word))) throw new RequestError('invalid', 'This is not a key')
  // Through the input, because other programs can see the arguments of a command.
  const security = spawn(SECURITY, ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] })
  security.stdin.end(`add-generic-password -U -s "${SERVICE}" -a "${id}" -w "${secret}"\n`)
  await once(security, 'close')
  if ((await read(id)) !== secret) throw new RequestError('internal', 'The keychain did not take the key')
}

const macKeychain: Secrets = {
  save,
  remove,
  command: (id) => `${SECURITY} find-generic-password -s ${SERVICE} -a ${id} -w`,

  // In pieces of letters and digits, which `security -i` takes without problems.
  async saveText(id, text) {
    const pieces =
      text === null
        ? []
        : Buffer.from(text)
            .toString('base64url')
            .match(new RegExp(`.{1,${PIECE}}`, 'g'))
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

/** The place for secrets on this computer. */
export function hostSecrets(): Secrets {
  if (process.platform === 'darwin') return macKeychain
  const refuse = () => {
    throw new RequestError('invalid', 'Secrets only work on macOS for now, because they are kept in its keychain')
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
