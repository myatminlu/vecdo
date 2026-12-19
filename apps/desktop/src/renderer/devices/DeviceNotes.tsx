import type { EngineClient } from '@vecdo/client'
import type { Unproven } from '@vecdo/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeviceBridge, OwnDevice } from '../../shared/device.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { DeviceBanner } from './DeviceBanner.tsx'
import { outdated, takeOver } from './plan.ts'
import { TerminalAsks } from './TerminalAsks.tsx'
import { TookOver } from './TookOver.tsx'

/** The connections whose first start was looked at, so that it is done once also when React runs an effect twice. */
const looked = new WeakSet<EngineClient>()

/** Where the window keeps what the app took over until the user has seen it, also when it is drawn again before. */
const TOOK = 'vecdo.tookOver'

function keptTook(): Unproven[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(TOOK) ?? '[]')
    return Array.isArray(kept) ? (kept as Unproven[]) : []
  } catch {
    return []
  }
}

function keepTook(took: Unproven[]): void {
  try {
    if (took.length > 0) localStorage.setItem(TOOK, JSON.stringify(took))
    else localStorage.removeItem(TOOK)
  } catch {}
}

/** How often the app connects again by itself because the engine says something else of its device, at most. */
const AGAIN_AT_MOST = 3

/**
 * Everything about the devices that shows on every screen: the note on top of the panel, what the terminal asks, and,
 * once, what this app took over at its first start with a key. `device`: the key of this app, `null` where there is no
 * app, like in a browser, which then only reads and does nothing here.
 */
export function DeviceNotes({
  state,
  data,
  device,
}: {
  state: EngineState
  data: EngineData
  device: DeviceBridge | null
}) {
  const { client } = state
  const [own, setOwn] = useState<OwnDevice | null>(null)
  const [took, setTook] = useState<Unproven[]>(keptTook)
  const again = useRef(0)
  /** While this app starts over, which connects again itself once the engine has answered. */
  const starting = useRef(false)

  // The first start, once for each connection, and then what the app remembers of itself. A failure is tried again with
  // the next connection, and nothing is said of it.
  useEffect(() => {
    if (!device) return
    let gone = false
    const first = looked.has(client) ? Promise.resolve([]) : takeOver(client, device)
    looked.add(client)
    void first
      .then(
        (unproven) => {
          if (unproven.length === 0) return
          // It is said once, and the app does this only once: so it stays until the user has seen it.
          keepTook(unproven)
          setTook(unproven)
        },
        () => {},
      )
      .then(() => device.own())
      .then(
        (found) => !gone && setOwn(found),
        () => {},
      )
    return () => {
      gone = true
    }
  }, [client, device])

  // Another app said "It is mine" of this one, or started over: what this connection may do is asked anew.
  const stale = data.loaded && outdated(client.device, data.devices)
  useEffect(() => {
    if (!stale || starting.current || again.current >= AGAIN_AT_MOST) return
    again.current += 1
    state.reconnect()
  }, [stale, state])

  const closeTook = useCallback(() => {
    keepTook([])
    setTook([])
  }, [])

  const startOver = device
    ? async () => {
        // What the forgotten apps had signed counts for nothing then: this one takes it over when it connects again.
        await device.note({ adopted: false })
        starting.current = true
        try {
          await client.request('device.startOver', {})
        } finally {
          starting.current = false
        }
        state.reconnect()
      }
    : null

  return (
    <>
      <DeviceBanner
        client={client}
        devices={data.devices}
        wasAccepted={own?.wasAccepted ?? false}
        onChanged={() => void state.refreshDevices().catch(() => {})}
        onStartOver={startOver}
      />
      <TerminalAsks client={client} confirmations={data.confirmations} />
      {took.length > 0 && <TookOver unproven={took} onClose={closeTook} />}
    </>
  )
}
