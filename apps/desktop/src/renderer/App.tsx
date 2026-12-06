import type { EngineClient } from '@vecdo/client'
import { type ReactNode, useEffect, useState } from 'react'
import styles from './App.module.css'
import { bridge, connectEngine } from './engine.ts'
import { FirstLaunch } from './first-launch/FirstLaunch.tsx'
import { Button, WindowBar } from './parts/parts.tsx'

type View =
  | { kind: 'connecting' }
  | { kind: 'failed'; message: string }
  | { kind: 'first-launch'; client: EngineClient }
  | { kind: 'ready'; client: EngineClient }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Connects to the engine. Without accounts it is the first launch. */
export function App() {
  const [view, setView] = useState<View>({ kind: 'connecting' })
  const [attempt, setAttempt] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is what makes it connect again
  useEffect(() => {
    let gone = false
    let client: EngineClient | null = null
    setView({ kind: 'connecting' })
    connectEngine()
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
        if (!gone) setView({ kind: 'failed', message: messageOf(error) })
      })
    return () => {
      gone = true
      client?.close()
    }
  }, [attempt])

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
            <Button look="secondary" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </Button>
          </Message>
        )}
        {view.kind === 'ready' && (
          <Message
            title="Vecdo is set up"
            text="The other screens of the app come one by one. Until then, work with vecdo in the terminal."
          />
        )}
      </main>
    </div>
  )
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
