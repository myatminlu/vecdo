import { EngineClient } from '@vecdo/client'
import type { Bridge } from '../shared/bridge.ts'

declare global {
  interface Window {
    vecdo?: Bridge
  }
}

/** The app, through the preload script. `null` when the page runs in a browser, to try the screens while building them. */
export const bridge: Bridge | null = typeof window === 'undefined' ? null : (window.vecdo ?? null)

/** The engine runs another version of Vecdo, with turns that a restart would stop. `null`: it cannot say how many. */
export class OtherVersionError extends Error {
  readonly running: number | null

  constructor(running: number | null) {
    super('The engine runs another version of Vecdo')
    this.running = running
  }
}

/**
 * Connects to the engine that the app has found or started. `restart` starts one of another version again, also when it
 * runs turns. In a browser the address names it after "#".
 */
export async function connectEngine({ restart = false }: { restart?: boolean } = {}): Promise<EngineClient> {
  if (!bridge) return EngineClient.connect(named())
  const found = await bridge.engine(restart)
  if ('otherVersion' in found) throw new OtherVersionError(found.otherVersion)
  return EngineClient.connect(found)
}

function named(): { url: string; token: string } {
  const words = new URLSearchParams(location.hash.slice(1))
  const url = words.get('engine')
  const token = words.get('token')
  if (!url || !token) throw new Error('Open Vecdo as an app, or name the engine after # in the address.')
  return { url, token }
}
