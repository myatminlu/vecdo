import type { EngineClient } from '@vecdo/client'
import {
  AT_ONCE,
  FULL_ACCESS_DEFAULTS,
  FULL_ACCESS_KEEPS,
  FULL_ACCESS_MEANS,
  FULL_PERMISSION_RISK,
  getsFullAccess,
  mergeGoesLive,
  type Project,
  questionsThen,
  type Settings,
  STAYS_SEEN,
  type Stays,
  StaysYours,
  staysIn,
  staysWords,
  whoHasFullAccess,
} from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Toggle } from '../parts/parts.tsx'
import { Choice, FixedValue, SettingsHeading, SettingsList, SettingsRow } from '../settings/rows.tsx'
import { MEANT_MS } from '../voice/presses.ts'
import styles from './FullAccess.module.css'
import risk from './FullPermission.module.css'
import type { Level } from './plan.ts'

// Full access for every project at once, in Settings › When to ask, as the owner asked on 2026-12-29: one choice, which
// tells how it is and how it will be before it takes effect, the projects that are left out, and what of it stays the
// user's own. What it means is the engine's, and its words are those of the protocol (full-access.ts there), so that the
// chat of Vecdo Bot, where one sentence does the same, says them too.

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What can stay the user's own, as its row is called: like the switches of full permission, so that "Nowhere" fits. */
const ROWS: { what: Stays; name: string }[] = [
  { what: 'merge', name: 'Merge only when I ask for it' },
  { what: 'deploy', name: 'Deploy only when I ask for it' },
  { what: 'publish', name: 'Publish and release only when I ask for it' },
]
const WHERE: Record<StaysYours, string> = { nowhere: 'Nowhere', web: 'In web frontends', all: 'In every project' }
/** So many projects are found faster by their name. */
const SEARCHED = 8

