import type { EngineClient } from '@vecdo/client'
import {
  ASK_ME_FIRST,
  ASK_ME_FIRST_IS,
  AT_ONCE,
  beginning,
  doneAnyway,
  FULL_PERMISSION,
  FULL_PERMISSION_IS,
  FULL_PERMISSION_RISK,
  hasFullPermission,
  ON_NOW,
  type Project,
  questionsThen,
  type Settings,
  STILL_GUARDED,
  stillAsking,
  turningOn,
  unguardedWords,
} from '@vecdo/protocol'
import { createContext, type ReactNode, useContext, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import iconClock from '../assets/icon-clock.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconShield from '../assets/icon-shield-16.svg'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu } from '../parts/Menu.tsx'
import { Icon } from '../parts/parts.tsx'
import { MEANT_MS } from '../voice/presses.ts'
import styles from './FullPermission.module.css'
import { isToldNext, toldNow } from './plan.ts'

/** What the window knows of full permission and what can be done with it. `null` where nobody can, like in a preview. */
export const PermissionHere = createContext<{
  settings: Settings | null
  /** Whether the agent of a chat works with it. */
  isOn: (chatId: string) => boolean
  /** Says it for one project alone: on, off, or `null` as in Settings. */
  change: (projectId: string, on: boolean | null) => Promise<unknown>
  /** Opens Settings › When to ask. */
  openSettings: () => void
  /** Opens the log of what went without asking, of one chat or of all. */
  openLog: (chatId: string | null) => void
} | null>(null)

/** The risk in plain words. `projects`: those that have no data guard are named. `fullAccess`: what stays theirs there. */
export function Risk({
  projects,
  fullAccess,
}: {
  projects: readonly Project[]
  fullAccess?: Settings['fullAccess'] | undefined
}) {
  const open = unguardedWords(projects, fullAccess)
  return (
    <div className={styles.risk}>
      <p>
        <b>{FULL_PERMISSION_RISK.lead}</b> {FULL_PERMISSION_RISK.text}
      </p>
      <p>
        {STILL_GUARDED} {open && <b>{open}</b>}
      </p>
    </div>
  )
}

/** Full permission or Ask me first, as two rows of which one is chosen, or none before the user has said it. */
export function Ways({
  value,
  recommended = false,
  onChange,
}: {
  value: 'full' | 'ask' | null
  /** Says which one Vecdo recommends, where the user chooses for the first time. */
  recommended?: boolean
  onChange: (value: 'full' | 'ask') => void
}) {
  const group = useId()
  const ways = [
    { way: 'full', name: FULL_PERMISSION, is: FULL_PERMISSION_IS },
    { way: 'ask', name: ASK_ME_FIRST, is: ASK_ME_FIRST_IS },
  ] as const
  return (
    <div className={styles.ways} role="radiogroup" aria-label="When agents ask">
      {ways.map(({ way, name, is }) => (
        <label key={way} className={styles.way}>
          <input
            type="radio"
            className={styles.radio}
            name={group}
            checked={value === way}
            onChange={() => onChange(way)}
          />
          <span className={styles.wayText}>
            <span className={styles.wayName}>{name}</span>
            <span className={styles.wayIs}>{is}</span>
          </span>
          {recommended && way === 'full' && <span className={styles.recommended}>Recommended</span>}
        </label>
      ))}
    </div>
  )
}

/**
 * Tells the risk before full permission takes effect, for every project or for one. Nothing in it is chosen with a key
 * that the user meant for something else: no button has the keys, and at first none can be pressed.
 */
export function TurnOn({
  title,
  settings,
  projects,
  cancel,
  only = null,
  onCancel,
  onConfirm,
  onClose,
}: {
  title: string
  settings: Settings
  projects: readonly Project[]
  /** The words of the button that leaves it as it is. */
  cancel: string
  /** For this project alone. */
  only?: Project | null
  onCancel?: () => void
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  const ready = useReady()
  const done = doneAnyway(settings.askBefore, settings.fullAccess)
  return (
    <Confirm
      title={title}
      action="Use full permission"
      cancel={cancel}
      look="primary"
      enter={false}
      ready={ready}
      {...(onCancel && ready ? { onCancel } : {})}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>
        {only ? `In ${only.name} agents` : 'Agents'} run scripts, delete temporary files and push their own branch by
        themselves, until they are done.
      </p>
      <Risk projects={only ? [only] : projects} fullAccess={settings.fullAccess} />
      <ul className={styles.points}>
        <Point look="done">
          <b>Undo for 7 days</b> for files and git history, which Vecdo keeps first where it can.
        </Point>
        <Point look="words">
          <b>Nothing to press.</b> Production, releases, the main branch and what nothing brings back happen only when
          you asked for it in your own words. Else the agent leaves it out and goes on, and Vecdo shows you the step
          once, with why. Mostly a “yes” is enough then. {done && <b>{done}</b>}
        </Point>
        <Point look="done">
          <b>Everything is written down</b> in the Decision Box: what was done without asking, when and by which task.
        </Point>
        {!only && <Point look="asked">{questionsThen(settings)}</Point>}
      </ul>
      <p className={styles.quiet}>
        {AT_ONCE} Change it at any time in Settings › When to ask, for every project or for one.
      </p>
    </Confirm>
  )
}

/** Whether a dialog that came by itself has stood long enough that a press or a key can be meant for it. */
function useReady(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), MEANT_MS)
    return () => clearTimeout(timer)
  }, [])
  return ready
}

