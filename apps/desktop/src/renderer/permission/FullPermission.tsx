import type { EngineClient } from '@vecdo/client'
import {
  ASK_ME_FIRST,
  ASK_ME_FIRST_IS,
  AT_ONCE,
  beginning,
  doneAnyway,
  FULL_ACCESS_IS,
  FULL_ACCESS_MEANS,
  FULL_ACCESS_NAME,
  FULL_PERMISSION,
  FULL_PERMISSION_IS,
  FULL_PERMISSION_RISK,
  hasFullPermission,
  namesOf,
  ON_NOW,
  type Project,
  questionsThen,
  type Settings,
  STILL_GUARDED,
  staysWords,
  stillAsking,
  unguardedWords,
} from '@vecdo/protocol'
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from 'react'
import iconClock from '../assets/icon-clock.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconShield from '../assets/icon-shield-16.svg'
import iconYou from '../assets/icon-you.svg'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu } from '../parts/Menu.tsx'
import { Icon } from '../parts/parts.tsx'
import { MEANT_MS } from '../voice/presses.ts'
import styles from './FullPermission.module.css'
import { asksOnly, isToldNext, type Level, levelOf, stillYours, toLevel, toldNow } from './plan.ts'

/** What the window knows of full permission and what can be done with it. `null` where nobody can, like in a preview. */
export const PermissionHere = createContext<{
  settings: Settings | null
  /** Whether the agent of a chat works with it. */
  isOn: (chatId: string) => boolean
  /** Says it for one project alone: on, off, or `null` as in Settings. */
  change: (projectId: string, on: boolean | null) => Promise<unknown>
  /** Has the agents of one project ask first: with neither of the two, because with Full access they ask about little. */
  askFirst: (project: Project) => Promise<unknown>
  /** Opens Settings › When to ask. */
  openSettings: () => void
  /** Opens the log of what went without asking, of one chat or of all. */
  openLog: (chatId: string | null) => void
  /** Opens Settings › Decider, which may merge what is green. */
  openDecider?: () => void
} | null>(null)

/**
 * The risk in plain words. `projects`: those that have no data guard are named. `fullAccess`: what stays theirs there.
 * `level`: with `access` no project has that guard but those that are left out, so only they are named.
 */
export function Risk({
  projects,
  fullAccess,
  level = 'full',
}: {
  projects: readonly Project[]
  fullAccess?: Settings['fullAccess'] | undefined
  level?: Level
}) {
  const open = unguardedWords(projects, fullAccess)
  const held = projects.filter(({ access, computer }) => access !== 'full' && !computer)
  return (
    <div className={styles.risk}>
      <p>
        <b>{FULL_PERMISSION_RISK.lead}</b> {FULL_PERMISSION_RISK.text}
      </p>
      {level === 'access' ? (
        <p>
          <b>Every project has Full access{held.length > 0 && `, but ${namesOf(held)}`}.</b> {FULL_ACCESS_MEANS}
        </p>
      ) : (
        <p>
          {STILL_GUARDED} {open && <b>{open}</b>}
        </p>
      )}
    </div>
  )
}

/**
 * The same place while agents ask first, for the projects of which that is not true: Full access holds nobody there and
 * asks about little. Nothing where no project has it. One that has full permission of its own asks about nothing, so it
 * is none of them: it stands with what is different.
 */
export function AsksLess({ settings, projects }: { settings: Settings; projects: readonly Project[] }) {
  const those = projects.filter(({ computer }) => !computer)
  const held = those.filter(({ access }) => access !== 'full')
  const free = those.filter(({ access }) => access === 'full')
  const open = free.filter((one) => !hasFullPermission(settings, one))
  const never = free.filter((one) => hasFullPermission(settings, one))
  const all = settings.fullAccess?.all === true
  if (open.length === 0 && !all) return null
  const who = all
    ? `Every project has Full access${held.length > 0 ? `, but ${namesOf(held)}` : ''}.`
    : `${namesOf(open)} ${open.length === 1 ? 'has' : 'have'} Full access.`
  return (
    <div className={`${styles.risk} ${styles.under}`}>
      <p>
        <b>{who}</b> {asksOnly(settings)}{' '}
        {all && never.length > 0 && `In ${namesOf(never)} they never ask, as you set it there. `}
        {all && 'Turn it off below, under Full access.'}
      </p>
    </div>
  )
}

