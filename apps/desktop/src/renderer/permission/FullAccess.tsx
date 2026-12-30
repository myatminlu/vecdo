import type { EngineClient } from '@vecdo/client'
import {
  FULL_ACCESS_KEEPS,
  FULL_ACCESS_MEANS,
  getsFullAccess,
  mergeGoesLive,
  type Project,
  type Settings,
  STAYS_SEEN,
  type Stays,
  StaysYours,
  staysIn,
  staysWords,
  whoHasFullAccess,
} from '@vecdo/protocol'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Toggle } from '../parts/parts.tsx'
import { Choice, SettingsHeading, SettingsList, SettingsRow } from '../settings/rows.tsx'
import { MEANT_MS } from '../voice/presses.ts'
import styles from './FullAccess.module.css'
import risk from './FullPermission.module.css'

// Full access for every project at once, in Settings › When to ask, as the owner asked on 2026-12-29: one switch, which
// tells how it is and how it will be before it takes effect, the projects that are left out, and what of it stays the
// user's own. What it means is the engine's, and its words are those of the protocol (full-access.ts there), so that the
// chat of Vecdo Bot, where one sentence does the same, says them too.

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What can stay the user's own, as its row is called. */
const ROWS: { what: Stays; name: string }[] = [
  { what: 'merge', name: 'Merging stays yours' },
  { what: 'deploy', name: 'Deploying stays yours' },
  { what: 'publish', name: 'Publishing and releasing stay yours' },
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

/** `null` for an engine from before it, which knows it only one by one. */
export function FullAccessEverywhere({
  client,
  settings,
  projects,
}: {
  client: EngineClient
  settings: Settings
  projects: readonly Project[]
}) {
  const { fullAccess } = settings
  if (!fullAccess) return null
  return <Everywhere client={client} settings={settings} fullAccess={fullAccess} projects={projects} />
}

function Everywhere({
  client,
  settings,
  fullAccess,
  projects,
}: {
  client: EngineClient
  settings: Settings
  fullAccess: NonNullable<Settings['fullAccess']>
  projects: readonly Project[]
}) {
  /** What it means is told before it is turned on. */
  const [turning, setTurning] = useState(false)
  const [choosing, setChoosing] = useState<Stays | 'left' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const web = useWebFrontends(client, projects)
  const every = useRef<HTMLButtonElement>(null)
  const left = useRef<HTMLButtonElement>(null)
  const merge = useRef<HTMLButtonElement>(null)
  const deploy = useRef<HTMLButtonElement>(null)
  const publish = useRef<HTMLButtonElement>(null)
  const buttons = { left, merge, deploy, publish }
  const those = projects.filter(({ computer }) => !computer).toSorted((a, b) => a.name.localeCompare(b.name))
  const out = those.filter(({ access }) => access !== 'full')
  const isAnywhere = those.some(({ access }) => access === 'full')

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

  const sections: MenuSection[] =
    choosing === 'left'
      ? [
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
        ]
      : [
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
  return (
    <>
      <SettingsHeading title="Full access" />
      <SettingsList label="Full access">
        <SettingsRow
          name="Full access in every project"
          wrap
          detail={`${whoHasFullAccess(projects, fullAccess.all, true)}${isAnywhere ? ` ${FULL_ACCESS_MEANS}` : ''}`}
          control={
            <Toggle
              ref={every}
              on={fullAccess.all}
              label="Full access in every project"
              onChange={(on) => (on ? setTurning(true) : run(change({ all: false })))}
            />
          }
        />
        {fullAccess.all && (
          <SettingsRow
            name="But not in"
            wrap
            detail={
              out.length === 0
                ? 'Agents of a project that you leave out work in the data guard.'
                : `${out.map(({ name }) => name).join(', ')}. Agents work in the data guard there.`
            }
            control={
              <Choice
                ref={left}
                name="But not in"
                label={out.length === 0 ? 'None' : `${out.length} left out`}
                open={choosing === 'left'}
                onClick={() => setChoosing(choosing === 'left' ? null : 'left')}
              />
            }
          />
        )}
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
          anchor={buttons[choosing] as RefObject<HTMLButtonElement | null>}
          align="right"
          width={choosing === 'left' ? 280 : 200}
          {...(choosing === 'left' && those.length > SEARCHED ? { search: 'Find a project' } : {})}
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

/**
 * How it is now, how it is then and what that means, right before it takes effect. The keys start on "Not now", so that
 * an Enter that was meant for the switch gives nothing, and no button takes the second press of a double click there.
 */
function GiveAll({
  settings,
  projects,
  web,
  onConfirm,
  onClose,
}: {
  settings: Settings
  projects: readonly Project[]
  web: readonly string[] | null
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
  return (
    <Confirm
      title="Give every project Full access?"
      action="Give all of them Full access"
      cancel="Not now"
      look="primary"
      enter="cancel"
      ready={ready}
      says={[now, then, stays].join()}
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
        <p>{FULL_ACCESS_MEANS}</p>
      </div>
      <p>{FULL_ACCESS_KEEPS}</p>
      <p>
        {stays ? (
          <b className={styles.stays}>{stays}</b>
        ) : (
          'Nothing of merging, deploying and publishing stays yours. You choose that under the switch, before or after.'
        )}
      </p>
      <p className={styles.quiet}>
        An agent that works now keeps its guard until its answer ends. Turn it off again at any time in Settings › When
        to ask.
      </p>
    </Confirm>
  )
}