function Point({ look, children }: { look: 'done' | 'words' | 'asked'; children: ReactNode }) {
  return (
    <li className={styles.point}>
      <span className={`${styles.dot} ${styles[look]}`} />
      <span>{children}</span>
    </li>
  )
}

/**
 * For who has Vecdo from before full permission. As the owner decided on 2026-12-27, it is on for them after the update,
 * once: this window turns it on when it opens, so that nothing goes on by it before somebody can read of it, and tells
 * them in the same moment. The engine refuses it where the user has said already how it shall be. Where it is still not
 * said then, the window asks, as it did at first: Esc says nothing, and it comes again with the next start of the app.
 */
export function FullPermissionNotice({
  client,
  settings,
  projects,
}: {
  client: EngineClient
  settings: Settings
  projects: readonly Project[]
}) {
  const [later, setLater] = useState(false)
  const [refused, setRefused] = useState(false)
  const isNew = isToldNext(settings)
  const begin = useEffectEvent(() => {
    client.request('permission.begin', beginning(settings)).catch(() => setRefused(true))
  })
  useEffect(() => {
    if (isNew) begin()
  }, [isNew])
  if (later) return null
  const began = toldNow(settings)
  if (began)
    return (
      <OnNow
        client={client}
        settings={settings}
        projects={projects}
        asks={began.asks.length}
        onClose={() => setLater(true)}
      />
    )
  if (!isNew || !refused) return null
  return (
    <TurnOn
      title="Agents can now work without asking you"
      settings={settings}
      projects={projects}
      cancel="Keep asking me"
      onCancel={() => client.request('settings.set', { fullPermission: false })}
      onConfirm={() => client.request('settings.set', turningOn(settings))}
      onClose={() => setLater(true)}
    />
  )
}

/**
 * The notice after an update, once: what has changed, what nobody asks any more and what they still do, with a button
 * that turns it off at once. It is on already, so closing it, with whatever, leaves it on.
 */
function OnNow({
  client,
  settings,
  projects,
  asks,
  onClose,
}: {
  client: EngineClient
  settings: Settings
  projects: readonly Project[]
  /** How many chats still ask, because something waited there. */
  asks: number
  onClose: () => void
}) {
  const ready = useReady()
  const done = doneAnyway(settings.askBefore, settings.fullAccess)
  const still = stillAsking(asks)
  const close = () => {
    // A key that was meant for what was there before closes nothing that comes only once.
    if (!ready) return
    // What the engine does not hear now, it shows again with the next start.
    client.request('permission.told', {}).catch(() => {})
    onClose()
  }
  return (
    <Confirm
      title={ON_NOW.title}
      action="Got it"
      cancel="Turn it off"
      look="primary"
      enter={false}
      ready={ready}
      {...(ready ? { onCancel: () => client.request('settings.set', { fullPermission: false }) } : {})}
      onConfirm={async () => {}}
      onClose={close}
    >
      <p>{ON_NOW.lead}</p>
      <Risk projects={projects} fullAccess={settings.fullAccess} />
      <ul className={styles.points}>
        <Point look="done">
          <b>{ON_NOW.notAsked.lead}</b> {ON_NOW.notAsked.text}
        </Point>
        <Point look="words">
          <b>{ON_NOW.words.lead}</b> {ON_NOW.words.text} {done && <b>{done}</b>}
        </Point>
        <Point look="asked">
          <b>{ON_NOW.yours.lead}</b> {ON_NOW.yours.text}
        </Point>
        <Point look="asked">{questionsThen(settings)}</Point>
        <Point look="done">
          <b>Everything is written down</b> in the Decision Box: what was done without asking, when and by which task.
        </Point>
      </ul>
      <p className={styles.quiet}>
        {ON_NOW.nothingRan} {still && <b>{still} </b>}Closing this leaves it on. Turn it off here now, or at any time in
        Settings › When to ask, for every project or for one.
      </p>
    </Confirm>
  )
}

/** In the box of a message, while it is on there: that agents here do not stop, and how to have them ask. */
export function PermissionChip({
  project,
  chatId = null,
}: {
  project: Project | null
  /** The chat that the message goes to, whose log it opens. */
  chatId?: string | null
}) {
  const here = useContext(PermissionHere)
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  if (!here || !project || !(chatId ? here.isOn(chatId) : hasFullPermission(here.settings, project))) return null
  const pick = (does: () => void) => () => {
    setOpen(false)
    does()
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.chip}
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          problem
            ? 'It could not be changed. Open Settings › When to ask.'
            : `${FULL_PERMISSION_IS} ${FULL_PERMISSION_RISK.lead}`
        }
        onClick={() => setOpen(!open)}
      >
        <Icon src={iconShield} size={14} colour="currentColor" />
        <span className={styles.chipName}>{FULL_PERMISSION}</span>
      </button>
      {open && (
        <Menu
          anchor={button}
          width={300}
          sections={[
            {
              key: 'permission',
              heading: 'Agents here do not stop for a permission',
              searched: false,
              rows: [
                {
                  key: 'ask',
                  icon: iconInbox,
                  name: 'Ask me first in this project',
                  onPick: pick(() => {
                    setProblem(false)
                    here.change(project.id, false).catch(() => setProblem(true))
                  }),
                },
                {
                  key: 'log',
                  icon: iconClock,
                  name: 'What was done without asking',
                  onPick: pick(() => here.openLog(chatId)),
                },
                { key: 'settings', icon: iconSettings, name: 'When to ask…', onPick: pick(here.openSettings) },
              ],
            },
          ]}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
