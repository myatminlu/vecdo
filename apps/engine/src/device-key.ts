import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomUUID,
  sign,
  verify,
} from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { challengeText, type DeviceSigner, introductionText, requestText } from '@vecdo/protocol'

// The keys of the user's devices (`devices.ts`), as the clients on this computer make and use them: the app in its main
// process, `vecdo` in a terminal, and the engine, which only checks. They are Ed25519. A phone signs with P-256 instead,
// the only kind that the Secure Enclave of an iPhone and the Keystore of Android keep in their hardware, and neither
// counts in the place of the other.

/** The file among Vecdo's own files with the key of the terminal, which no guard lets read. */
export const TERMINAL_KEY = 'terminal.key'

/**
 * The folder among Vecdo's own files where the apps of this computer keep the keys of their devices: closed to every
 * guard like the key of the engine, so that an agent reads none of them, also where the system seals nothing for the app.
 */
export const DEVICE_KEYS = 'device-keys'

/** The file of the key of an app there. `name`: what tells the apps of this computer apart, like "Vecdo". */
export const appKeyFile = (dataDir: string, name: string): string =>
  join(dataDir, DEVICE_KEYS, `${name.replace(/[^A-Za-z0-9 ._-]/g, '_') || 'app'}.key`)

/** A key as text: the private half for the file or the keychain of who owns it, the public half for everybody. */
export interface KeyPair {
  privateKey: string
  publicKey: string
}

export function makeKey(): KeyPair {
  const pair = generateKeyPairSync('ed25519')
  return {
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  }
}

const privateOf = (key: string) => createPrivateKey({ key: Buffer.from(key, 'base64'), type: 'pkcs8', format: 'der' })

/** The public half of a private key. */
export const publicOf = (privateKey: string): string =>
  createPublicKey(privateOf(privateKey)).export({ type: 'spki', format: 'der' }).toString('base64')

export const signText = (privateKey: string, text: string): string =>
  sign(null, Buffer.from(text), privateOf(privateKey)).toString('base64')

/** Whether `signature` is the one of this key over this text. Anything that is no key or no signature is not. */
export function signed(publicKey: string, text: string, signature: string): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' })
    if (key.asymmetricKeyType !== 'ed25519') return false
    return verify(null, Buffer.from(text), key, Buffer.from(signature, 'base64'))
  } catch {
    return false
  }
}

/** How the public half of every P-256 key begins as SPKI, with the sign of a whole point. The 64 bytes of it follow. */
const P256_HEAD = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004', 'hex')
const P256_BYTES = P256_HEAD.length + 64

/** The key of a phone from its public half, `null` when it is none: only one way to write a key counts. */
function phoneKeyOf(publicKey: string): KeyObject | null {
  const der = Buffer.from(publicKey, 'base64')
  const isP256 = der.length === P256_BYTES && der.subarray(0, P256_HEAD.length).equals(P256_HEAD)
  if (!isP256 || der.toString('base64') !== publicKey) return null
  try {
    // Refuses a point that is not on the curve.
    return createPublicKey({ key: der, type: 'spki', format: 'der' })
  } catch {
    return null
  }
}

/** Whether this is the public half of a key of a phone. */
export const isPhoneKey = (publicKey: string): boolean => phoneKeyOf(publicKey) !== null

/**
 * Whether `signature` is the one of this key of a phone over this text: r and s of P-256 with SHA-256, 64 bytes in all.
 * Such a signature can be written in two ways, so it never serves as the id of what was signed.
 */
export function phoneSigned(publicKey: string, text: string, signature: string): boolean {
  const key = phoneKeyOf(publicKey)
  const given = Buffer.from(signature, 'base64')
  if (!key || given.length !== 64) return false
  try {
    return verify('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }, given)
  } catch {
    return false
  }
}

/** What the file of the terminal's key holds. */
export interface TerminalKey extends KeyPair {
  id: string
}

export const newTerminalKey = (): TerminalKey => ({ id: randomUUID(), ...makeKey() })

/** The key of the terminal from Vecdo's own files, `null` when the user took it away or no engine has run yet. */
export function readTerminalKey(dataDir: string): TerminalKey | null {
  try {
    const { id, privateKey } = JSON.parse(readFileSync(join(dataDir, TERMINAL_KEY), 'utf8')) as Partial<TerminalKey>
    if (typeof id !== 'string' || typeof privateKey !== 'string') return null
    return { id, privateKey, publicKey: publicOf(privateKey) }
  } catch {
    return null
  }
}

/** How `vecdo` in a terminal proves itself: with the key among Vecdo's own files. `null` without one. */
export function terminalSigner(dataDir: string, name = 'Terminal on this computer'): DeviceSigner | null {
  const key = readTerminalKey(dataDir)
  if (!key) return null
  return {
    ...{ id: key.id, kind: 'terminal', name, publicKey: key.publicKey, tied: false },
    prove: async (challenge) => ({
      signature: signText(key.privateKey, challengeText(key.id, challenge)),
      introduction: null,
    }),
    sign: async (at, method, params) => signText(key.privateKey, requestText(key.id, at, method, params)),
  }
}

/**
 * How an app on this computer proves itself: with its own key, which it keeps itself, like in the keychain. The key of
 * the terminal brings it in when the engine does not know it yet, read anew each time, since the user can take it away.
 */
export function appSigner(
  dataDir: string,
  { id, name, tied, privateKey }: { id: string; name: string; tied: boolean; privateKey: string },
): DeviceSigner {
  const publicKey = publicOf(privateKey)
  return {
    ...{ id, kind: 'app', name, publicKey, tied },
    prove: async (challenge) => {
      const terminal = readTerminalKey(dataDir)
      return {
        signature: signText(privateKey, challengeText(id, challenge)),
        introduction: terminal && signText(terminal.privateKey, introductionText(id, publicKey)),
      }
    },
    sign: async (at, method, params) => signText(privateKey, requestText(id, at, method, params)),
  }
}