/** The levels as they are called, and what each is. */
const WAYS: Record<Level, { name: string; is: string }> = {
  ask: { name: ASK_ME_FIRST, is: ASK_ME_FIRST_IS },
  full: { name: FULL_PERMISSION, is: FULL_PERMISSION_IS },
  access: { name: FULL_ACCESS_NAME, is: FULL_ACCESS_IS },
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

/**
 * How much agents do by themselves: rows of which one is chosen, or none before the user has said it, from the least to
 * the most.
 */
export function Ways<Way extends Level>({
  value,
  among,
  recommended = false,
  atOnce = false,
  onChange,
}: {
  value: Way | null
  /** Those that can be chosen here. */
  among: readonly Way[]
  /** Says which one Vecdo recommends, where the user chooses for the first time. */
  recommended?: boolean
  /** Whether a choice counts or asks right away: then the arrows only go to one, as the mouse does, and Space chooses it. */
  atOnce?: boolean
  onChange: (value: Way) => void
}) {
  const group = useId()
  const goTo = (event: KeyboardEvent) => {
    const by = STEPS[event.key]
    if (!by) return
    event.preventDefault()
    const all = [...event.currentTarget.querySelectorAll('input')]
    all.at((all.indexOf(event.target as HTMLInputElement) + by) % all.length)?.focus()
  }
  return (
    <div
      className={styles.ways}
      role="radiogroup"
      aria-label="How much agents do by themselves"
      {...(atOnce ? { 'aria-describedby': `${group}keys`, onKeyDown: goTo } : {})}
    >
      {among.map((way) => (
        <label key={way} className={styles.way}>
          <input
            type="radio"
            className={styles.radio}
            name={group}
            checked={value === way}
            onChange={() => onChange(way)}
          />
          <span className={styles.wayText}>
            <span className={styles.wayName}>{WAYS[way].name}</span>
            <span className={styles.wayIs}>{WAYS[way].is}</span>
          </span>
          {recommended && way === 'full' && <span className={styles.recommended}>Recommended</span>}
        </label>
      ))}
      {atOnce && (
        <span id={`${group}keys`} hidden>
          The arrows go through them, and Space chooses.
        </span>
      )}
    </div>
  )
}

const YOURS = { yours: iconYou, later: iconClock, done: iconShield }

/** What stays the user's, and what goes on without them, for who begins with full permission. */
export function StillYours({ settings }: { settings: Pick<Settings, 'answerAfter' | 'askBefore'> }) {
  return (
    <ul className={styles.yours}>
      {stillYours(settings).map(({ look, text }) => (
        <li key={text} className={styles.yoursOne}>
          <Icon src={YOURS[look]} size={14} colour="var(--status-waiting)" />
          <span>{text}</span>
        </li>
      ))}
    </ul>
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
  to = 'full',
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
  /** What agents may do then in every project. With `full`, who had Full access everywhere has it no more. */
  to?: Level
  onCancel?: () => void
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  const ready = useReady()
  // Where Full access is, a merge or a release needs nobody's words, but for what they keep for themselves.
  const free = only ? only.access === 'full' : to === 'access'
  const more = free ? staysWords(settings.fullAccess, null) : doneAnyway(settings.askBefore, settings.fullAccess)
  const takesAccess = !only && to === 'full' && settings.fullAccess?.all === true
  return (
    <Confirm
      title={title}
      action={to === 'access' ? 'Use Full access' : 'Use full permission'}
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
      <Risk projects={only ? [only] : takesAccess ? [] : projects} fullAccess={settings.fullAccess} level={to} />
      {takesAccess && (
        <p>
          <b>Full access in every project goes off by this:</b> agents work in the data guard again, but where a project
          has Full access by itself. One that works now goes on without it until its answer ends.
        </p>
      )}
      <ul className={styles.points}>
        <Point look="done">
          <b>Undo for 7 days</b> for files and git history, which Vecdo keeps first where it can.
        </Point>
        <Point look="words">
          <b>Nothing to press.</b>{' '}
          {free
            ? 'Agents merge, deploy and release by themselves. A command that deletes what nothing brings back runs only when you asked for it in your own words.'
            : 'Production, releases, the main branch and what nothing brings back happen only when you asked for it in your own words.'}{' '}
          Else the agent leaves it out and goes on, and Vecdo shows you the step once, with why. Mostly a “yes” is
          enough then. {more && <b>{more}</b>}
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
  // Where they gave every project Full access before, that stays, and its risk is told: nobody takes it back by this.
  const to = levelOf({ ...settings, fullPermission: true })
  return (
    <TurnOn
      title="Agents can now work without asking you"
      settings={settings}
      projects={projects}
      cancel="Keep asking me"
      to={to}
      onCancel={() => client.request('settings.set', { fullPermission: false })}
      onConfirm={() => client.request('settings.set', toLevel(to, settings))}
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

/**
 * What the box of a message says of a project whose agents do not stop, by whether a data guard holds them. `ask`: what
 * goes besides when they ask first there.
 */
const HERE: Record<Project['access'], { name: string; is: string; heading: string; ask?: string }> = {
  guarded: { name: FULL_PERMISSION, is: FULL_PERMISSION_IS, heading: 'Agents here do not stop for a permission' },
  full: {
    name: FULL_ACCESS_NAME,
    is: 'Agents never stop for a permission, and no data guard holds them. Those that Vecdo Bot leads keep its minimum guard.',
    heading: 'Agents here do not stop, and no data guard holds them',
    ask: 'Full access goes off here too. An agent at work goes on without the data guard until its answer ends.',
  },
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
  /** How the project was when they pressed what could not be done, at least not all of it. */
  const [problem, setProblem] = useState<Project['access'] | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  if (!here || !project || !(chatId ? here.isOn(chatId) : hasFullPermission(here.settings, project))) return null
  const { name, is, heading, ask } = HERE[project.access]
  const failed =
    problem === 'full' && project.access !== 'full'
      ? 'Full access is off here now, but agents still do not ask you first.'
      : 'It could not be changed.'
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
        title={problem ? `${failed} Open Settings › When to ask.` : `${is} ${FULL_PERMISSION_RISK.lead}`}
        onClick={() => setOpen(!open)}
      >
        <Icon src={iconShield} size={14} colour="currentColor" />
        <span className={styles.chipName}>{name}</span>
      </button>
      {open && (
        <Menu
          anchor={button}
          width={300}
          sections={[
            {
              key: 'permission',
              heading,
              searched: false,
              rows: [
                {
                  key: 'ask',
                  icon: iconInbox,
                  name: 'Ask me first in this project',
                  ...(ask ? { note: ask } : {}),
                  onPick: pick(() => {
                    setProblem(null)
                    here.askFirst(project).catch(() => setProblem(project.access))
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
