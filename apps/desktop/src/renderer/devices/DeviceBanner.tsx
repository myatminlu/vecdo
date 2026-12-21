import type { EngineClient } from '@vecdo/client'
import type { Device } from '@vecdo/protocol'
import { useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { Button } from '../parts/parts.tsx'
import styles from './DeviceBanner.module.css'
import { type DeviceAction, deviceNote, itIsMine, removeIt, sendAction } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The note on top of every screen until it is settled: an app that this one did not add waits for "It is mine", this app
 * itself waits to be accepted, or it only reads. Nothing while all is well.
 */
export function DeviceBanner({
  client,
  devices,
  wasAccepted,
  onChanged,
  onStartOver,
}: {
  client: Pick<EngineClient, 'level' | 'device' | 'request'>
  devices: Device[]
  /** The engine accepted this app before, as the app itself remembers. */
  wasAccepted: boolean
  /** After "It is mine" or "Remove it": the list is asked again. */
  onChanged?: () => void
  /** Starts over with this app as the first one, and connects again. `null` where there is no app, like in a browser. */
  onStartOver: (() => Promise<void>) | null
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const note = deviceNote(client.level, client.device?.id ?? null, devices, { wasAccepted })
  if (!note) return null
  const run = (action: DeviceAction) => {
    setBusy(true)
    setProblem(null)
    sendAction(client, action)
      .then(
        () => onChanged?.(),
        (error: unknown) => setProblem(messageOf(error)),
      )
      .finally(() => setBusy(false))
  }
  return (
    <div className={styles.banner} role="status" aria-label={note.title}>
      <span className={styles.dot} />
      <span className={styles.text}>
        <span className={styles.title}>{note.title}</span>
        <span className={styles.detail}>{note.text}</span>
        {problem && <span className={styles.problem}>{problem}</span>}
      </span>
      {note.kind === 'unknown' && (
        <span className={styles.buttons}>
          {[removeIt(note.device), itIsMine(note.device)].map((action) => (
            <Button key={action.label} look={action.look} disabled={busy} onClick={() => run(action)}>
              {action.label}
            </Button>
          ))}
        </span>
      )}
      {note.kind === 'waiting' && onStartOver && (
        <span className={styles.buttons}>
          <Button look="secondary" onClick={() => setAsking(true)}>
            Start over here
          </Button>
        </span>
      )}
      {asking && onStartOver && (
        <Confirm title="Start over here" action="Start over" onConfirm={onStartOver} onClose={() => setAsking(false)}>
          <p>Every other app is forgotten, and this one takes over what you allowed before.</p>
        </Confirm>
      )}
    </div>
  )
}
