import type { EngineClient } from '@vecdo/client'
import { type ReactNode, useEffect, useState } from 'react'
import styles from './App.module.css'
import { bridge, connectEngine, OtherVersionError } from './engine.ts'
import { FirstLaunch } from './first-launch/FirstLaunch.tsx'
import { Button, WindowBar } from './parts/parts.tsx'
import { Shell } from './shell/Shell.tsx'

type View =
  | { kind: 'connecting' }
  | { kind: 'failed'; message: string }
  /** An engine of another version runs turns, like one that still ran when the app was updated. */
  | { kind: 'other-version'; running: number | null }
  | { kind: 'first-launch'; client: EngineClient }
  | { kind: 'ready'; client: EngineClient }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Connects to the engine. Without accounts it is the first launch, else the sidebar and what is open. */
export function App() {
  const [view, setView] = useState<View>({ kind: 'connecting' })
  const [attempt, setAttempt] = useState({ count: 0, restart: false })

  // A new `attempt` connects again, with a restart of an engine of another version when it says so.
  useEffect(() => {
    let gone = false
    let client: EngineClient | null = null
    setView({ kind: 'connecting' })
    connectEngine({ restart: attempt.restart })
      .then(async (connected) => {
        client = connected
        if (gone) return connected.close()
        void connected.closed.then(() => {
          if (!gone) setView({ kind: 'failed', message: 'The connection to the engine was lost.' })
        })
        const accounts = await connected.request('account.list', {})
        if (!gone) setView({ kind: accounts.length === 0 ? 'first-launch' : 'ready', client: connected })
      })
      .catch((error: unknown) => {
        if (gone) return
        if (error instanceof OtherVersionError) setView({ kind: 'other-version', running: error.running })
        else setView({ kind: 'failed', message: messageOf(error) })
      })
    return () => {
      gone = true
      client?.close()
    }
  }, [attempt])

  if (view.kind === 'ready') return <Shell client={view.client} />
  return (
    <div className={styles.window}>
      <WindowBar macOS={(bridge?.platform ?? 'darwin') === 'darwin'} />
      <main className={styles.panel}>
        {view.kind === 'first-launch' && (
          <FirstLaunch client={view.client} onDone={() => setView({ kind: 'ready', client: view.client })} />
        )}
        {view.kind === 'connecting' && <Message title="Connecting to the engine…" />}
        {view.kind === 'failed' && (
          <Message title="Vecdo cannot reach its engine" text={view.message}>
            <Button look="secondary" onClick={() => setAttempt({ count: attempt.count + 1, restart: false })}>
              Try again
            </Button>
          </Message>
        )}
        {view.kind === 'other-version' && (
          <Message
            title="Vecdo was updated, but its engine runs the earlier version"
            text={otherVersionText(view.running)}
          >
            <span className={styles.buttons}>
              <Button look="secondary" onClick={() => setAttempt({ count: attempt.count + 1, restart: false })}>
                Try again
              </Button>
              <Button onClick={() => setAttempt({ count: attempt.count + 1, restart: true })}>
                Restart the engine
              </Button>
            </span>
          </Message>
        )}
      </main>
    </div>
  )
}

/** What a restart of an engine of another version would stop. */
export function otherVersionText(running: number | null): string {
  if (running === null)
    return 'It may still work on tasks. Restarting it stops them, and they go on where they stopped with Continue.'
  if (running === 1)
    return 'It still works on 1 task. Restart it when that is done, or now: the task then goes on where it stopped with Continue.'
  return `It still works on ${running} tasks. Restart it when they are done, or now: they then go on where they stopped with Continue.`
}

function Message({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className={styles.message}>
      <p className={styles.messageTitle}>{title}</p>
      {text && <p className={styles.messageText}>{text}</p>}
      {children}
    </div>
  )
}
