import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'

const exec = promisify(execFile)

/** Keeps API keys outside the database and the files of the engine. */
export interface Secrets {
  save(id: string, secret: string): Promise<void>
  /** A shell command that prints the secret. CLIs run it themselves, so that it is never in their environment. */
  command(id: string): string
}

const SERVICE = 'Vecdo'
const SECURITY = '/usr/bin/security'

const macKeychain: Secrets = {
  async save(id, secret) {
    // Both stand in quotes below.
    if (![id, secret].every((word) => /^[\w.-]+$/.test(word))) throw new RequestError('invalid', 'This is not a key')
    // Through the input, because other programs can see the arguments of a command.
    const security = spawn(SECURITY, ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] })
    security.stdin.end(`add-generic-password -U -s "${SERVICE}" -a "${id}" -w "${secret}"\n`)
    await once(security, 'close')
    const { stdout } = await exec(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', id, '-w']).catch(() => ({
      stdout: '',
    }))
    if (stdout.trim() !== secret) throw new RequestError('internal', 'The keychain did not take the key')
  },
  command: (id) => `${SECURITY} find-generic-password -s ${SERVICE} -a ${id} -w`,
}

/** The place for secrets on this computer. */
export function hostSecrets(): Secrets {
  if (process.platform === 'darwin') return macKeychain
  const refuse = () => {
    throw new RequestError('invalid', 'API keys only work on macOS for now, because they are kept in its keychain')
  }
  return { save: async () => refuse(), command: refuse }
}
