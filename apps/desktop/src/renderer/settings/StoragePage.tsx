import { type Chat, type Storage, type StorageClean, stayedText, type TaskSecret } from '@vecdo/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { bridge } from '../engine.ts'
import { relativeDay } from '../new-conversation/plan.ts'
import { Button, HiddenMark, Icon, projectIcon, Toggle } from '../parts/parts.tsx'
import { useArchive } from '../shell/archiving.tsx'
import { CleanUpTasks } from '../shell/CleanUpTasks.tsx'
import { hiddenWords, isHidden } from '../shell/hiding.ts'
import { type Task, tasksOf } from '../shell/plan.ts'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import { REVEAL_LABEL } from '../task/places.tsx'
import { KeptForUndo } from './KeptForUndo.tsx'
import page from './page.module.css'
import { shortPath } from './plan.ts'
import { SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import own from './StoragePage.module.css'
import {
  cleanedNote,
  compactDetail,
  formatBytes,
  projectBytes,
  type StorageLine,
  storageLines,
  unusedDetail,
  unusedTasks,
} from './storage.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const isWorking = (status: Chat['status']) => status === 'running' || status === 'waiting'

/** The list of the secrets is asked for again at most so often while the page is open. */
const ASK_SECRETS_EVERY_MS = 1_000

/**
 * What Vecdo's own folder takes on this disk, as the owner asked: by kind and by project and task, and what can be freed
 * without losing work, each with its size and one button. The folders of the user's projects are theirs and are never
 * counted or touched.
 */
export function StoragePage({
  state,
  onHide,
  onTaskGone,
}: {
  state: EngineState
  /** Only takes tasks out of the lists, instead of their folders off the disk. */
  onHide: (tasks: Task[]) => void
  /** A task was archived here. Its tab closes. */
  onTaskGone: (workspaceId: string) => void
}) {
  const { client } = state
  const data = useEngineData(state)
  const [storage, setStorage] = useState<Storage | null>(null)
  const [measuring, setMeasuring] = useState(true)
  /** The cleanup that runs, by its key. */
  const [cleaning, setCleaning] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  /** The secrets of all tasks, without their values, as the owner decided on 2026-12-10. */
  const [secrets, setSecrets] = useState<TaskSecret[]>([])
  /** The finished tasks are shown to clean them up. */
  const [reviewing, setReviewing] = useState(false)
  const home = bridge?.home ?? null
  /** When the list of the secrets was last asked for, and whether the page is still there for the answer. */
  const asked = useRef(0)
  const there = useRef(false)
  useEffect(() => {
    there.current = true
    return () => {
      there.current = false
    }
  }, [])
  // Asked for again when a task changes, like at the end of a turn in which its agent kept a password, and when the
  // window is looked at again: a secret that was kept while this page is open shows without opening the page again. At
  // most once a second, however often the tasks change while agents work. A list that could not be asked for again
  // leaves what is shown.
  const { chats } = data
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of the chats asks again; nothing of them is read
  useEffect(() => {
    const load = () => {
      asked.current = Date.now()
      client.request('secret.list', {}).then(
        (all) => {
          if (there.current) setSecrets(all)
        },
        () => {},
      )
    }
    const timer = setTimeout(load, Math.max(0, asked.current + ASK_SECRETS_EVERY_MS - Date.now()))
    window.addEventListener('focus', load)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', load)
    }
  }, [client, chats])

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

  const clean = (key: string, what: StorageClean, workspaceIds?: string[]) => {
    setCleaning(key)
    setProblem(null)
    setNote(null)
    client.request('storage.clean', { what, ...(workspaceIds ? { workspaceIds } : {}) }).then(
      (cleaned) => {
        setCleaning(null)
        setNote(cleanedNote(cleaned, projectNameOf, titleOf))
        measure()
      },
      (error: unknown) => {
        setCleaning(null)
        setProblem(messageOf(error))
      },
    )
  }

  const tasks = tasksOf(data.workspaces, data.chats)
  const taskOf = (workspaceId: string) => tasks.find(({ workspace }) => workspace.id === workspaceId)
  const titleOf = (workspaceId: string) =>
    taskOf(workspaceId)?.chat.title ?? data.workspaces.find(({ id }) => id === workspaceId)?.name ?? 'A task'
  const projectNameOf = (projectId: string) => data.projects.find(({ id }) => id === projectId)?.name ?? 'A project'
  const stayed = stayedText(
    (storage?.stayed ?? []).map(({ workspaceId, why }) => ({ name: titleOf(workspaceId), why })),
  )
  const all = storage?.projects.flatMap((project) => project.tasks) ?? []
  const archiving = useArchive({
    client,
    onArchived: ({ id }) => {
      onTaskGone(id)
      setNote(
        `${formatBytes(all.find(({ workspaceId }) => workspaceId === id)?.bytes ?? 0)} cleaned up. The task is archived.`,
      )
      measure()
    },
    onHide: ({ id }) => onHide(tasks.filter(({ workspace }) => workspace.id === id)),
    onProblem: (error) => setProblem(messageOf(error)),
  })
  const archive = (workspaceId: string) => {
    setCleaning(`archive:${workspaceId}`)
    setProblem(null)
    setNote(null)
    const task = taskOf(workspaceId)
    void archiving
      .archive({ id: workspaceId, title: titleOf(workspaceId), hidden: task !== undefined && isHidden(task) })
      .then(() => setCleaning(null))
  }
  // By the chats as they are now, not as they were when it was measured: the folders of a task that works are left alone.
  const inWork = new Set(chats.flatMap(({ workspaceId, status }) => (isWorking(status) ? [workspaceId] : [])))
  const isBusy = (id: string) => inWork.has(id)
  const built = all.filter(({ workspaceId, built: size }) => !isBusy(workspaceId) && size > 0)
  const builtBytes = built.reduce((sum, { built: size }) => sum + size, 0)
  // The chat of Vecdo Bot is no task, and the engine never archives it.
  const workspaces = data.workspaces.filter(({ id }) => id !== data.bot?.workspaceId)
  const unused = storage ? unusedTasks(storage, workspaces, data.chats) : { tasks: [], open: 0, hidden: 0 }
  const unusedBytes = unused.tasks.reduce((sum, { bytes }) => sum + bytes, 0)
  const backups = storage?.projects.reduce((sum, project) => sum + project.backups + project.history, 0) ?? 0
  // What the engine does not say of one project, it says of none.
  const doubled = storage?.projects.reduce<number | undefined>(
    (sum, project) => (project.doubled === undefined ? sum : (sum ?? 0) + project.doubled),
    undefined,
  )
  const working = (storage?.projects ?? [])
    .filter(
      ({ doubled, projectId }) =>
        doubled && data.workspaces.some((task) => task.projectId === projectId && inWork.has(task.id)),
    )
    .map(({ projectId }) => projectNameOf(projectId))
  const button = (key: string, label: string, what: StorageClean, enabled = true, workspaceIds?: string[]) => (
    <Button
      look="secondary"
      disabled={!enabled || cleaning !== null || measuring}
      onClick={() => clean(key, what, workspaceIds)}
    >
      {cleaning === key ? 'Freeing…' : label}
    </Button>
  )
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
            <SettingsHeading title="What takes the space" />
            <Bars lines={storageLines(storage)} />

            <SettingsHeading title="Free up space" note="Without losing work" />
            <SettingsList label="Free up space">
              <SettingsRow
                name="Finished tasks"
                detail="Vecdo looks in git which tasks are all in the main branch. You see the list first."
                control={
                  <Button
                    look="secondary"
                    disabled={all.length === 0 || cleaning !== null}
                    onClick={() => setReviewing(true)}
                  >
                    Review…
                  </Button>
                }
              />
              <SettingsRow
                name="Clean up finished tasks by itself"
                detail={`Only those that nobody used for 3 days and that leave nothing behind. Restore brings them back.${stayed ? ` ${stayed}` : ''}`}
                wrap={stayed !== null}
                control={
                  <Toggle
                    label="Clean up finished tasks by itself"
                    on={data.settings?.cleanUpFinished ?? false}
                    onChange={(on) =>
                      void client
                        .request('settings.set', { cleanUpFinished: on })
                        .catch((error: unknown) => setProblem(messageOf(error)))
                    }
                  />
                }
              />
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
                detail={unusedDetail(unused)}
                wrap={unused.open + unused.hidden > 0}
                control={button(
                  'unused',
                  'Archive',
                  'unused',
                  unused.tasks.length > 0,
                  unused.tasks.map(({ workspaceId }) => workspaceId),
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
                name={`Backups and histories · ${formatBytes(backups)}`}
                detail={compactDetail(doubled, working)}
                wrap
                control={button('backups', 'Compact', 'backups', backups > 0)}
              />
            </SettingsList>

            <KeptForUndo
              state={state}
              titleOf={titleOf}
              measured={storage.kept}
              busy={cleaning !== null || measuring}
              onFreed={(freed) => {
                setNote(freed > 0 ? `${formatBytes(freed)} cleaned up.` : 'Nothing was left to free.')
                measure()
              }}
            />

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
                              <span className={own.taskTitle}>
                                <span className={own.taskName}>{titleOf(task.workspaceId)}</span>
                                <HiddenMark words={hiddenIn(taskOf(task.workspaceId))} />
                              </span>
                              <span className={own.taskDetail}>
                                {formatBytes(task.bytes)}
                                {task.built > 0 ? `, of which ${formatBytes(task.built)} installed and built` : ''}
                                {isBusy(task.workspaceId) ? ' · in the middle of its work' : ''}
                              </span>
                            </span>
                            {button(
                              `built:${task.workspaceId}`,
                              'Clean',
                              'built',
                              task.built > 0 && !isBusy(task.workspaceId),
                              [task.workspaceId],
                            )}
                            <Button
                              look="ghost"
                              disabled={isBusy(task.workspaceId) || cleaning !== null || measuring}
                              onClick={() => archive(task.workspaceId)}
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
          </>
        )}

        <SettingsHeading title="Secrets" note="Values never show here. They go away with their task." />
        <SettingsList label="Secrets">
          {secrets.length === 0 && <p className={own.empty}>No task has a password or a key.</p>}
          {secrets.map((secret) => (
            <SettingsRow
              key={`${secret.chatId}:${secret.name}`}
              name={secret.name}
              detail={[
                data.chats.find(({ id }) => id === secret.chatId)?.title ?? 'A task',
                `${secret.by === 'agent' ? 'kept by its agent' : 'from you'} ${relativeDay(secret.at).toLowerCase()}`,
                secret.note,
              ]
                .filter(Boolean)
                .join(' · ')}
              control={
                bridge?.reveal ? (
                  <Button look="secondary" onClick={() => void bridge?.reveal(secret.path)}>
                    {REVEAL_LABEL}
                  </Button>
                ) : null
              }
            />
          ))}
        </SettingsList>
      </div>
      {reviewing && (
        <CleanUpTasks
          client={client}
          data={data}
          projectId={null}
          onHide={onHide}
          onTaskGone={onTaskGone}
          onClose={() => {
            setReviewing(false)
            measure()
          }}
        />
      )}
      {archiving.dialog}
    </div>
  )
}

const hiddenIn = (task: Task | undefined) => (task ? hiddenWords(task) : null)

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
