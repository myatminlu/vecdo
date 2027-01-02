import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { dataDir } from '@vecdo/engine/data-dir'
import { appKeyFile, appSigner } from '@vecdo/engine/device-key'
import type { DeviceSigner } from '@vecdo/protocol'
import { app, ipcMain, safeStorage } from 'electron'
import type { OwnDevice } from '../shared/device.ts'
import { type Keeper, type KeptDevice, loadDevice, noteDevice } from './device-store.ts'

// The device of this app, as the owner decided on 2026-12-19: its key proves to the engine that an answer comes from the
// user. The key stays here, in the main process, sealed with what the system keeps for this app: the window only gets
// signatures over a challenge of the engine and over its own requests, never the key and never a signature over
// anything else.

/**
 * A release of Vecdo for macOS says so in a file of its own, which the script that builds and signs it writes after it
 * turned off the switches of Electron that would run other code with the app's name (`scripts/dmg.mjs`). Only then the
 * keychain keeps the key for this app alone.
 */
const TIED_MARK = 'device-key-tied'

/** What seals for this app alone, also the user's key of Google AI Studio (voice.ts). */
export const keeper: Keeper = {
  available: () => safeStorage.isEncryptionAvailable(),
  seal: (text) => safeStorage.encryptString(text),
  open: (sealed) => safeStorage.decryptString(sealed),
}

let kept: KeptDevice | null = null
// Among Vecdo's own files, which no guard lets an agent read, by the name of this app's own folder: a build with
// another name, like one for development, is another device.
const file = () => appKeyFile(dataDir, basename(app.getPath('userData')))

/** After the app is ready, since the system seals nothing before. */
function device(): KeptDevice {
  kept ??= loadDevice(file(), keeper)
  return kept
}

const isTied = (sealed: boolean): boolean =>
  sealed && app.isPackaged && process.platform === 'darwin' && existsSync(join(process.resourcesPath, TIED_MARK))

const nameOf = (): string => (app.isPackaged ? 'Vecdo app' : 'Vecdo app (development)')

/** How this app proves itself to the engine, also for what the main process asks itself, like stopping the engine. */
export function ownSigner(): DeviceSigner {
  const { id, privateKey, sealed } = device()
  return appSigner(dataDir, { id, name: nameOf(), tied: isTied(sealed), privateKey })
}

export function serveDevice(): void {
  ipcMain.handle('vecdo:device', (): OwnDevice => {
    const { adopted, wasAccepted } = device()
    const { id, name, publicKey, tied } = ownSigner()
    return { id, name, publicKey, tied, adopted, wasAccepted }
  })
  ipcMain.handle('vecdo:device-prove', (_, challenge: unknown) => {
    if (typeof challenge !== 'string' || challenge.length > 500) throw new Error('Not a challenge')
    return ownSigner().prove(challenge)
  })
  ipcMain.handle('vecdo:device-sign', (_, at: unknown, method: unknown, params: unknown) => {
    if (typeof at !== 'number' || typeof method !== 'string') throw new Error('Not a request')
    return ownSigner().sign(at, method, params)
  })
  ipcMain.handle('vecdo:device-note', (_, what: unknown) => {
    const { adopted, wasAccepted } = (what ?? {}) as { adopted?: unknown; wasAccepted?: unknown }
    kept = noteDevice(
      file(),
      device(),
      {
        ...(typeof adopted === 'boolean' ? { adopted } : {}),
        ...(typeof wasAccepted === 'boolean' ? { wasAccepted } : {}),
      },
      keeper,
    )
  })
}
