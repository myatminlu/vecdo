import type { EngineClient } from '@vecdo/client'
import { type Account, FULL_PERMISSION, hasFullPermission, type Project } from '@vecdo/protocol'
import { useContext, useRef, useState } from 'react'
import { shortPath } from '../../shared/paths.ts'
import iconDisclosure from '../assets/icon-disclosure.svg'
import iconMore from '../assets/icon-more.svg'
import { BotMark } from '../bot/BotMark.tsx'
import { untilWord } from '../bot/plan.ts'
import { bridge } from '../engine.ts'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { accountColour, Button, Dot, Icon, projectIcon, Tile } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { leftLine, markOf, standsWords } from '../parts/task-marks.ts'
import { PermissionHere } from '../permission/FullPermission.tsx'
import { isUnreadChat, type Task } from '../shell/plan.ts'
import { timeOfDay } from '../task/transcript.ts'
import { ConnectGit } from './ConnectGit.tsx'
import styles from './ProjectHome.module.css'
import { tasksByDay } from './plan.ts'

/** Like ~/Code/shop for a folder in the home folder. */
const homeShort = (path: string) => shortPath(path, bridge?.home ?? null)

/**
 * The page of a project, opened from its name in the sidebar or in the title bar: its tasks by the day they last did
 * something, like the Decision Box, with what waits for the user marked. A click opens a task. The archived ones are at
 * the end, folded, to restore or delete, and ··· has what can be done with the project.
 */
