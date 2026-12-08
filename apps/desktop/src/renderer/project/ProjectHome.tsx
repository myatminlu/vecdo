import type { EngineClient } from '@vecdo/client'
import type { Account, Project } from '@vecdo/protocol'
import iconFolder from '../assets/icon-folder.svg'
import iconRepository from '../assets/icon-repository.svg'
import { bridge } from '../engine.ts'
import { Button, Icon, Tile } from '../parts/parts.tsx'
import type { Task } from '../shell/plan.ts'
import { timeOfDay } from '../task/transcript.ts'
import { ConnectGit } from './ConnectGit.tsx'
import styles from './ProjectHome.module.css'
import { stateOf, tasksByDay } from './plan.ts'

/** Like ~/Code/shop for a folder in the home folder. */
const shortPath = (path: string) =>
  bridge?.home && path.startsWith(`${bridge.home}/`) ? `~${path.slice(bridge.home.length)}` : path

/**
 * The page of a project, opened from its name in the sidebar or in the title bar: its tasks by the day they last did
 * something, like the Decision Box, with what waits for the user marked. A click opens a task.
 */
export function ProjectHome({
  client,
  project,
  tasks,
  accounts,
  onOpen,
  onNew,
  onSettings,
}: {
  client: EngineClient
  project: Project
  /** The tasks of this project. */
  tasks: Task[]
  /** Also the removed ones, which old tasks name. */
  accounts: Account[]
  onOpen: (workspaceId: string) => void
  onNew: () => void
  onSettings: () => void
}) {
  const days = tasksByDay(tasks)
  return (
    <div className={styles.page}>
      <div className={styles.content}>
        <div className={styles.top}>
          <Icon src={project.git ? iconRepository : iconFolder} size={20} />
          <h1 className={styles.title}>{project.name}</h1>
          <span className={styles.space} />
          <Button look="secondary" onClick={onSettings}>
            Settings
          </Button>
          <Button onClick={onNew}>New conversation</Button>
        </div>
        <p className={styles.path} title={[project.path, ...project.repositories].join('\n')}>
          {[project.path, ...project.repositories].map(shortPath).join(' · ')}
        </p>
        <ConnectGit
          client={client}
          project={project}
          names={new Map(tasks.map(({ workspace, chat }) => [workspace.id, chat.title]))}
        />
        {days.length === 0 && <p className={styles.empty}>No tasks yet. Start one with New conversation.</p>}
        {days.map(({ day, tasks: ofDay }) => (
          <section key={day} className={styles.group} aria-label={day}>
            <div className={styles.heading}>
              <span className={styles.headingTitle}>{day}</span>
              <span className={styles.headingNote}>{ofDay.length}</span>
            </div>
            <div className={styles.gap} />
            {ofDay.map((task) => {
              const turn = task.chat.lastTurn
              const account = turn ? accounts.find(({ id }) => id === turn.accountId) : undefined
              const state = stateOf(task)
              return (
                <button
                  key={task.workspace.id}
                  type="button"
                  className={styles.row}
                  title={task.chat.title}
                  onClick={() => onOpen(task.workspace.id)}
                >
                  {account ? <Tile name={account.label} family={account.family} /> : <span className={styles.noTile} />}
                  <span className={styles.what}>{task.chat.title}</span>
                  {state.text && <span className={styles[state.tone]}>{state.text}</span>}
                  {/* A copy of a folder has its branch only in Vecdo's own history, which the user never uses. */}
                  {task.workspace.branch && !task.workspace.copy && (
                    <span className={styles.branch}>{task.workspace.branch}</span>
                  )}
                  <span className={styles.time}>{timeOfDay(task.chat.updatedAt)}</span>
                </button>
              )
            })}
          </section>
        ))}
      </div>
    </div>
  )
}
