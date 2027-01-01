import type { EngineClient } from '@vecdo/client'
import { type ReactNode, useEffect, useState } from 'react'
import styles from './App.module.css'
import { bridge, connectEngine, EngineNotStartedError, OtherVersionError } from './engine.ts'
import { FirstLaunch } from './first-launch/FirstLaunch.tsx'
import { needsSetup } from './first-launch/plan.ts'
import { readSetup } from './first-launch/steps.ts'
import { Button, WindowBar } from './parts/parts.tsx'
import { Shell } from './shell/Shell.tsx'

type View =
  | { kind: 'connecting' }
  /** `log`: where the engine wrote why it did not start. */
  | { kind: 'failed'; message: string; log?: string }
  /** An engine of another version runs turns, like one that still ran when the app was updated. */
  | { kind: 'other-version'; running: number | null }
  /** `reconnecting`: the connection was lost, and the app connects again by itself, with what is open kept. */
  | { kind: 'first-launch'; client: EngineClient; reconnecting?: boolean }
  /** `unfinished`: the user looks around before they have an account, and the setup is not over. */
  | { kind: 'ready'; client: EngineClient; reconnecting?: boolean; unfinished?: boolean }

/** Without what Electron writes before an error of the app itself. */
const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': /, '')

/** How long the app waits before each try to connect again after the connection was lost. Then it says so. */
const RETRY_MS = [300, 1_000, 2_000, 4_000, 8_000, 10_000, 10_000, 10_000, 10_000, 10_000]

/**
 * Connects to the engine. Before the user started with an account it is the first launch, else the sidebar and what is open. A lost connection,
 * like after the engine cut off a window that fell behind, or after it was started again, is made again by itself while
 * the window stays as it is.
 */
export function App() {
  const [view, setView] = useState<View>({ kind: 'connecting' })
  const [attempt, setAttempt] = useState({ count: 0, restart: false })
  /** The connection of which the window shows what it told: for a moment after a new one still the one before it. */
  const [shown, setShown] = useState<EngineClient | null>(null)

  // A new `attempt` connects again, with a restart of an engine of another version when it says so.
  useEffect(() => {
    let gone = false
    let client: EngineClient | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    setView({ kind: 'connecting' })
    const connect = (tries: number) => {
      connectEngine({ restart: tries === 0 && attempt.restart })
        .then(async (connected) => {
          client = connected
          if (gone) return connected.close()
          void connected.closed.then(() => {
            if (gone) return
            setView((now) =>
              now.kind === 'ready' || now.kind === 'first-launch' ? { ...now, reconnecting: true } : now,
            )
            timer = setTimeout(() => connect(1), RETRY_MS[0])
          })
          const accounts = await connected.request('account.list', {})
          const settings = await connected.request('settings.get', {})
          const setup = needsSetup(accounts, settings, readSetup() !== null)
          if (gone) return
          // Connected again: what was open stays open.
          setView((now) =>
            now.kind === 'ready' || now.kind === 'first-launch'
              ? { ...now, client: connected, reconnecting: false }
              : { kind: setup ? 'first-launch' : 'ready', client: connected },
          )
        })
        .catch((error: unknown) => {
          if (gone) return
          if (error instanceof OtherVersionError) return setView({ kind: 'other-version', running: error.running })
          const wait = RETRY_MS[tries]
          if (tries > 0 && wait !== undefined) {
            timer = setTimeout(() => connect(tries + 1), wait)
            return
          }
          if (error instanceof EngineNotStartedError)
            return setView({ kind: 'failed', message: error.message, log: error.log })
          setView({
            kind: 'failed',
            message: tries > 0 ? `The connection to the engine was lost: ${messageOf(error)}` : messageOf(error),
          })
        })
    }
    connect(0)
    return () => {
      gone = true
      clearTimeout(timer)
      client?.close()
    }
  }, [attempt])

  if (view.kind === 'ready') {
    return (
      <>
        <Shell
          client={view.client}
          onShown={setShown}
          {...(view.unfinished && { onSetUp: () => setView({ kind: 'first-launch', client: view.client }) })}
        />
        {(view.reconnecting || (shown && shown !== view.client)) && <Reconnecting />}
      </>
    )
  }
  return (
    <div className={styles.window}>
      <WindowBar macOS={(bridge?.platform ?? 'darwin') === 'darwin'} />
      <main className={styles.panel}>
        {view.kind === 'first-launch' && (
          <FirstLaunch
            client={view.client}
            onDone={() => setView({ kind: 'ready', client: view.client })}
            onLook={() => setView({ kind: 'ready', client: view.client, unfinished: true })}
          />
        )}
        {view.kind === 'first-launch' && view.reconnecting && <Reconnecting />}
        {view.kind === 'connecting' && <Message title="Connecting to the engine…" />}
        {view.kind === 'failed' && (
          <Message
            title={view.log ? 'Vecdo could not start its engine' : 'Vecdo cannot reach its engine'}
            text={view.message}
          >
            <span className={styles.buttons}>
              {view.log && (
                <Button look="ghost" onClick={() => void bridge?.reveal(view.log ?? '')}>
                  Show the log
                </Button>
              )}
              <Button look="secondary" onClick={() => setAttempt({ count: attempt.count + 1, restart: false })}>
                Try again
              </Button>
            </span>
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

/** While the app connects to its engine again: a quiet line on top, and what is open stays as it is. */
function Reconnecting() {
  return (
    <p className={styles.reconnecting} role="status">
      <span className={styles.reconnectingDot} />
      Connecting to the engine again…
    </p>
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