/** The projects with a web frontend, by their names, as the engine finds it in their files. `null` until it said so. */
function useWebFrontends(client: EngineClient, projects: readonly Project[]): string[] | null {
  const [web, setWeb] = useState<string[] | null>(null)
  const all = projects.map(({ id }) => id).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is looked at anew when a project comes or goes
  useEffect(() => {
    let gone = false
    client.request('project.frontends', {}).then(
      (found) => !gone && setWeb(found.map(({ projectId }) => projectId)),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client, all])
  return web && projects.filter(({ id }) => web.includes(id)).map(({ name }) => name)
}

/** The projects by their names, and those of them without Full access. This computer is none of them: only its own page says it. */
const splitUp = (projects: readonly Project[]) => {
  const those = projects.filter(({ computer }) => !computer).toSorted((a, b) => a.name.localeCompare(b.name))
  return { those, out: those.filter(({ access }) => access !== 'full') }
}

/** The projects that the user leaves out although every other one has Full access, for a list of settings. */
export function WithoutFullAccess({
  client,
  name,
  projects,
  run,
}: {
  client: EngineClient
  /** The name of the row, by what stands above it. */
  name: string
  projects: readonly Project[]
  /** Says on the page why it could not be done. */
  run: (does: Promise<unknown>) => void
}) {
  const [choosing, setChoosing] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const { those, out } = splitUp(projects)
  return (
    <>
      <SettingsRow
        name={name}
        wrap
        detail={
          out.length === 0
            ? 'Agents of a project that you leave out work in the data guard.'
            : `${out.map((one) => one.name).join(', ')}. Agents work in the data guard there.`
        }
        control={
          <Choice
            ref={button}
            name={name}
            label={out.length === 0 ? 'None' : `${out.length} left out`}
            open={choosing}
            onClick={() => setChoosing(!choosing)}
          />
        }
      />
      {choosing && (
        <Menu
          anchor={button}
          align="right"
          width={280}
          {...(those.length > SEARCHED ? { search: 'Find a project' } : {})}
          sections={[
            {
              key: 'left',
              heading: 'Agents work in the data guard in',
              searched: true,
              rows: those.map(({ id, name, access }) => ({
                ...{ key: id, name, selected: access !== 'full', toggles: true },
                onPick: () =>
                  run(client.request('project.access', { id, access: access === 'full' ? 'guarded' : 'full' })),
              })),
            },
          ]}
          onClose={() => {
            button.current?.focus()
            setChoosing(false)
          }}
        />
      )}
    </>
  )
}

/**
 * `null` for an engine from before it, which knows it only one by one. `level`: what the page chose above it. With `access`
 * this is the list of what stays the user's, and with `full` it says which projects have it, both without a switch of
 * their own, because the choice above is that switch. `yours`: rows of what always stays theirs, which begin that list,
 * so that nobody reads "Nowhere" first under "Still yours".
 */
export function FullAccessEverywhere({
  client,
  settings,
  projects,
  level = 'ask',
  yours,
}: {
  client: EngineClient
  settings: Settings
  projects: readonly Project[]
  level?: Level
  yours?: ReactNode
}) {
  const { fullAccess } = settings
  if (!fullAccess) return null
  return <Everywhere {...{ client, settings, fullAccess, projects, level, yours }} />
}

/**
 * Whether it stands on the page and not only where somebody looks for it: any project has it, or they keep something for
 * themselves there, which counts in every project whatever the level is.
 */
export const isFullAccessUsed = ({ fullAccess }: Settings, projects: readonly Project[]): boolean =>
  fullAccess !== undefined &&
  (fullAccess.all ||
    projects.some((one) => !one.computer && one.access === 'full') ||
    ROWS.some(({ what }) => fullAccess[what] !== FULL_ACCESS_DEFAULTS[what]))

function Everywhere({
  client,
  settings,
  fullAccess,
  projects,
  level,
  yours,
}: {
  client: EngineClient
  settings: Settings
  fullAccess: NonNullable<Settings['fullAccess']>
  projects: readonly Project[]
  level: Level
  yours: ReactNode
}) {
  /** What it means is told before it is turned on. */
  const [turning, setTurning] = useState(false)
  const [choosing, setChoosing] = useState<Stays | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const web = useWebFrontends(client, projects)
  const every = useRef<HTMLButtonElement>(null)
  const merge = useRef<HTMLButtonElement>(null)
  const deploy = useRef<HTMLButtonElement>(null)
  const publish = useRef<HTMLButtonElement>(null)
  const buttons = { merge, deploy, publish }
  const { those, out } = splitUp(projects)

  const run = (does: Promise<unknown>) => {
    setProblem(null)
    does.catch((error: unknown) => setProblem(messageOf(error)))
  }
  const change = (changes: Partial<typeof fullAccess>) => client.request('settings.set', { fullAccess: changes })
  /** What opened closes, and the keys go on where they were before it. */
  const closeMenu = () => {
    if (choosing) buttons[choosing].current?.focus()
    setChoosing(null)
  }
  const closeDialog = () => {
    every.current?.focus()
    setTurning(false)
  }
  const detailOf = (what: Stays) =>
    [staysIn(fullAccess[what], web), what === 'deploy' && mergeGoesLive(fullAccess)].filter(Boolean).join(' ')

  const sections: MenuSection[] = [
    {
      key: 'where',
      searched: false,
      rows: StaysYours.options.map((where) => ({
        ...{ key: where, name: WHERE[where], selected: choosing !== null && fullAccess[choosing] === where },
        onPick: () => {
          if (choosing && fullAccess[choosing] !== where) run(change({ [choosing]: where }))
        },
      })),
    },
  ]
  const title = level === 'access' ? 'Still yours' : 'Full access'
  return (
    <>
      <SettingsHeading title={title} />
      <SettingsList label={title}>
        {yours}
        {level !== 'access' && (
          <SettingsRow
            name={level === 'ask' ? 'Full access in every project' : 'Projects with Full access'}
            wrap
            detail={`${whoHasFullAccess(projects, fullAccess.all, true)}${out.length < those.length ? ` ${FULL_ACCESS_MEANS}` : ''}`}
            control={
              level === 'ask' ? (
                <Toggle
                  ref={every}
                  on={fullAccess.all}
                  label="Full access in every project"
                  onChange={(on) => (on ? setTurning(true) : run(change({ all: false })))}
                />
              ) : (
                <FixedValue>{`${those.length - out.length} of ${those.length}`}</FixedValue>
              )
            }
          />
        )}
        {level !== 'access' && fullAccess.all && <WithoutFullAccess {...{ client, projects, run }} name="But not in" />}
        {ROWS.map(({ what, name }) => (
          <SettingsRow
            key={what}
            name={name}
            wrap
            detail={detailOf(what)}
            control={
              <Choice
                ref={buttons[what]}
                name={name}
                label={WHERE[fullAccess[what]]}
                open={choosing === what}
                onClick={() => setChoosing(choosing === what ? null : what)}
              />
            }
          />
        ))}
      </SettingsList>
      {problem && <p className={styles.problem}>{problem}</p>}
      <p className={styles.note}>
        {STAYS_SEEN} You can also write all of this to Vecdo Bot in one sentence. One project alone is on its page in
        Settings.
      </p>
      {choosing && (
        <Menu
          key={choosing}
          anchor={buttons[choosing]}
          align="right"
          width={200}
          sections={sections}
          onClose={closeMenu}
        />
      )}
      {turning && (
        <GiveAll
          settings={settings}
          projects={projects}
          web={web}
          onConfirm={() => change({ all: true })}
          onClose={closeDialog}
        />
      )}
    </>
  )
}

/** The same question for who chose it above as the level of every project: also from "Ask me first", all in one. */
export function GiveEveryProject({
  client,
  ...given
}: {
  client: EngineClient
  settings: Settings
  projects: readonly Project[]
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  return <GiveAll {...given} web={useWebFrontends(client, given.projects)} level />
}

/**
 * How it is now, how it is then and what that means, right before it takes effect. The keys start on "Not now", so that
 * an Enter that was meant for the switch gives nothing, and no button takes the second press of a double click there.
 */
function GiveAll({
  settings,
  projects,
  web,
  level = false,
  onConfirm,
  onClose,
}: {
  settings: Settings
  projects: readonly Project[]
  web: readonly string[] | null
  /** Whether full permission comes with it where it is not on yet, whose risk is told too then. */
  level?: boolean
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), MEANT_MS)
    return () => clearTimeout(timer)
  }, [])
  const [now, then] = [whoHasFullAccess(projects, false), getsFullAccess(projects)]
  const stays = staysWords(settings.fullAccess, web)
  const more = level && settings.fullPermission !== true
  return (
    <Confirm
      title="Give every project Full access?"
      action="Give all of them Full access"
      cancel="Not now"
      look="primary"
      enter="cancel"
      ready={ready}
      says={[now, then, stays, more].join()}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <div className={styles.two}>
        <div className={styles.side}>
          <span className={styles.sideName}>Now</span>
          {now}
        </div>
        <div className={styles.side}>
          <span className={styles.sideName}>Then</span>
          {then}
        </div>
      </div>
      <div className={risk.risk}>
        {more && (
          <p>
            Agents never stop for a permission any more. <b>{FULL_PERMISSION_RISK.lead}</b> {FULL_PERMISSION_RISK.text}
          </p>
        )}
        <p>{FULL_ACCESS_MEANS}</p>
      </div>
      <p>{FULL_ACCESS_KEEPS}</p>
      {more && (
        <p>
          {questionsThen(settings)} {AT_ONCE}
        </p>
      )}
      <p>
        {stays ? (
          <b className={styles.stays}>{stays}</b>
        ) : (
          'Nothing of merging, deploying and publishing stays yours. You choose that on this page, before or after.'
        )}
      </p>
      <p className={styles.quiet}>
        An agent that works now keeps its guard until its answer ends. Turn it off again at any time in Settings › When
        to ask.
      </p>
    </Confirm>
  )
}
