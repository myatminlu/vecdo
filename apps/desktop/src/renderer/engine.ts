import { EngineClient } from '@vecdo/client'
import type { Bridge } from '../shared/bridge.ts'

declare global {
  interface Window {
    vecdo?: Bridge
  }
}

/** The app, through the preload script. `null` when the page runs in a browser, to try the screens while building them. */
export const bridge: Bridge | null = window.vecdo ?? null

/** Connects to the engine that the app has found or started. In a browser the address names it after "#". */
export async function connectEngine(): Promise<EngineClient> {
  return EngineClient.connect(bridge ? await bridge.engine() : named())
}

function named(): { url: string; token: string } {
  const words = new URLSearchParams(location.hash.slice(1))
  const url = words.get('engine')
  const token = words.get('token')
  if (!url || !token) throw new Error('Open Vecdo as an app, or name the engine after # in the address.')
  return { url, token }
}
