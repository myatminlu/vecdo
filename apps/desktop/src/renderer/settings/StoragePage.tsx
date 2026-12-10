import type { CacheKind, Storage, StorageClean } from '@vecdo/protocol'
import { useCallback, useEffect, useState } from 'react'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { bridge } from '../engine.ts'
import { Button, Icon, projectIcon } from '../parts/parts.tsx'
import { tasksOf } from '../shell/plan.ts'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import page from './page.module.css'
import { shortPath } from './plan.ts'
import { FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import own from './StoragePage.module.css'
import {
  CACHE_NAMES,
  dockerTaskBytes,
  dockerTotals,
  formatBytes,
  projectBytes,
  type StorageLine,
  safeParts,
  storageLines,
  unusedTasks,
} from './storage.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * What Vecdo's own folder takes on this disk, as the owner asked: by kind and by project and task, and what can be freed
 * without losing work, each with its size and one button. The folders of the user's projects are theirs and are never
 * counted or touched.
 */
export function StoragePage({ state }: { state: EngineState }) {
  const { client } = state
  const data = useEngineData(state)
  const [storage, setStorage] = useState<Storage | null>(null)
  const [measuring, setMeasuring] = useState(true)
  /** The cleanup that runs, by its key. */
  const [cleaning, setCleaning] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const home = bridge?.home ?? null

  const measure = useCallback(() => {
    setMeasuring(true)
    client.request('storage.get', {}).then(
      (measured) => {
        setStorage(measured)
        setMeasuring(false)
      },
      (error: unknown) => {
        setProblem(messageOf(error))
        setMeasuring(false)
      },
    )
  }, [client])
  useEffect(measure, [measure])

  const clean = (key: string, what: StorageClean, workspaceIds?: string[], caches?: CacheKind[]) => {
    setCleaning(key)
    setProblem(null)
    setNote(null)
    client
      .request('storage.clean', { what, ...(workspaceIds ? { workspaceIds } : {}), ...(caches ? { caches } : {}) })
      .then(
        ({ freed }) => {
          setCleaning(null)
          setNote(freed > 0 ? `${formatBytes(freed)} freed.` : 'Nothing was left to free.')
          measure()
        },
        (error: unknown) => {
          setCleaning(null)
          setProblem(messageOf(error))
        },
      )
  }

  const tasks = tasksOf(data.workspaces, data.chats)
  const titleOf = (workspaceId: string) =>
    tasks.find(({ workspace }) => workspace.id === workspaceId)?.chat.title ??
    data.workspaces.find(({ id }) => id === workspaceId)?.name ??
    'A task'
  const all = storage?.projects.flatMap((project) => project.tasks) ?? []
  const built = all.filter(({ busy, built: size }) => !busy && size > 0)
  const builtBytes = built.reduce((sum, { built: size }) => sum + size, 0)
  const unused = storage ? unusedTasks(storage, data.workspaces, data.chats) : []
  const unusedBytes = unused.reduce((sum, { bytes }) => sum + bytes, 0)
  const backups = storage?.projects.reduce((sum, project) => sum + project.backups + project.history, 0) ?? 0
  const button = (
    key: string,
    label: string,
    what: StorageClean,
    enabled = true,
    workspaceIds?: string[],
    { caches, look = 'secondary' }: { caches?: CacheKind[]; look?: 'secondary' | 'danger' } = {},
  ) => (
    <Button
      look={look}
      disabled={!enabled || cleaning !== null || measuring}
      onClick={() => clean(key, what, workspaceIds, caches)}
    >
      {cleaning === key ? 'Freeing…' : label}
    </Button>
  )
  const safe = storage ? safeParts(storage) : []
  const safeBytes = safe.reduce((sum, { bytes }) => sum + bytes, 0)
  const docker = storage?.docker ?? null
  const dockerTasks = docker?.tasks ?? []
  const databases = dockerTasks.flatMap((task) =>
    task.volumes.filter(({ database }) => database).map((volume) => ({ task, volume })),
  )
  const stateOf = (state: 'open' | 'archived' | 'deleted', running: boolean) =>
    state === 'open' ? (running ? 'runs now' : 'open') : state
  const nameOf = (workspaceId: string, state: 'open' | 'archived' | 'deleted') =>
    state === 'deleted' ? 'A deleted task' : titleOf(workspaceId)
  const projects = storage
    ? storage.projects
        .map((measured) => ({ measured, project: data.projects.find(({ id }) => id === measured.projectId) }))
        .filter(({ project, measured }) => project && projectBytes(measured) > 0)
        .toSorted((a, b) => projectBytes(b.measured) - projectBytes(a.measured))
    : []
  const largest = Math.max(1, ...projects.map(({ measured }) => projectBytes(measured)))

  return (
    <div className={page.page}>
      <div className={page.content}>
        <div className={own.top}>
          <h1 className={page.title}>Storage</h1>
          <span className={own.space} />
          <Button look="ghost" disabled={measuring || cleaning !== null} onClick={measure}>
            {measuring ? 'Measuring…' : 'Measure again'}
          </Button>
        </div>
        <p className={page.intro}>
          {storage
            ? `Vecdo keeps its data in ${shortPath(storage.folder, home)}: ${formatBytes(storage.bytes)}.${storage.free === null ? '' : ` ${formatBytes(storage.free)} are free on this disk.`} Your projects' own folders are yours and are not counted.`
            : 'Measuring what Vecdo keeps on this disk. Folders with many packages take a moment.'}
        </p>
        {note && <p className={own.note}>{note}</p>}
        {problem && <p className={page.problem}>{problem}</p>}

        {storage && (
          <>
            <SettingsHeading
              title="Safe to clean"
              note={safeBytes > 0 ? `${formatBytes(safeBytes)} · loses no work` : 'Nothing to clean now'}
            />
            <SettingsList label="Safe to clean">
              <SettingsRow
                name={safeBytes > 0 ? `All of it · ${formatBytes(safeBytes)}` : 'All of it'}
                detail={
                  safe.length > 0
                    ? `${safe.map(({ name, bytes }) => `${name} ${formatBytes(bytes)}`).join(', ')}, and the backups are compacted. Never volumes or anything of a task that works.`
                    : 'Built files, copies, old logs, Docker of archived tasks and caches come here when there are some.'
                }
                wrap
                control={button('safe', 'Clean all', 'safe', safeBytes > 0)}
              />
            </SettingsList>

            <SettingsHeading title="What takes the space" />
            <Bars lines={storageLines(storage)} />

            <SettingsHeading title="Free up space" note="Without losing work" />
            <SettingsList label="Free up space">
              <SettingsRow
                name={`Installed and built files${builtBytes > 0 ? ` · ${formatBytes(builtBytes)}` : ''}`}
                detail={
                  builtBytes > 0
                    ? `node_modules, .next, dist and the like in ${built.length} ${built.length === 1 ? 'task' : 'tasks'} that do not work now. An install or a build makes them again.`
                    : 'None in tasks that do not work now.'
                }
                control={button('built', 'Clean', 'built', builtBytes > 0)}
              />
              <SettingsRow
                name={`Tasks nobody used for 30 days${unusedBytes > 0 ? ` · ${formatBytes(unusedBytes)}` : ''}`}
                detail={
                  unused.length > 0
                    ? `${unused.length} ${unused.length === 1 ? 'task is' : 'tasks are'} archived: their folders go, their chats, branches and changes stay, and Restore brings them back.`
                    : 'None. Archived tasks have no folders.'
                }
                control={button(
                  'unused',
                  'Archive',
                  'unused',
                  unused.length > 0,
                  unused.map(({ workspaceId }) => workspaceId),
                )}
              />
              {storage.copies > 0 && (
                <SettingsRow
                  name={`Copies of the database · ${formatBytes(storage.copies)}`}
                  detail="Made before updates. Vecdo does not read them."
                  control={button('copies', 'Delete', 'copies')}
                />
              )}
              {storage.oldLogs > 0 && (
                <SettingsRow
                  name={`Logs older than a week · ${formatBytes(storage.oldLogs)}`}
                  detail="What agents said in their turns, for finding problems. The chats keep what they said."
                  control={button('logs', 'Delete', 'logs')}
                />
              )}
              <SettingsRow
                name={`Backups · ${formatBytes(backups)}`}
                detail="What deleted tasks left in them goes. Undo stays for the others."
                control={button('backups', 'Compact', 'backups', backups > 0)}
              />
            </SettingsList>

            <SettingsHeading title="By project" note="Tasks, backups and history" />
            <SettingsList label="By project">
              {projects.length === 0 && <p className={own.empty}>No project takes space yet.</p>}
              {projects.map(({ measured, project }) => {
                if (!project) return null
                const bytes = projectBytes(measured)
                const open = opened === project.id
                return (
                  <div key={project.id} className={own.project}>
                    <button
                      type="button"
                      className={own.projectRow}
                      aria-expanded={open}
                      title={`${bytes.toLocaleString()} bytes`}
                      onClick={() => setOpened(open ? null : project.id)}
                    >
                      <span className={open ? own.unfolded : own.folded}>
                        <Icon src={iconDisclosure} size={12} />
                      </span>
                      <Icon src={projectIcon(project)} />
                      <span className={own.projectName}>{project.name}</span>
                      <span className={own.track}>
                        <span className={own.fill} style={{ width: `${Math.max(1, (bytes / largest) * 100)}%` }} />
                      </span>
                      <span className={own.value}>{formatBytes(bytes)}</span>
                    </button>
                    {open && (
                      <div className={own.tasks}>
                        {measured.tasks.map((task) => (
                          <div key={task.workspaceId} className={own.task}>
                            <span className={own.taskText}>
                              <span className={own.taskName}>{titleOf(task.workspaceId)}</span>
                              <span className={own.taskDetail}>
                                {formatBytes(task.bytes)}
                                {task.built > 0 ? `, of which ${formatBytes(task.built)} installed and built` : ''}
                                {task.busy ? ' · works now' : ''}
                              </span>
                            </span>
                            {button(`built:${task.workspaceId}`, 'Clean', 'built', task.built > 0 && !task.busy, [
                              task.workspaceId,
                            ])}
                            <Button
                              look="ghost"
                              disabled={task.busy || cleaning !== null || measuring}
                              onClick={() => {
                                setCleaning(`archive:${task.workspaceId}`)
                                client.request('workspace.archive', { id: task.workspaceId }).then(
                                  () => {
                                    setCleaning(null)
                                    setNote(`${formatBytes(task.bytes)} freed. The task is archived.`)
                                    measure()
                                  },
                                  (error: unknown) => {
                                    setCleaning(null)
                                    setProblem(messageOf(error))
                                  },
                                )
                              }}
                            >
                              {cleaning === `archive:${task.workspaceId}` ? 'Archiving…' : 'Archive'}
                            </Button>
                          </div>
                        ))}
                        {(measured.backups > 0 || measured.history > 0) && (
                          <p className={own.projectNote}>
                            {[
                              measured.backups > 0 && `Backups ${formatBytes(measured.backups)}`,
                              measured.history > 0 && `history of the folder ${formatBytes(measured.history)}`,
                            ]
                              .filter(Boolean)
                              .join(', ')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </SettingsList>

            {docker && (
              <>
                <SettingsHeading
                  title="Docker"
                  note={`${formatBytes(dockerTotals(docker).all)}, of which Vecdo's ${formatBytes(dockerTotals(docker).ours)}`}
                />
                <DockerBars docker={docker} />
                <SettingsHeading title="By task" note="What agents made, by the labels Vecdo puts on it" />
                <SettingsList label="Docker by task">
                  {dockerTasks.length === 0 && <p className={own.empty}>Agents have made nothing in Docker yet.</p>}
                  {dockerTasks.map((task) => {
                    const name = nameOf(task.workspaceId, task.state)
                    const gone = task.state !== 'open'
                    const volumeBytes = task.volumes.reduce((sum, { bytes }) => sum + bytes, 0)
                    return (
                      <div key={task.workspaceId} className={own.dockerTask}>
                        <SettingsRow
                          name={`${name} · ${stateOf(task.state, task.running)} · ${formatBytes(dockerTaskBytes(task, false))}`}
                          detail={`${task.containers} ${task.containers === 1 ? 'container' : 'containers'} ${formatBytes(task.containerBytes)}, ${task.images} ${task.images === 1 ? 'image' : 'images'} ${formatBytes(task.imageBytes)}.${gone ? ' They are made again when the task runs.' : ' Not touched while the task is open.'}`}
                          wrap
                          control={
                            gone ? (
                              button(`docker:${task.workspaceId}`, 'Clean', 'docker', true, [task.workspaceId])
                            ) : (
                              <FixedValue>{task.running ? 'Runs now' : 'Open'}</FixedValue>
                            )
                          }
                        />
                        {task.volumes.length > 0 && (
                          <SettingsRow
                            name={`${name} · ${task.volumes.length === 1 ? 'volume' : 'volumes'} ${task.volumes.map(({ name: volume }) => volume).join(', ')} · ${formatBytes(volumeBytes)}`}
                            detail={
                              gone
                                ? 'The data of its databases and the like. Deleting it deletes that data; a seed of the project makes test data again.'
                                : 'Data that the task may still need, so it is not touched while the task is open.'
                            }
                            wrap
                            control={
                              gone ? (
                                button(
                                  `volumes:${task.workspaceId}`,
                                  task.volumes.length === 1
                                    ? 'Delete volume and its data'
                                    : 'Delete volumes and their data',
                                  'volumes',
                                  true,
                                  [task.workspaceId],
                                  { look: 'danger' },
                                )
                              ) : (
                                <FixedValue>Data</FixedValue>
                              )
                            }
                          />
                        )}
                      </div>
                    )
                  })}
                  <SettingsRow
                    name={`Build cache · ${formatBytes(docker.buildCache)}`}
                    detail="Shared by all builds, also yours outside Vecdo, so Vecdo cannot tell its part and leaves it. docker builder prune cleans it; the next build is slower once."
                    wrap
                    control={<FixedValue>Shared</FixedValue>}
                  />
                  <SettingsRow
                    name={`Not made by Vecdo · ${formatBytes(Math.max(0, dockerTotals(docker).all - dockerTotals(docker).ours - docker.buildCache))}`}
                    detail="Vecdo never touches it. Clean it in Docker Desktop, or with docker system prune."
                    wrap
                    control={<FixedValue>Not Vecdo's</FixedValue>}
                  />
                </SettingsList>

                <SettingsHeading title="Databases that agents made" />
                <SettingsList label="Databases that agents made">
                  {databases.map(({ task, volume }) => (
                    <SettingsRow
                      key={volume.name}
                      name={`${volume.name} · ${volume.database} · ${formatBytes(volume.bytes)}`}
                      detail={`In Docker, of the task ${nameOf(task.workspaceId, task.state)}. Its volume is above.`}
                      control={<FixedValue>{task.state === 'open' ? 'Open' : 'Can go'}</FixedValue>}
                    />
                  ))}
                  <SettingsRow
                    name="In your own Postgres, MySQL or other servers"
                    detail="Vecdo cannot tell which databases agents made there, so it shows and touches none."
                    wrap
                    control={<FixedValue>Cannot tell</FixedValue>}
                  />
                </SettingsList>
              </>
            )}

            {storage.caches.length > 0 && (
              <>
                <SettingsHeading title="Caches that agents fill" note="Also of your own projects" />
                <SettingsList label="Caches that agents fill">
                  {storage.caches.map(({ kind, bytes, safe: comesBack }) => (
                    <SettingsRow
                      key={kind}
                      name={`${CACHE_NAMES[kind].name} · ${formatBytes(bytes)}`}
                      detail={CACHE_NAMES[kind].detail}
                      wrap
                      control={button(`cache:${kind}`, 'Clean', 'caches', comesBack || bytes > 0, undefined, {
                        caches: [kind],
                      })}
                    />
                  ))}
                </SettingsList>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/**
 * What Docker takes, by kind, in one neutral colour like the bars above: the part that agents of Vecdo made brighter,
 * the rest quieter, so that what Vecdo can clean is seen at a glance.
 */
function DockerBars({ docker }: { docker: NonNullable<Storage['docker']> }) {
  const lines = [
    { key: 'images', name: 'Images', all: docker.images, ours: docker.ours.images },
    { key: 'cache', name: 'Build cache', all: docker.buildCache, ours: 0 },
    { key: 'volumes', name: 'Volumes', all: docker.volumes, ours: docker.ours.volumes },
    { key: 'containers', name: 'Containers', all: docker.containers, ours: docker.ours.containers },
  ].filter(({ all }) => all > 0)
  const largest = Math.max(1, ...lines.map(({ all }) => all))
  return (
    <ul className={own.bars}>
      {lines.map((line) => (
        <li key={line.key} className={own.bar} title={`${line.all.toLocaleString()} bytes`}>
          <span className={own.barText}>
            <span className={own.barName}>{line.name}</span>
            <span className={own.barDetail}>
              {line.key === 'cache' ? 'shared by all builds' : `Vecdo's ${formatBytes(line.ours)}`}
            </span>
          </span>
          <span className={own.value}>{formatBytes(line.all)}</span>
          <span className={own.barTrack}>
            <span className={own.rest} style={{ width: `${Math.max(1, (line.all / largest) * 100)}%` }} />
            {line.ours > 0 && (
              <span className={own.fill} style={{ width: `${Math.max(1, (line.ours / largest) * 100)}%` }} />
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

/**
 * What takes the space, largest first: a name with what it is, its size, and a thin bar on one baseline in one neutral
 * colour, so that the sizes compare at a glance. The exact size is on hover.
 */
function Bars({ lines }: { lines: StorageLine[] }) {
  const largest = Math.max(1, ...lines.map(({ bytes }) => bytes))
  return (
    <ul className={own.bars}>
      {lines.map((line) => (
        <li key={line.key} className={own.bar} title={`${line.bytes.toLocaleString()} bytes`}>
          <span className={own.barText}>
            <span className={own.barName}>{line.name}</span>
            <span className={own.barDetail}>{line.detail}</span>
          </span>
          <span className={own.value}>{formatBytes(line.bytes)}</span>
          <span className={own.barTrack}>
            <span className={own.fill} style={{ width: `${Math.max(1, (line.bytes / largest) * 100)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  )
}
