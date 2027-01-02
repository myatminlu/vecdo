import { EngineClient } from '@vecdo/client'
import type { DeviceSigner } from '@vecdo/protocol'
import type { Bridge } from '../shared/bridge.ts'

declare global {
  interface Window {
    vecdo?: Bridge
  }
}

/** The app, through the preload script. `null` when the page runs in a browser, to try the screens while building them. */
export const bridge: Bridge | null = typeof window === 'undefined' ? null : (window.vecdo ?? null)

/**
 * Where a file that the user picked, pasted or dropped is on this computer, which is that of the engine of the app. `''`
 * for one that is in no folder, like a picture that was copied, and in a browser, which does not say it.
 */
export function pathOfFile(file: File): string {
  try {
    return bridge?.pathOf(file) ?? ''
  } catch {
    return ''
  }
}

/** The engine runs another version of Vecdo, with turns that a restart would stop. `null`: it cannot say how many. */
export class OtherVersionError extends Error {
  readonly running: number | null

  constructor(running: number | null) {
    super('The engine runs another version of Vecdo')
    this.running = running
  }
}

/** The engine did not start: the message says why, and `log` is where it wrote more. */
export class EngineNotStartedError extends Error {
  readonly log: string

  constructor({ why, log }: { why: string; log: string }) {
    super(why)
    this.log = log
  }
}

/**
 * Connects to the engine that the app has found or started. `restart` starts one of another version again, also when it
 * runs turns. In a browser the address names it after "#".
 */
export async function connectEngine({ restart = false }: { restart?: boolean } = {}): Promise<EngineClient> {
  // A page in a browser has no key of a device, so it only reads, like everybody with the key of the engine alone.
  if (!bridge) return EngineClient.connect(named())
  const found = await bridge.engine(restart)
  if ('notStarted' in found) throw new EngineNotStartedError(found.notStarted)
  if ('otherVersion' in found) throw new OtherVersionError(found.otherVersion)
  return EngineClient.connect({ ...found, device: await ownDevice(bridge) })
}

/**
 * The device of this app, which proves that an answer comes from the user. Its key stays in the app: the window only
 * asks for the signatures.
 */
async function ownDevice({ device }: Bridge): Promise<DeviceSigner> {
  const { id, name, publicKey, tied } = await device.own()
  return { id, kind: 'app', name, publicKey, tied, prove: device.prove, sign: device.sign }
}

function named(): { url: string; token: string } {
  const words = new URLSearchParams(location.hash.slice(1))
  const url = words.get('engine')
  const token = words.get('token')
  if (!url || !token) throw new Error('Open Vecdo as an app, or name the engine after # in the address.')
  return { url, token }
}
