import type { EngineClient } from '@vecdo/client'
import { type Account, FULL_PERMISSION, hasFullPermission, latestOf, type Project } from '@vecdo/protocol'
import { type ReactNode, useContext, useRef, useState } from 'react'
import { shortPath } from '../../shared/paths.ts'
import { PutAwayRow } from '../archive/PutAwayRow.tsx'
import { type PutAway, putAwayOf } from '../archive/plan.ts'
import iconDisclosure from '../assets/icon-disclosure.svg'
import iconMore from '../assets/icon-more.svg'
import { onCardKeys } from '../board/keys.ts'
import { BotMark } from '../bot/BotMark.tsx'
import { untilWord } from '../bot/plan.ts'
import { dayLabel } from '../decisions/plan.ts'
import { bridge } from '../engine.ts'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { AccountTile, accountColour, Button, Dot, HiddenMark, Icon, projectIcon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { leftLine, markOf, standsWords } from '../parts/task-marks.ts'
import { PermissionHere } from '../permission/FullPermission.tsx'
import { Lead, SELECT_LINE, SelectBox, usePlace } from '../selection/Selection.tsx'
import { hiddenWords, isAway } from '../shell/hiding.ts'
import { useIsOpen } from '../shell/open-task.ts'
import { isUnreadChat, type Task } from '../shell/plan.ts'
import { timeOfDay } from '../task/transcript.ts'
import { ConnectGit } from './ConnectGit.tsx'
import styles from './ProjectHome.module.css'
import { tasksByDay } from './plan.ts'

/** Like ~/Code/shop for a folder in the home folder. */
const homeShort = (path: string) => shortPath(path, bridge?.home ?? null)

/** So many of what is folded show here. The page of all that is hidden and archived has the rest, with a search. */
const FOLDED = 30

/**
 * The page of a project, opened from its name in the sidebar or in the title bar: its tasks by the day they last did
 * something, like the Decision Box, with what waits for the user marked. A click opens a task. Those that the user hid and
 * the archived ones are at the end, folded, each with the way back, and ··· has what can be done with the project.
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
  onShow,
  onRestore,
  onArchive,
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
  /** Shows a hidden task in the lists again. */
  onShow: (task: Task) => void
  /** Brings an archived one back. Rejects with why it could not. */
  onRestore: (task: Task) => Promise<void>
  /** Opens all that is hidden and archived, to search in it. */
  onArchive: () => void
  onSettings: () => void
}) {
  const permission = useContext(PermissionHere)
  const place = usePlace('project', { beside: true })
  const putAway = putAwayOf(tasks)
  // One that needs the user again stands by its day, and only there.
  const hidden = putAway.filter(({ is, task }) => is === 'hidden' && isAway(task))
  const archived = putAway.filter(({ is }) => is === 'archived')
  const days = tasksByDay(tasks.filter((task) => task.workspace.archivedAt === null && !isAway(task)))
  const besides = [hidden.length > 0 && 'hidden', archived.length > 0 && 'archived'].filter(Boolean).join(' and ')
  /** The menu that is open: of the project, or of a task by its id. */
  const [menu, setMenu] = useState<{ key: string; rows: MenuRow[] } | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const open = (key: string, rows: MenuRow[], at: HTMLElement) => {
    if (rows.length === 0) return
    anchor.current = at
    setMenu(menu?.key === key ? null : { key, rows })
  }
  const row = (put: PutAway) => {
    const { task } = put
    const account = accounts.find(({ id }) => id === task.chat.lastTurn?.accountId)
    return (
      <PutAwayRow
        key={task.workspace.id}
        put={put}
        when={dayLabel(put.at)}
        colour={account ? accountColour(account) : 'var(--status-running)'}
        menuOpen={menu?.key === task.workspace.id}
        onOpen={() => onOpen(task.workspace.id)}
        onMenu={(at) => open(task.workspace.id, taskActions(task), at)}
        onBack={() => (put.is === 'hidden' ? onShow(task) : onRestore(task))}
      />
    )
  }
  return (
    <div className={styles.page}>
      <div className={styles.content} {...place}>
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
            {besides ? `No tasks besides the ${besides} ones.` : 'No tasks yet.'} Start one with New conversation.
          </p>
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys go from one row to another, and each of them is a button */}
        <div className={styles.days} data-column="days" onKeyDown={onCardKeys}>
          {days.map(({ day, tasks: ofDay }) => (
            <section key={day} className={styles.group} aria-label={day}>
              <div className={styles.heading}>
                <span className={styles.headingTitle}>{day}</span>
                <span className={styles.headingNote}>{ofDay.length}</span>
              </div>
              <div className={styles.gap} />
              {ofDay.map((task) => {
                const { id } = task.workspace
                return (
                  <DayRow
                    key={id}
                    task={task}
                    account={accounts.find((one) => one.id === task.chat.lastTurn?.accountId)}
                    onOpen={() => onOpen(id)}
                    onMenu={(at) => open(id, taskActions(task), at)}
                  />
                )
              })}
            </section>
          ))}
        </div>
        <Fold name="Hidden" count={hidden.length} note="They are only out of the lists. What works in them goes on.">
          {hidden.slice(0, FOLDED).map(row)}
        </Fold>
        <Fold
          name="Archived"
          count={archived.length}
          note="Their folders are removed to free the disk. Their chats, branches and changes are kept, and Restore brings them back."
        >
          {archived.slice(0, FOLDED).map(row)}
        </Fold>
        {besides && (
          <button type="button" className={styles.search} onClick={onArchive}>
            Search hidden and archived tasks
          </button>
        )}
        {menu && (
          <Menu
            anchor={anchor}
            align="right"
            width={264}
            fits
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

/** A task by its day: who worked on it, how it stands, its title over what is left of it, its branch and when. */
function DayRow({
  task,
  account,
  onOpen,
  onMenu,
}: {
  task: Task
  /** The one that worked on it last. */
  account: Account | undefined
  onOpen: () => void
  onMenu: (anchor: HTMLElement) => void
}) {
  const { workspace, chat } = task
  const left = leftLine(chat)
  const unread = isUnreadChat(chat, false)
  const isOpen = useIsOpen(workspace.id)
  return (
    <div className={`${styles.line} ${SELECT_LINE}`}>
      <SelectBox id={workspace.id} title={chat.title} />
      <button
        type="button"
        data-card
        data-select={workspace.id}
        className={`${styles.row} ${unread ? styles.unreadRow : ''}`}
        aria-current={isOpen || undefined}
        title={[chat.title, standsWords(chat), account?.label].filter(Boolean).join('\n')}
        onClick={onOpen}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.currentTarget)
        }}
      >
        <Lead>{account ? <AccountTile account={account} /> : <span className={styles.noTile} />}</Lead>
        <TaskMark
          is={markOf(chat)}
          colour={account ? accountColour(account) : 'var(--status-running)'}
          done={account ? undefined : 'var(--status-done)'}
          says={left ? undefined : standsWords(chat)}
        />
        <span className={styles.words}>
          <span className={styles.what}>{chat.title}</span>
          {left && (
            <span className={styles.left}>
              <span className={styles.leftText}>{left.text}</span>
              {left.more > 0 && <span className={styles.leftMore}>+{left.more}</span>}
            </span>
          )}
        </span>
        <HiddenMark words={hiddenWords(task)} />
        {unread && <Dot colour="var(--status-running)" size={7} label="Unread" />}
        {/* A copy of a folder has its branch only in Vecdo's own history, which the user never uses. */}
        {workspace.branch && !workspace.copy && <span className={styles.branch}>{workspace.branch}</span>}
        <span className={styles.time}>{timeOfDay(latestOf(chat))}</span>
      </button>
    </div>
  )
}

/** Tasks that are out of the lists, folded at the end: a press on the heading shows them. Nothing while there are none. */
function Fold({ name, count, note, children }: { name: string; count: number; note: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  if (count === 0) return null
  return (
    <section className={styles.group} aria-label={name}>
      <button type="button" className={styles.archivedHeading} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={open ? styles.unfolded : styles.folded}>
          <Icon src={iconDisclosure} size={12} />
        </span>
        <span className={styles.headingTitle}>{name}</span>
        <span className={styles.headingNote}>{count}</span>
      </button>
      {open && (
        <>
          <p className={styles.archivedNote}>{note}</p>
          <ul className={styles.rows} data-column={name} onKeyDown={onCardKeys}>
            {children}
          </ul>
          {count > FOLDED && <p className={styles.archivedNote}>And {count - FOLDED} more, which the search finds.</p>}
        </>
      )}
    </section>
  )
}
