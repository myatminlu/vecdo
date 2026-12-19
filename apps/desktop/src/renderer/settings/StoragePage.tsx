import type { Storage, StorageClean } from '@vecdo/protocol'
import { useCallback, useEffect, useState } from 'react'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { bridge } from '../engine.ts'
import { Button, Icon, projectIcon, Toggle } from '../parts/parts.tsx'
import { CleanUpTasks } from '../shell/CleanUpTasks.tsx'
import { tasksOf } from '../shell/plan.ts'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import { KeptForUndo } from './KeptForUndo.tsx'
import page from './page.module.css'
import { shortPath } from './plan.ts'
import { SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import own from './StoragePage.module.css'
import { formatBytes, projectBytes, type StorageLine, storageLines, unusedTasks } from './storage.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * What Vecdo's own folder takes on this disk, as the owner asked: by kind and by project and task, and what can be freed
 * without losing work, each with its size and one button. The folders of the user's projects are theirs and are never
 * counted or touched.
 */
export function StoragePage({
  state,
  onTaskGone,
}: {
  state: EngineState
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
  /** The finished tasks are shown to clean them up. */
  const [reviewing, setReviewing] = useState(false)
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

  const clean = (key: string, what: StorageClean, workspaceIds?: string[]) => {
    setCleaning(key)
    setProblem(null)
    setNote(null)
    client.request('storage.clean', { what, ...(workspaceIds ? { workspaceIds } : {}) }).then(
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
                detail="Only those that nobody used for 3 days and that leave nothing behind. Restore brings them back."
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

            <KeptForUndo
              state={state}
              titleOf={titleOf}
              measured={storage.kept}
              busy={cleaning !== null || measuring}
              onFreed={(freed) => {
                setNote(freed > 0 ? `${formatBytes(freed)} freed.` : 'Nothing was left to free.')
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
                                    onTaskGone(task.workspaceId)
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
          </>
        )}
      </div>
      {reviewing && (
        <CleanUpTasks
          client={client}
          data={data}
          projectId={null}
          onTaskGone={onTaskGone}
          onClose={() => {
            setReviewing(false)
            measure()
          }}
        />
      )}
    </div>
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
