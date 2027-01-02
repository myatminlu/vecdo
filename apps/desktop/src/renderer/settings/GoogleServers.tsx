import {
  GOOGLE_CLIENT_PAGE,
  GOOGLE_SERVERS,
  type GoogleServer,
  googleServerAt,
  type McpServer,
  type Params,
} from '@vecdo/protocol'
import { type ReactNode, useRef, useState } from 'react'
import { bridge } from '../engine.ts'
import { BeginOrCancel } from '../parts/BeginOrCancel.tsx'
import { Button, CheckBox } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './GoogleServers.module.css'
import { freeName, googleLeft } from './plan.ts'
import form from './SkillsPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const openPage = (url: string) => (bridge ? void bridge.open(url) : void window.open(url, '_blank', 'noopener'))

/** What each can do, which is what its one scope allows. */
const CAN: Record<string, string> = {
  gmail: 'Reads your mail. It cannot send, change or delete.',
  'google-calendar': 'Reads your events. It cannot make or change any.',
}

/**
 * Gmail and Google Calendar, which sign in with an OAuth client of the user's own Google Cloud project, as the owner
 * decided on 2026-12-09. One client serves both, and Google shows its secret only once, so both are added at once, and
 * one that comes later uses the client of the one that is here.
 */
export function AddGoogle({
  state,
  servers,
  children,
  onCancel,
  onAdded,
}: {
  state: EngineState
  servers: McpServer[]
  /** The choice of what to add, above the rest. */
  children: ReactNode
  onCancel: () => void
  onAdded: (added: McpServer[]) => void
}) {
  const now = googleLeft(servers)
  /** What the form shows while it adds, when the first of two is here already and the other not yet. */
  const [busyWith, setBusyWith] = useState<typeof now | null>(null)
  const { left, here } = busyWith ?? now
  const [unticked, setUnticked] = useState<Set<string>>(new Set())
  /** Another client than that of the server that is here, like when that one was pasted wrong. */
  const [another, setAnother] = useState(false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  /** The ones added so far, when a later one failed: the user signs in to all of them. */
  const added = useRef<McpServer[]>([])
  /** The id of each, made once, so that trying again adds nothing twice. */
  const ids = useRef(new Map<string, string>())

  const chosen = left.filter(({ name }) => !unticked.has(name))
  const shares = here !== null && !another
  const tick = (name: string, on: boolean) =>
    setUnticked((before) => {
      const next = new Set(before)
      if (on) next.delete(name)
      else next.add(name)
      return next
    })

  const add = async () => {
    setProblem(null)
    if (!shares && (!clientId.trim() || !clientSecret.trim()))
      return setProblem('Paste the client ID and the client secret from Google’s page.')
    setBusyWith({ left, here })
    let client: Params<'mcp.add'>['client'] = shares
      ? { of: here.id }
      : { id: clientId.trim(), secret: clientSecret.trim() }
    try {
      for (const google of chosen) {
        const id = ids.current.get(google.name) ?? crypto.randomUUID()
        ids.current.set(google.name, id)
        const name = freeName(google.name, servers)
        const server: McpServer = await state.client.request('mcp.add', { id, name, url: google.url, client })
        added.current.push(server)
        // The engine has the secret now, so that it goes there only once.
        client = { of: server.id }
      }
      setClientSecret('')
      onAdded(added.current)
    } catch (error) {
      setProblem(messageOf(error))
      setBusyWith(null)
    }
  }

  return (
    <form
      className={form.add}
      onSubmit={(event) => {
        event.preventDefault()
        void add()
      }}
    >
      {children}
      {left.length === 0 ? (
        <p className={styles.words}>Gmail and Google Calendar are here already.</p>
      ) : (
        <>
          <Choice left={left} chosen={chosen} onTick={tick} />
          {shares ? (
            <p className={styles.words}>
              It uses the client that you made for {googleServerAt(here.url, GOOGLE_SERVERS)?.label}, with the same
              Google Account.{' '}
              <button type="button" className={styles.link} onClick={() => setAnother(true)}>
                Use another client
              </button>
            </p>
          ) : (
            <Steps
              clientId={clientId}
              clientSecret={clientSecret}
              onClientId={setClientId}
              onClientSecret={setClientSecret}
            />
          )}
        </>
      )}
      {problem && <p className={form.error}>{problem}</p>}
      <div className={form.buttons}>
        <span className={styles.note}>
          {chosen.length > 1
            ? 'Then Google asks you twice, once for each.'
            : chosen.length === 1 && 'Then Google asks you.'}
        </span>
        <Button look="ghost" onClick={onCancel} disabled={busyWith !== null}>
          Cancel
        </Button>
        {left.length > 0 && (
          <Button type="submit" disabled={busyWith !== null || chosen.length === 0}>
            {busyWith ? 'Adding…' : 'Add and sign in'}
          </Button>
        )}
      </div>
    </form>
  )
}

/** Which of the two Vecdo may read. */
function Choice({
  left,
  chosen,
  onTick,
}: {
  left: GoogleServer[]
  chosen: GoogleServer[]
  onTick: (name: string, on: boolean) => void
}) {
  return (
    <fieldset className={styles.choice} aria-label="What Vecdo may read">
      {left.map(({ name, label }) => (
        <label key={name} className={styles.tick} htmlFor={`google-${name}`}>
          <CheckBox
            id={`google-${name}`}
            checked={chosen.some((each) => each.name === name)}
            onChange={(on) => onTick(name, on)}
          />
          <span>
            <span className={styles.name}>{label}</span>
            <span className={styles.can}>{CAN[name]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/** How the user makes the client at Google, as its page was on 2026-12-19, and where they paste it. */
function Steps({
  clientId,
  clientSecret,
  onClientId,
  onClientSecret,
}: {
  clientId: string
  clientSecret: string
  onClientId: (id: string) => void
  onClientSecret: (secret: string) => void
}) {
  return (
    <ol className={styles.steps}>
      <li className={styles.step}>
        <p className={styles.words}>
          Google lets only an app of your own read your mail. Its page makes one for you, free of charge. Sign in there
          with the account that Vecdo reads: <b>no other account can use it</b>.
        </p>
        <div>
          <Button look="secondary" onClick={() => openPage(GOOGLE_CLIENT_PAGE)}>
            Open Google’s page
          </Button>
        </div>
      </li>
      <li className={styles.step}>
        <p className={styles.words}>
          There, choose <b>Create a new project</b>, give it a name, keep <b>Use this client for an AI-powered agent</b>{' '}
          on, agree to the policy and press <b>Continue</b>.
        </p>
      </li>
      <li className={styles.step}>
        <p className={styles.words}>
          Copy both from <b>OAuth client created</b>. Google shows the secret only this once.
        </p>
        <label className={form.field}>
          <span className={form.label}>Client ID</span>
          <input
            className={form.inputCode}
            placeholder="1234-abc.apps.googleusercontent.com"
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            onChange={(event) => onClientId(event.target.value)}
          />
        </label>
        <label className={form.field}>
          <span className={form.label}>Client secret</span>
          <input
            className={form.inputCode}
            type="password"
            placeholder="Kept in the keychain, never given to an agent"
            autoComplete="off"
            value={clientSecret}
            onChange={(event) => onClientSecret(event.target.value)}
          />
        </label>
      </li>
    </ol>
  )
}

/** Above the servers while the page of Google is open in the browser, which may never come back from there. */
export function WaitingForGoogle({
  state,
  server,
  onProblem,
}: {
  state: EngineState
  server: McpServer
  onProblem: (problem: string) => void
}) {
  const google = googleServerAt(server.url, GOOGLE_SERVERS)
  if (!google || !server.signingIn) return null
  return (
    <div className={styles.waiting}>
      <span className={styles.waitingText} role="status">
        <span className={styles.name}>Waiting for Google in your browser: {google.label}</span>
        <span className={styles.can}>
          Does Google say <code>client_user_mismatch</code>? Only the account that made the client can sign in. Cancel,
          sign in again and choose that one.
        </span>
      </span>
      <BeginOrCancel
        runs
        begin="Sign in"
        onBegin={() => {}}
        onCancel={() =>
          state.client.request('mcp.stopLogin', { id: server.id, all: true }).then(
            () => {},
            (error: unknown) => onProblem(messageOf(error)),
          )
        }
      />
    </div>
  )
}

/** Before a server of Google goes: what only the user can end, in their Google Account. */
export function RemovedAtGoogle() {
  return (
    <span className={styles.note}>
      Vecdo forgets its sign-in and its client. What you allowed at Google ends in{' '}
      <button
        type="button"
        className={styles.link}
        onClick={() => openPage('https://myaccount.google.com/permissions')}
      >
        your Google Account
      </button>
      .
    </span>
  )
}
