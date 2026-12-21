import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { makeKey } from '@vecdo/engine/device-key'

// Where the app keeps the key of its device (`devices.ts` of the engine): in a file of its own among Vecdo's own files,
// which no guard lets an agent read, sealed with what the system keeps for this app alone, like the keychain of macOS.
// Never in a file that the engine reads, and never in the window.

/** What seals a text for this app alone: `safeStorage` of Electron. */
export interface Keeper {
  available(): boolean
  seal(text: string): Buffer
  open(sealed: Buffer): string
}

export interface KeptDevice {
  id: string
  privateKey: string
  /** Whether the key is sealed for this app, and not only in a file of the user. */
  sealed: boolean
  adopted: boolean
  wasAccepted: boolean
}

interface Stored {
  id: string
  sealed: boolean
  key: string
  adopted: boolean
  wasAccepted: boolean
}

function write(file: string, device: KeptDevice, keeper: Keeper): KeptDevice {
  const sealed = keeper.available()
  const key = sealed ? keeper.seal(device.privateKey).toString('base64') : device.privateKey
  const stored: Stored = { ...{ id: device.id, sealed, key }, adopted: device.adopted, wasAccepted: device.wasAccepted }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(`${file}.new`, JSON.stringify(stored), { mode: 0o600 })
  renameSync(`${file}.new`, file)
  return { ...device, sealed }
}

/**
 * The key of this app, made at its first start. One that can no longer be opened, like after the keychain lost what
 * sealed it, is gone: the app gets a new one and is a new device, which the engine does not know yet.
 */
export function loadDevice(file: string, keeper: Keeper): KeptDevice {
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Stored
    const privateKey = stored.sealed ? keeper.open(Buffer.from(stored.key, 'base64')) : stored.key
    if (typeof stored.id === 'string' && privateKey) {
      const { id, sealed, adopted, wasAccepted } = stored
      const kept = { id, privateKey, sealed, adopted: adopted === true, wasAccepted: wasAccepted === true }
      // A key that waited in a plain file is sealed as soon as the system can.
      return !sealed && keeper.available() ? write(file, kept, keeper) : kept
    }
  } catch {}
  const fresh = {
    id: randomUUID(),
    privateKey: makeKey().privateKey,
    sealed: false,
    adopted: false,
    wasAccepted: false,
  }
  return write(file, fresh, keeper)
}

/** Remembers what the app learned about itself, with the same key. */
export function noteDevice(
  file: string,
  device: KeptDevice,
  what: { adopted?: boolean; wasAccepted?: boolean },
  keeper: Keeper,
): KeptDevice {
  const adopted = what.adopted ?? device.adopted
  const wasAccepted = what.wasAccepted ?? device.wasAccepted
  return write(file, { ...device, adopted, wasAccepted }, keeper)
}