export function ProjectHome({
  client,
  project,
  tasks,
  accounts,
  led,
  taskActions,
  projectActions,
  onOpen,
  onNew,
  onSettings,
}: {
  client: EngineClient
  project: Project
  /** The tasks of this project, also the archived ones. */
  tasks: Task[]
  /** Also the removed ones, which old tasks name. */
  accounts: Account[]
  /** Until when Vecdo Bot leads the whole project, `null` until the user takes it back. `undefined`: it does not. */
  led: number | null | undefined
  /** What can be done with a task, like Restore and Delete. */
  taskActions: (task: Task) => MenuRow[]
  /** What can be done with the project, like Hide from the sidebar. */
  projectActions: (project: Project, tasks: number) => MenuRow[]
  onOpen: (workspaceId: string) => void
  onNew: () => void
  onSettings: () => void
}) {
  const permission = useContext(PermissionHere)
  const active = tasks.filter(({ workspace }) => workspace.archivedAt === null)
  const archived = tasks
    .filter(({ workspace }) => workspace.archivedAt !== null)
    .toSorted((a, b) => (b.workspace.archivedAt ?? 0) - (a.workspace.archivedAt ?? 0))
  const days = tasksByDay(active)
  const [showArchived, setShowArchived] = useState(false)
  /** The menu that is open: of the project, or of a task by its id. */
  const [menu, setMenu] = useState<{ key: string; rows: MenuRow[] } | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const open = (key: string, rows: MenuRow[], at: HTMLElement) => {
    if (rows.length === 0) return
    anchor.current = at
    setMenu(menu?.key === key ? null : { key, rows })
  }
  return (
    <div className={styles.page}>
      <div className={styles.content}>
        <div className={styles.top}>
          <Icon src={projectIcon(project)} size={20} />
          <h1 className={styles.title}>{project.name}</h1>
          {led !== undefined && <BotMark led="project" until={led} />}
          <span className={styles.space} />
          <button
            type="button"
            className={styles.more}
            aria-label={`What to do with ${project.name}`}
            aria-haspopup="menu"
            aria-expanded={menu?.key === project.id}
            onClick={(event) => open(project.id, projectActions(project, tasks.length), event.currentTarget)}
          >
            <Icon src={iconMore} />
          </button>
          <Button look="secondary" onClick={onSettings}>
            Settings
          </Button>
          <Button onClick={onNew}>New conversation</Button>
        </div>
        <p className={styles.path} title={[project.path, ...project.repositories].join('\n')}>
          {project.computer
            ? 'Chats about anything and about this computer, without a folder'
            : [project.path, ...project.repositories].map(homeShort).join(' · ')}
          {hasFullPermission(permission?.settings ?? null, project) && ` · ${FULL_PERMISSION}`}
          {project.access === 'full' && ' · Full access'}
          {project.hiddenAt !== null && ' · Hidden from the sidebar'}
        </p>
        {led !== undefined && (
          <p className={styles.path}>Vecdo Bot leads it until {led ? untilWord(led) : 'you take it back'}</p>
        )}
        <ConnectGit
          client={client}
          project={project}
          names={new Map(tasks.map(({ workspace, chat }) => [workspace.id, chat.title]))}
        />
        {days.length === 0 && (
          <p className={styles.empty}>
            {archived.length > 0 ? 'No tasks besides the archived ones.' : 'No tasks yet.'} Start one with New
            conversation.
          </p>
        )}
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
              const left = leftLine(task.chat)
              const unread = isUnreadChat(task.chat, false)
              return (
                <button
                  key={task.workspace.id}
                  type="button"
                  className={`${styles.row} ${unread ? styles.unreadRow : ''}`}
                  title={`${task.chat.title}\n${standsWords(task.chat)}`}
                  onClick={() => onOpen(task.workspace.id)}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    open(task.workspace.id, taskActions(task), event.currentTarget)
                  }}
                >
                  {account ? <Tile name={account.label} family={account.family} /> : <span className={styles.noTile} />}
                  <TaskMark
                    is={markOf(task.chat)}
                    colour={account ? accountColour(account) : 'var(--status-running)'}
                    done={account ? undefined : 'var(--status-done)'}
                    says={left ? undefined : standsWords(task.chat)}
                  />
                  <span className={styles.words}>
                    <span className={styles.what}>{task.chat.title}</span>
                    {left && (
                      <span className={styles.left}>
                        <span className={styles.leftText}>{left.text}</span>
                        {left.more > 0 && <span className={styles.leftMore}>+{left.more}</span>}
                      </span>
                    )}
                  </span>
                  {unread && <Dot colour="var(--status-running)" size={7} label="Unread" />}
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
        {archived.length > 0 && (
          <section className={styles.group} aria-label="Archived">
            <button
              type="button"
              className={styles.archivedHeading}
              aria-expanded={showArchived}
              onClick={() => setShowArchived(!showArchived)}
            >
              <span className={showArchived ? styles.unfolded : styles.folded}>
                <Icon src={iconDisclosure} size={12} />
              </span>
              <span className={styles.headingTitle}>Archived</span>
              <span className={styles.headingNote}>{archived.length}</span>
            </button>
            {showArchived && (
              <>
                <p className={styles.archivedNote}>
                  Their folders are removed to free the disk. Their chats, branches and changes are kept, and Restore
                  brings them back.
                </p>
                {archived.map((task) => (
                  <div key={task.workspace.id} className={styles.archivedRow}>
                    <button
                      type="button"
                      className={styles.row}
                      title={task.chat.title}
                      onClick={() => onOpen(task.workspace.id)}
                    >
                      <span className={styles.noTile} />
                      <span className={styles.words}>
                        <span className={styles.what}>{task.chat.title}</span>
                      </span>
                      {task.workspace.branch && !task.workspace.copy && (
                        <span className={styles.branch}>{task.workspace.branch}</span>
                      )}
                      <span className={styles.time}>{dayOf(task.workspace.archivedAt ?? 0)}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.more}
                      aria-label={`What to do with ${task.chat.title}`}
                      aria-haspopup="menu"
                      aria-expanded={menu?.key === task.workspace.id}
                      onClick={(event) => open(task.workspace.id, taskActions(task), event.currentTarget)}
                    >
                      <Icon src={iconMore} />
                    </button>
                  </div>
                ))}
              </>
            )}
          </section>
        )}
        {menu && (
          <Menu
            anchor={anchor}
            align="right"
            width={264}
            sections={[
              {
                key: 'actions',
                searched: false,
                rows: menu.rows.map((row) => ({
                  ...row,
                  onPick: () => {
                    setMenu(null)
                    row.onPick?.()
                  },
                })),
              },
            ]}
            onClose={() => setMenu(null)}
          />
        )}
      </div>
    </div>
  )
}

/** Like "Dec 8", when it was archived. */
const dayOf = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
