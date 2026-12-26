import type { EngineClient } from '@vecdo/client'
import { useEffect, useState } from 'react'
import { bridge } from '../engine.ts'

/** Whether Vecdo starts with the session of the user. */
export interface StartAtLogin {
  supported: boolean
  on: boolean
}

/** On Windows the app starts itself, elsewhere the engine does. `null` from the app: this copy cannot. */
async function ask(client: EngineClient, on?: boolean): Promise<StartAtLogin> {
  if (bridge?.platform === 'win32') {
    const now = await bridge.startAtLogin(on)
    if (on !== undefined && now !== on) {
      throw new Error('Windows did not change it. A rule of this computer may decide what starts with it.')
    }
    return { supported: now !== null, on: now === true }
  }
  return on === undefined ? client.request('service.get', {}) : client.request('service.set', { on })
}

/** How it is, `null` until that is known, and what changes it, which fails with why. */
export function useStartAtLogin(client: EngineClient): [StartAtLogin | null, (on: boolean) => Promise<void>] {
  const [now, setNow] = useState<StartAtLogin | null>(null)
  useEffect(() => {
    let gone = false
    ask(client).then(
      (found) => !gone && setNow(found),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client])
  return [now, async (on) => setNow(await ask(client, on))]
}
