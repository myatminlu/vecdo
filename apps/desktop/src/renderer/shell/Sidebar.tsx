import { ago, type Chat, FAMILY_NAMES, type Project, stateOf, type Workspace } from '@vecdo/protocol'
import { memo, type ReactNode, useRef, useState } from 'react'
import { lastName } from '../../shared/paths.ts'
import { Logo } from '../appearance/Brand.tsx'
import iconArchive from '../assets/icon-archive.svg'
import iconChart from '../assets/icon-chart.svg'
import iconCheck from '../assets/icon-check-16.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconChevronRight from '../assets/icon-chevron-right.svg'
import iconClock from '../assets/icon-clock.svg'
import iconClock12 from '../assets/icon-clock-12.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconDisclosure from '../assets/icon-disclosure.svg'
import iconFilter from '../assets/icon-filter-14.svg'
import iconFolderPlus from '../assets/icon-folder-plus.svg'
import iconIdea from '../assets/icon-idea.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconMore from '../assets/icon-more.svg'
import iconNotes from '../assets/icon-notes-12.svg'
import iconPanelLeft from '../assets/icon-panel-left.svg'
import iconPlus from '../assets/icon-plus.svg'
import iconSearch from '../assets/icon-search.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconShow from '../assets/icon-show.svg'
import iconUsers from '../assets/icon-users.svg'
import { BotMark } from '../bot/BotMark.tsx'
import { BotRow } from '../bot/BotRow.tsx'
import { stillHanded } from '../bot/everything.ts'
import { endOfTask, ledUntil } from '../bot/hand-overs.ts'
import { canDrop, ideasOf } from '../ideas/plan.ts'
import { Menu, type MenuRow, type MenuSection } from '../parts/Menu.tsx'
import { accountColour, Icon, projectIcon, Tile } from '../parts/parts.tsx'
import { useSortable } from '../parts/sortable.ts'
import { TaskMark } from '../parts/TaskMark.tsx'
import { leftLine, markOf, notesOf, standsWords } from '../parts/task-marks.ts'
import { type SidebarData, useEveryMinute } from '../state/same.ts'
import { type BoxEntry, boxOf, familyQuestions, foldedBox, type Member } from './lead.ts'
import { MarkOrCheck } from './Pause.tsx'
import {
  boxCount,
  DEFAULT_VIEW,
  filteredTasks,
  type Grouping,
  isDefaultView,
  isRunning,
  isUnreadChat,
  keptView,
  movedTabs,
  orderedProjects,
  type ProjectSort,
  type Route,
  recentProjects,
  type SidebarProject,
  type SidebarView,
  SORTS,
  sidebarOf,
  sidebarProjects,
  type Task,
  type TaskFilters,
  taskFiltersOf,
  taskGroups,
  unreadTasksOf,
  viewOf,
} from './plan.ts'
import styles from './Sidebar.module.css'
import { keysOf } from './shortcuts.ts'

/** The projects whose tasks the user has folded away, kept in this window between starts. */
const CLOSED_KEY = 'vecdo.sidebar.closed'

/** How the user groups, sorts and filters the sidebar, kept in this window like the folded projects. */
const VIEW_KEY = 'vecdo.sidebar.view'
/** Where only the order of the projects was kept, before the sidebar could be grouped and filtered too. */
const ORDER_KEY = 'vecdo.sidebar.order'

function readView(): SidebarView {
  try {
    return keptView(JSON.parse(localStorage.getItem(VIEW_KEY) ?? localStorage.getItem(ORDER_KEY) ?? 'null'))
  } catch {
    return DEFAULT_VIEW
  }
}

const GROUP_NAMES: Record<Grouping, string> = { project: 'Project', date: 'Date', status: 'Status', none: 'None' }
const SORT_NAMES: Record<ProjectSort, string> = {
  recent: 'Last used',
  created: 'Date created',
  name: 'Name',
  manual: 'Your order',
}
/** The two ways round of an order, in the words that fit it. */
const directions = (sort: ProjectSort) => (sort === 'name' ? ['A to Z', 'Z to A'] : ['Newest first', 'Oldest first'])

function readClosed(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Sidebar of the design: the same on every screen. */
export const Sidebar = memo(function Sidebar({
  data,
  tasks,
  route,
  macOS,
  seeingChatId = null,
  onMarkAllRead,
  onRoute,
  onAddProject,
  onSearch,
  onKeepIdea,
  onHide,
  taskActions,
  projectActions,
  onShowProject,
  finished = 0,
  aside = 0,
  onPutAway,
  onCleanUp,
  notice,
  pause,
}: {
  data: SidebarData
  tasks: Task[]
  route: Route
  macOS: boolean
  /** The chat currently visible in front so it is not shown as unread while read state syncs. */
  seeingChatId?: string | null
  /** Marks all supplied unread tasks as read. */
  onMarkAllRead?: (tasks: readonly Task[]) => void
  onRoute: (route: Route) => void
  /** Opens the ways to add a project under the button. */
  onAddProject: (anchor: HTMLElement) => void
  onSearch: () => void
  /** Keeps what was dropped on Ideas. */
  onKeepIdea: (transfer: DataTransfer) => void
  /** Hides the sidebar, until the button of the title bar or ⌘B shows it again. */
  onHide: () => void
  /** What can be done with a task, like Archive, in its menu: ··· on hover, or a right click. */
  taskActions: (task: Task) => MenuRow[]
  /** What can be done with a project, like Hide from the sidebar, in its menu. */
  projectActions: (project: Project, tasks: number) => MenuRow[]
  /** Shows a hidden project in the sidebar again. */
  onShowProject: (projectId: string) => void
  /** How many tasks are finished and still have folders, for the row that offers to clean them up. 0: no row. */
  finished?: number
  /** How much is set aside for the user in tasks that go on meanwhile, and so are not in the Decision Box themselves. */
  aside?: number
  /** Takes out of the Decision Box what the last answer of a chat asked at a time, on every device. */
  onPutAway?: (chatId: string, at: number) => void
  onCleanUp?: () => void
  /** A card above Settings, like a new version of Vecdo that is ready. */
  notice?: ReactNode
  /**
   * Pause all and Resume all: its row above the finished tasks. An element that stays the same and draws itself again
   * (`PauseRow`), so that the sidebar is not drawn again with it.
   */
  pause?: ReactNode
}) {
  // Drawn again only for what it shows (state/same.ts), and once a minute for words like "2m ago".
  useEveryMinute()
  const [closed, setClosed] = useState(readClosed)
  const [projectsOpen, setProjectsOpen] = useState(true)
  const [kept, setKept] = useState(readView)
  const [viewing, setViewing] = useState(false)
  /** The older ones of the Decision Box are open. */
  const [olderOpen, setOlderOpen] = useState(false)
  const viewButton = useRef<HTMLButtonElement>(null)
  /** The menu of a task or a project, under the row it belongs to. */
  const [rowMenu, setRowMenu] = useState<{ key: string; rows: MenuRow[] } | null>(null)
  const rowAnchor = useRef<HTMLElement | null>(null)
  const openMenu = (key: string, rows: MenuRow[], anchor: HTMLElement) => {
    if (rows.length === 0) return
    rowAnchor.current = anchor
    setRowMenu(rowMenu?.key === key ? null : { key, rows })
  }
  /** The tasks that Vecdo Bot leads, which have its mark. */
  const led = new Set(data.bot?.led)
  const handedAll = data.bot ? stillHanded(data.bot.everything, Date.now()) : null
  /** Until when it leads a whole project, by itself or with everything. */
  const leadsUntil = (project: Project) =>
    data.bot === null || data.bot.look === 'off' ? undefined : ledUntil(project, handedAll)
  const mainOf = ({ leadChatId }: Workspace) => {
    const place = data.chats.find(({ id }) => id === leadChatId)?.workspaceId
    return tasks.find(({ workspace }) => workspace.id === place)?.workspace
  }
  /** The same of a task that the user handed over by itself. */
  const taskUntil = (workspace: Workspace) =>
    workspace.handedAt
      ? endOfTask(
          workspace,
          data.projects.find(({ id }) => id === workspace.projectId),
          handedAll,
          mainOf,
        )
      : null
  // What needs the user comes from every task, also of a hidden project, and also of those that Vecdo Bot leads.
  const box = boxOf(data, tasks)
  const inBox = foldedBox(box)
  // Hidden projects and archived tasks are out of the lists, until the user wants them again.
  // This computer does not show for the chat of Vecdo Bot alone, which has its own row.
  const shownProjects = data.bot?.hides ? data.projects.filter(({ id }) => id !== data.bot?.hides) : data.projects
  const { listed, hidden, tasks: unfiltered } = sidebarOf(shownProjects, tasks)
  /** The colour of the account of a chat's last turn, for Pixel V while it works and its check when it is done. */
  const colourOf = (chat: Chat) => {
    const account = data.accounts.find(({ id }) => id === chat.lastTurn?.accountId)
    if (account) return accountColour(account)
    return stateOf(chat).is === 'done' ? 'var(--status-done)' : 'var(--status-running)'
  }
  const filters = taskFiltersOf(unfiltered, data.accounts)
  const view = viewOf(kept, listed, filters)
  // Only the tasks of the account and the model that are chosen. The Decision Box keeps every question, like for a project.
  const inSidebar = filteredTasks(unfiltered, view)
  const byAccount = filters.accounts.find(({ id }) => id === view.account) ?? null
  const byModel = filters.models.find(({ id }) => id === view.model) ?? null
  const byProject = view.group === 'project'
  const projects = sidebarProjects(listed, inSidebar, view, data.chats, seeingChatId)
  const groups = byProject ? [] : taskGroups(inSidebar, view)
  const filtered = listed.find(({ id }) => id === view.project) ?? null
  const scopedUnread = unreadTasksOf(inSidebar, seeingChatId, filtered?.id ?? null, view)
  /** Said when an account or a model is chosen and none of the tasks has all that is chosen. */
  const noMatch =
    byAccount || byModel
      ? `No tasks match ${[filtered, byAccount, byModel].filter(Boolean).length > 1 ? 'these filters' : 'this filter'}`
      : null
  const keepView = (next: SidebarView) => {
    if (next.unreadOnly && !view.unreadOnly) setProjectsOpen(true)
    setKept(next)
    localStorage.setItem(VIEW_KEY, JSON.stringify(next))
  }
  // Dragging a project puts the projects in the user's own order. This computer too, like a folder.
  const sortable = useSortable({
    axis: 'y',
    keys: projects.map(({ project }) => project.id),
    // Projects that a filter leaves out keep their places among the dragged ones.
    onMove: (moved) => {
      const order = orderedProjects(listed, view).map(({ id }) => id)
      keepView({ ...view, sort: 'manual', reversed: false, manual: movedTabs(order, moved) })
    },
  })
  // MCP and skills are in Settings: the menu has Automations in their place, as the owner planned on 2026-12-09.
  const automationsOn = data.automations.filter(({ on }) => on).length
  const [droppingIdea, setDroppingIdea] = useState(false)
  const openIdeas = ideasOf(data.ideas).open.length
  const onAutomations = route.kind === 'automations' || route.kind === 'automation'
  const selected = route.kind === 'task' ? route.workspaceId : null
  const shownProject = route.kind === 'project' ? route.projectId : null

  const fold = (projectId: string) => {
    const next = new Set(closed)
    if (!next.delete(projectId)) next.add(projectId)
    setClosed(next)
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]))
  }

  /** A task in the Decision Box: what it is, and what it needs under that. */
  const boxRow = ({ task, task: { workspace, chat }, need, updatedAt, left }: BoxEntry) => {
    const asked = left === undefined ? undefined : stateOf(chat).asks
    return (
      <div key={workspace.id} className={styles.boxRow}>
        <button
          type="button"
          title={[chat.title, need].filter(Boolean).join('\n')}
          className={`${styles.boxItem} ${selected === workspace.id ? styles.selected : ''}`}
          onClick={() => onRoute({ kind: 'task', workspaceId: workspace.id })}
          // The same menu as in the list below, like to hand the task to Vecdo Bot.
          onContextMenu={(event) => {
            event.preventDefault()
            openMenu(workspace.id, taskActions(task), event.currentTarget)
          }}
        >
          <span className={styles.dot}>
            <MarkOrCheck
              workspaceId={workspace.id}
              chat={chat}
              mark={<TaskMark is={left === undefined ? 'needs' : 'asks'} colour={colourOf(chat)} />}
            />
          </span>
          <span className={styles.boxText}>
            <span className={styles.boxTop}>
              <span className={styles.boxTask}>{chat.title}</span>
              {led.has(workspace.id) && <BotMark led />}
              <span className={styles.time}>
                {workspace.automationId && <RunMark />}
                {ago(updatedAt)}
              </span>
            </span>
            {left === undefined ? (
              <span className={styles.need}>{need}</span>
            ) : (
              <span className={styles.leftLine}>
                <span className={styles.leftNeed}>{need}</span>
                {left > 1 && <span className={styles.leftMore}>+{left - 1}</span>}
              </span>
            )}
          </span>
        </button>
        {asked && onPutAway && (
          <button
            type="button"
            className={styles.aside}
            title="Take it out of the Decision Box. It stays in the chat."
            aria-label={`Take ${chat.title} out of the Decision Box`}
            onClick={() => onPutAway(chat.id, asked.at)}
          >
            <Icon src={iconClose} size={12} />
          </button>
        )}
      </div>
    )
  }

  return (
    <nav className={styles.sidebar} aria-label="Sidebar">
      <div className={styles.windowBar}>
        {macOS && <span className={styles.windowButtons} />}
        <span className={styles.space} />
        <button
          type="button"
          className={styles.hide}
          aria-label="Hide the sidebar"
          title={keysOf('⌘B', macOS)}
          data-shortcut="⌘B"
          onClick={onHide}
        >
          <Icon src={iconPanelLeft} />
        </button>
      </div>
      <div className={styles.brand}>
        <Logo className={styles.logo} />
      </div>

      <div className={styles.mainMenu}>
        <button
          type="button"
          className={styles.search}
          title={`Search (${keysOf('⌘K', macOS)})`}
          data-shortcut="⌘K"
          onClick={onSearch}
        >
          <Icon src={iconSearch} />
          <span className={styles.searchText}>Search</span>
        </button>
        <button
          type="button"
          className={`${styles.menuRow} ${route.kind === 'new' ? styles.selected : ''}`}
          data-shortcut="⇧⌘N"
          onClick={() => onRoute({ kind: 'new', projectId: null })}
        >
          <Icon src={iconPlus} />
          <span className={styles.menuName}>New conversation</span>
        </button>
        {data.bot && <BotRow bot={data.bot} selected={route.kind === 'bot'} onOpen={() => onRoute({ kind: 'bot' })} />}
        <button
          type="button"
          className={`${styles.menuRow} ${route.kind === 'accounts' ? styles.selected : ''}`}
          onClick={() => onRoute({ kind: 'accounts', adding: false })}
        >
          <Icon src={iconUsers} />
          <span className={styles.menuName}>Accounts</span>
          <span className={styles.count}>{data.accounts.length}</span>
        </button>
        <button
          type="button"
          className={`${styles.menuRow} ${onAutomations ? styles.selected : ''}`}
          title="Tasks that Vecdo starts by itself at the times you set"
          onClick={() => onRoute({ kind: 'automations' })}
        >
          <Icon src={iconClock} />
          <span className={styles.menuName}>Automations</span>
          {automationsOn > 0 && <span className={styles.count}>{automationsOn}</span>}
        </button>
        <button
          type="button"
          className={`${styles.menuRow} ${route.kind === 'ideas' || droppingIdea ? styles.selected : ''}`}
          title="What you want to say later. Drop words, files or a message here to keep them."
          data-shortcut="⇧⌘I"
          onClick={() => onRoute({ kind: 'ideas' })}
          onDragOver={(event) => {
            if (!canDrop(event.dataTransfer.types)) return
            event.preventDefault()
            setDroppingIdea(true)
          }}
          onDragLeave={() => setDroppingIdea(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDroppingIdea(false)
            onKeepIdea(event.dataTransfer)
          }}
        >
          <Icon src={iconIdea} />
          <span className={styles.menuName}>Ideas</span>
          {openIdeas > 0 && <span className={styles.count}>{openIdeas}</span>}
        </button>
      </div>

      {/* The Decision Box and the heading of the projects stay in place; only the list of projects scrolls under them. */}
      <section className={styles.decisionBox} aria-label="Decision Box">
        <div className={styles.boxHeader}>
          <Icon src={iconInbox} size={14} />
          <span className={styles.boxTitle}>Decision Box</span>
          <span
            className={styles.boxCount}
            title={
              [
                box.length > 0 ? `${box.length} ${box.length === 1 ? 'task needs' : 'tasks need'} you` : '',
                aside > 0 ? `${aside} set aside for you, while their tasks go on` : '',
              ]
                .filter(Boolean)
                .join('\n') || undefined
            }
          >
            {boxCount({ waiting: box.length, aside })}
          </span>
          <button
            type="button"
            className={styles.open}
            data-shortcut="⌘I"
            onClick={() => onRoute({ kind: 'decisions' })}
          >
            Open
          </button>
        </div>
        {box.length > 0 && (
          <div className={styles.boxList}>
            {inBox.open.map(boxRow)}
            {inBox.older.length > 0 && (
              <button
                type="button"
                className={styles.older}
                aria-expanded={olderOpen}
                title="What tasks asked more than a week ago, and nobody has answered"
                onClick={() => setOlderOpen(!olderOpen)}
              >
                <span className={`${styles.olderArrow} ${olderOpen ? '' : styles.folded}`}>
                  <Icon src={iconDisclosure} size={12} />
                </span>
                {inBox.older.length} older
              </button>
            )}
            {olderOpen && inBox.older.map(boxRow)}
          </div>
        )}
      </section>

      <section className={styles.projects} aria-label={byProject ? 'Projects' : 'Tasks'}>
        <div className={styles.projectsHeader}>
          <button
            type="button"
            className={`${styles.disclosure} ${projectsOpen ? '' : styles.folded}`}
            aria-expanded={projectsOpen}
            aria-label={byProject && !view.unreadOnly ? 'Projects' : 'Tasks'}
            onClick={() => setProjectsOpen(!projectsOpen)}
          >
            <Icon src={iconDisclosure} size={12} />
          </button>
          <span className={styles.quiet}>{byProject && !view.unreadOnly ? 'Projects' : 'Tasks'}</span>
          <span className={styles.quiet}>
            {view.unreadOnly
              ? scopedUnread.length
              : byProject
                ? projects.length
                : groups.reduce((sum, group) => sum + group.tasks.length, 0)}
          </span>
          {filtered && (
            <button
              type="button"
              className={styles.filter}
              title="Show all projects again"
              onClick={() => keepView({ ...view, project: null })}
            >
              <span className={styles.filterName}>{filtered.name}</span>
              <Icon src={iconClose} size={12} />
            </button>
          )}
          {(scopedUnread.length > 0 || view.unreadOnly) && (
            <button
              type="button"
              className={`${styles.unreadFilter} ${view.unreadOnly ? styles.unreadFilterOn : ''}`}
              aria-pressed={view.unreadOnly}
              aria-label={view.unreadOnly ? 'Show all tasks' : `Show ${scopedUnread.length} unread tasks`}
              title={view.unreadOnly ? 'Show all tasks' : 'Show unread tasks only'}
              onClick={() => keepView({ ...view, unreadOnly: !view.unreadOnly })}
            >
              <span className={styles.unreadFilterDot} />
              <span>{filtered ? scopedUnread.length : `Unread ${scopedUnread.length}`}</span>
            </button>
          )}
          <span className={styles.space} />
          <button
            ref={viewButton}
            type="button"
            className={styles.iconButton}
            aria-label="Group, sort and filter"
            aria-haspopup="menu"
            aria-expanded={viewing}
            title="Group, sort and filter"
            onClick={() => setViewing(!viewing)}
          >
            <Icon src={iconFilter} size={14} />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Add a project"
            title="Open a folder or clone a repository"
            onClick={(event) => onAddProject(event.currentTarget)}
          >
            <Icon src={iconFolderPlus} />
          </button>
        </div>
        {viewing && (
          <Menu
            anchor={viewButton}
            align="right"
            width={248}
            sections={viewMenu(
              view,
              listed,
              keepView,
              () => {
                if (viewButton.current) onAddProject(viewButton.current)
              },
              hidden,
              onShowProject,
              scopedUnread.length,
              onMarkAllRead ? () => onMarkAllRead(scopedUnread) : undefined,
              filters,
            )}
            onClose={() => setViewing(false)}
          />
        )}
        {(byAccount || byModel) && (
          <div className={styles.taskFilters}>
            {byAccount && (
              <button
                type="button"
                className={styles.filter}
                title="Show the tasks of all accounts again"
                onClick={() => keepView({ ...view, account: null })}
              >
                <span className={styles.filterName}>{byAccount.label}</span>
                <Icon src={iconClose} size={12} />
              </button>
            )}
            {byModel && (
              <button
                type="button"
                className={styles.filter}
                title="Show the tasks of all models again"
                onClick={() => keepView({ ...view, model: null })}
              >
                <span className={styles.filterName}>{byModel.name}</span>
                <Icon src={iconClose} size={12} />
              </button>
            )}
          </div>
        )}
        {projectsOpen && view.unreadOnly && (
          <div className={styles.unreadBar}>
            <span className={styles.quiet}>
              {scopedUnread.length === 0 ? 'No unread tasks' : `${scopedUnread.length} unread`}
            </span>
            <span className={styles.space} />
            {scopedUnread.length > 0 && onMarkAllRead && (
              <button type="button" className={styles.unreadAction} onClick={() => onMarkAllRead(scopedUnread)}>
                Mark all read
              </button>
            )}
            <button
              type="button"
              className={styles.unreadAction}
              onClick={() => keepView({ ...view, unreadOnly: false })}
            >
              Show all
            </button>
          </div>
        )}
        <div className={styles.scroll}>
          {projectsOpen && view.unreadOnly && scopedUnread.length > 0 && (
            <div className={styles.group}>
              {scopedUnread.map((task) => (
                <TaskRow
                  key={task.workspace.id}
                  task={task}
                  project={
                    filtered ? null : (data.projects.find(({ id }) => id === task.workspace.projectId)?.name ?? null)
                  }
                  selected={selected === task.workspace.id}
                  unread
                  led={led.has(task.workspace.id)}
                  until={taskUntil(task.workspace)}
                  colour={colourOf(task.chat)}
                  onRoute={onRoute}
                  menuOpen={rowMenu?.key === task.workspace.id}
                  onMenu={(anchor) => openMenu(task.workspace.id, taskActions(task), anchor)}
                />
              ))}
            </div>
          )}
          {projectsOpen &&
            !view.unreadOnly &&
            byProject &&
            sortable.order.flatMap((id) => {
              const item = projects.find(({ project }) => project.id === id)
              if (!item) return []
              return [
                <div
                  key={id}
                  {...sortable.item(id)}
                  className={sortable.isDragged(id) ? styles.draggedProject : undefined}
                >
                  <ProjectRows
                    item={item}
                    open={!closed.has(id)}
                    selected={selected}
                    shown={shownProject === id}
                    seeingChatId={seeingChatId}
                    drag={sortable.handle(id)}
                    questionsIn={(lead, members) => familyQuestions(lead, members, data.waiting, data.chats).length}
                    led={led}
                    taskUntil={taskUntil}
                    handed={leadsUntil(item.project)}
                    colourOf={colourOf}
                    onFold={() => fold(id)}
                    onRoute={onRoute}
                    menuOpen={rowMenu?.key}
                    onMenu={(key, anchor) =>
                      openMenu(
                        key,
                        key === item.project.id
                          ? projectActions(item.project, item.count)
                          : taskActions(inSidebar.find(({ workspace }) => workspace.id === key) as Task),
                        anchor,
                      )
                    }
                  />
                </div>,
              ]
            })}
          {projectsOpen &&
            !view.unreadOnly &&
            !byProject &&
            groups.map((group) => (
              <div key={group.key} className={styles.group}>
                {group.name && <p className={styles.groupName}>{group.name}</p>}
                {group.tasks.map((task) => (
                  <TaskRow
                    key={task.workspace.id}
                    task={task}
                    project={
                      filtered ? null : (data.projects.find(({ id }) => id === task.workspace.projectId)?.name ?? null)
                    }
                    selected={selected === task.workspace.id}
                    unread={isUnreadChat(task.chat, task.chat.id === seeingChatId)}
                    led={led.has(task.workspace.id)}
                    until={taskUntil(task.workspace)}
                    colour={colourOf(task.chat)}
                    onRoute={onRoute}
                    menuOpen={rowMenu?.key === task.workspace.id}
                    onMenu={(anchor) => openMenu(task.workspace.id, taskActions(task), anchor)}
                  />
                ))}
              </div>
            ))}
          {rowMenu && (
            <Menu
              anchor={rowAnchor}
              align="right"
              width={264}
              sections={[
                {
                  key: 'actions',
                  searched: false,
                  rows: rowMenu.rows.map((row) => ({
                    ...row,
                    onPick: () => {
                      setRowMenu(null)
                      row.onPick?.()
                    },
                  })),
                },
              ]}
              onClose={() => setRowMenu(null)}
            />
          )}
          {projectsOpen && !view.unreadOnly && !byProject && groups.length === 0 && !noMatch && (
            <p className={styles.noTasks}>{filtered ? `No tasks in ${filtered.name} yet` : 'No tasks yet'}</p>
          )}
          {projectsOpen && !view.unreadOnly && noMatch && (byProject ? projects : groups).length === 0 && (
            <p className={styles.noTasks}>{noMatch}</p>
          )}
        </div>
      </section>

      {notice}
      {pause}
      {finished > 0 && onCleanUp && (
        <button
          type="button"
          className={styles.cleanUp}
          title="Their folders take space on this disk. Their chats and branches stay."
          onClick={onCleanUp}
        >
          <Icon src={iconArchive} />
          <span className={styles.menuName}>{finished} finished tasks</span>
          <span className={styles.cleanUpWord}>Clean up…</span>
        </button>
      )}
      <div className={styles.footer}>
        <button
          type="button"
          className={styles.footerSettings}
          data-shortcut="⌘,"
          onClick={() => onRoute({ kind: 'settings', page: 'general' })}
        >
          <Icon src={iconSettings} />
          <span className={styles.menuName}>Settings</span>
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Usage"
          title="Usage"
          onClick={() => onRoute({ kind: 'settings', page: 'usage' })}
        >
          <Icon src={iconChart} />
        </button>
      </div>
    </nav>
  )
})

/** Sidebar / Project of the design, Expanded or Collapsed, with its tasks (Sidebar / Task). */
function ProjectRows({
  item: { project, tasks, members, count, unread },
  open,
  selected,
  shown,
  seeingChatId,
  drag,
  questionsIn,
  led,
  taskUntil,
  handed,
  colourOf,
  onFold,
  onRoute,
  menuOpen,
  onMenu,
}: {
  item: SidebarProject
  open: boolean
  selected: string | null
  /** Its page is shown. */
  shown: boolean
  /** The chat currently shown in front. */
  seeingChatId: string | null
  /** Pressing its header and moving drags it to another place. */
  drag: { onPointerDown: (event: React.PointerEvent) => void }
  /** How many questions wait in a main chat and in its tasks. */
  questionsIn: (lead: string, members: Member[]) => number
  /** The tasks that Vecdo Bot leads, by their workspaces. */
  led: ReadonlySet<string>
  /** Until when it leads one that the user handed over by itself. */
  taskUntil: (workspace: Workspace) => number | null
  /** Until when it leads the whole project, `undefined` when it does not: its mark is after the name. */
  handed: number | null | undefined
  /** The colour of the agent of a chat, for Pixel V while it works. */
  colourOf: (chat: Chat) => string
  onFold: () => void
  onRoute: (route: Route) => void
  /** The project or the task whose menu is open, by its id. */
  menuOpen: string | undefined
  /** Opens the menu of the project, or of one of its tasks, by its id, under `anchor`. */
  onMenu: (key: string, anchor: HTMLElement) => void
}) {
  return (
    <div className={styles.project}>
      <div className={`${styles.projectHeader} ${shown ? styles.shownProject : ''}`} {...drag}>
        {/* Its icon, which becomes the arrow that folds its tasks away while the pointer is on the project. */}
        <button
          type="button"
          className={styles.projectToggle}
          onPointerDown={(event) => event.stopPropagation()}
          aria-expanded={open}
          aria-label={open ? `Fold ${project.name}` : `Unfold ${project.name}`}
          onClick={onFold}
        >
          <span className={styles.projectIcon}>
            <Icon src={projectIcon(project)} />
          </span>
          <span className={styles.projectArrow}>
            <Icon src={open ? iconChevronDown : iconChevronRight} size={12} />
          </span>
        </button>
        <button
          type="button"
          className={styles.projectFold}
          title={`The tasks of ${project.name} by day`}
          onClick={() => onRoute({ kind: 'project', projectId: project.id })}
          onContextMenu={(event) => {
            event.preventDefault()
            onMenu(project.id, event.currentTarget.parentElement ?? event.currentTarget)
          }}
        >
          <span className={styles.projectName}>{project.name}</span>
          {handed !== undefined && <BotMark led="project" until={handed} />}
          {!open && unread > 0 && (
            <span className={styles.projectUnread} title={`${unread} unread`}>
              <span className={styles.projectUnreadDot} />
              {unread}
            </span>
          )}
          <span className={styles.quiet}>{count}</span>
        </button>
        <button
          type="button"
          className={styles.rowMore}
          aria-label={`What to do with ${project.name}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen === project.id}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => onMenu(project.id, event.currentTarget)}
        >
          <Icon src={iconMore} size={14} />
        </button>
        <button
          type="button"
          className={styles.addTask}
          aria-label={`New task in ${project.name}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onRoute({ kind: 'new', projectId: project.id })}
        >
          <Icon src={iconPlus} />
        </button>
      </div>
      {project.repositories.length > 0 && (
        <div className={styles.repositories} title={[project.path, ...project.repositories].join('\n')}>
          {[project.path, ...project.repositories].map((path, index) => (
            <span key={path} className={index === 0 ? styles.mainRepository : styles.repository}>
              {lastName(path)}
            </span>
          ))}
        </div>
      )}
      {open && tasks.length > 0 && (
        <div className={styles.tasks}>
          {tasks.map((task) => {
            const own = members.get(task.workspace.id) ?? []
            return (
              <div key={task.workspace.id} className={styles.taskAndMembers}>
                <TaskRow
                  task={task}
                  project={null}
                  selected={selected === task.workspace.id}
                  unread={isUnreadChat(task.chat, task.chat.id === seeingChatId)}
                  waiting={own.length > 0 ? questionsIn(task.workspace.id, own) : 0}
                  led={led.has(task.workspace.id)}
                  until={taskUntil(task.workspace)}
                  colour={colourOf(task.chat)}
                  onRoute={onRoute}
                  menuOpen={menuOpen === task.workspace.id}
                  onMenu={(anchor) => onMenu(task.workspace.id, anchor)}
                />
                {own.length > 0 && (
                  <div className={styles.members}>
                    {own.map(({ task: member, number }) => {
                      const memberUnread = isUnreadChat(member.chat, member.chat.id === seeingChatId)
                      const memberReadDone = markOf(member.chat) === 'done' && !memberUnread
                      return (
                        <button
                          key={member.workspace.id}
                          type="button"
                          title={`${member.chat.title}\n${standsWords(member.chat)}`}
                          className={`${styles.member} ${selected === member.workspace.id ? styles.selectedTask : ''} ${memberUnread ? styles.unreadTask : ''} ${memberReadDone ? styles.readDone : ''}`}
                          onClick={() => onRoute({ kind: 'task', workspaceId: member.workspace.id })}
                          onContextMenu={(event) => {
                            event.preventDefault()
                            onMenu(member.workspace.id, event.currentTarget)
                          }}
                        >
                          <MarkOrCheck
                            workspaceId={member.workspace.id}
                            chat={member.chat}
                            mark={
                              <TaskMark
                                is={markOf(member.chat)}
                                colour={colourOf(member.chat)}
                                says={standsWords(member.chat)}
                              />
                            }
                          />
                          <span className={styles.memberNumber}>{number}</span>
                          <span className={styles.taskTitle}>{member.chat.title}</span>
                          <span className={isRunning(member.chat) ? styles.running : styles.time}>
                            {memberUnread && <span className={styles.unreadDot} role="img" aria-label="Unread" />}
                            <NotesMark chat={member.chat} />
                            {ago(member.chat.updatedAt)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** A run of an automation: a clock before its time, as the owner chose on 2026-12-09 (option 1 of "automations"). */
function RunMark() {
  return (
    <span className={styles.runMark} title="Started by an automation">
      <Icon src={iconClock12} size={12} />
    </span>
  )
}

/** The answer of a task that is done mentions something that nobody has to do: three short lines before its time. */
function NotesMark({ chat }: { chat: Chat }) {
  const notes = notesOf(chat)
  if (notes === 0) return null
  const says = `${notes} ${notes === 1 ? 'note' : 'notes'} in its last answer`
  return (
    <span className={styles.runMark} role="img" aria-label={says} title={says}>
      <Icon src={iconNotes} size={12} />
    </span>
  )
}

/**
 * Sidebar / Task of the design: the mark of how it stands, its title, and when it last did something. Under its title is
 * what is left of it, where something is, and under a heading of all projects the name of its project. A run of an
 * automation has a clock before its time.
 */
function TaskRow({
  task: { workspace, chat },
  project,
  selected,
  unread = false,
  waiting = 0,
  led = false,
  until = null,
  colour,
  onRoute,
  menuOpen,
  onMenu,
}: {
  task: Task
  project: string | null
  selected: boolean
  unread?: boolean
  /** A main chat: how many questions wait in it and in its tasks. */
  waiting?: number
  /** Vecdo Bot leads it: its mark is at the right of its title. */
  led?: boolean
  /** Until when, where the user handed it over by itself. */
  until?: number | null
  /** The colour of its agent, for Pixel V while it works. */
  colour: string
  onRoute: (route: Route) => void
  menuOpen: boolean
  /** Opens its menu, like Archive and Delete, under `anchor`. */
  onMenu: (anchor: HTMLElement) => void
}) {
  const is = markOf(chat)
  const readDone = is === 'done' && !unread
  const left = leftLine(chat)
  return (
    <div className={`${styles.taskLine} ${menuOpen ? styles.taskLineOpen : ''}`}>
      <button
        type="button"
        title={[chat.title, project, left && standsWords(chat)].filter(Boolean).join('\n')}
        className={`${styles.task} ${project || left ? styles.taskOfProject : ''} ${selected ? styles.selectedTask : ''} ${unread ? styles.unreadTask : ''} ${readDone ? styles.readDone : ''}`}
        onClick={() => onRoute({ kind: 'task', workspaceId: workspace.id })}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.currentTarget.parentElement ?? event.currentTarget)
        }}
      >
        <MarkOrCheck
          workspaceId={workspace.id}
          chat={chat}
          mark={<TaskMark is={is} colour={colour} says={left ? undefined : standsWords(chat)} />}
        />
        <span className={styles.taskText}>
          <span className={styles.taskTop}>
            <span className={styles.taskTitle}>{chat.title}</span>
            {led && <BotMark led until={until} />}
            {waiting > 0 && <span className={styles.waitingCount}>{waiting}</span>}
            <span className={isRunning(chat) ? styles.running : styles.time}>
              {unread && <span className={styles.unreadDot} role="img" aria-label="Unread" />}
              <NotesMark chat={chat} />
              {workspace.automationId && <RunMark />}
              {ago(chat.updatedAt)}
            </span>
          </span>
          {left ? (
            <span className={styles.leftLine}>
              <span className={styles.leftNeed}>{left.text}</span>
              {left.more > 0 && <span className={styles.leftMore}>+{left.more}</span>}
              {project && <span className={styles.leftProject}>· {project}</span>}
            </span>
          ) : (
            project && <span className={styles.taskProject}>{project}</span>
          )}
        </span>
      </button>
      <button
        type="button"
        className={styles.taskMore}
        aria-label={`What to do with ${chat.title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(event) => onMenu(event.currentTarget.parentElement ?? event.currentTarget)}
      >
        <Icon src={iconMore} size={14} />
      </button>
    </div>
  )
}

/**
 * The menu of the heading, like the sidebars of Claude and Conductor: Group by, Sort by and Filter by project, account
 * and model open a menu beside it with a check at what is chosen, then New project and Reset to defaults.
 */
function viewMenu(
  view: SidebarView,
  projects: Project[],
  keep: (view: SidebarView) => void,
  onAddProject: () => void,
  hidden: Project[],
  onShow: (projectId: string) => void,
  unreadCount: number,
  onMarkAllRead: (() => void) | undefined,
  filters: TaskFilters,
): MenuSection[] {
  const byProject = view.group === 'project'
  const groupedByProject = byProject && !view.unreadOnly
  // Your own order is one of projects: tasks in flat or grouped task lists go by when they did something.
  const sort = !groupedByProject && view.sort === 'manual' ? 'recent' : view.sort
  const sorts = groupedByProject ? SORTS : SORTS.filter((s) => s !== 'manual')
  const group = (group: Grouping) => ({
    key: group,
    name: GROUP_NAMES[group],
    selected: view.group === group,
    onPick: () => keep({ ...view, group }),
  })
  const filtered = projects.find(({ id }) => id === view.project)
  const byAccount = filters.accounts.find(({ id }) => id === view.account)
  const byModel = filters.models.find(({ id }) => id === view.model)
  return [
    {
      key: 'view',
      searched: false,
      rows: [
        {
          key: 'group',
          name: 'Group by',
          detail: view.unreadOnly ? 'None' : GROUP_NAMES[view.group],
          disabled: view.unreadOnly,
          title: view.unreadOnly ? 'Turn off Unread only to group tasks' : undefined,
          opens: view.unreadOnly
            ? undefined
            : {
                width: 180,
                sections: [
                  { key: 'groups', searched: false, rows: (['project', 'date', 'status'] as const).map(group) },
                  { key: 'none', searched: false, rows: [group('none')] },
                ],
              },
        },
        {
          key: 'sort',
          name: 'Sort by',
          detail: SORT_NAMES[sort],
          opens: {
            width: 190,
            sections: [
              {
                key: 'sorts',
                searched: false,
                rows: sorts.map((next) => ({
                  key: next,
                  name: SORT_NAMES[next],
                  selected: sort === next,
                  onPick: () =>
                    keep({
                      ...view,
                      sort: next,
                      // A new order starts the usual way round; your own one from what is shown now.
                      reversed: false,
                      manual:
                        next === 'manual' && view.manual.length === 0
                          ? orderedProjects(projects, view).map(({ id }) => id)
                          : view.manual,
                    }),
                })),
              },
              ...(sort === 'manual'
                ? []
                : [
                    {
                      key: 'direction',
                      searched: false,
                      rows: directions(sort).map((name, index) => ({
                        key: name,
                        name,
                        selected: view.reversed === (index === 1),
                        onPick: () => keep({ ...view, reversed: index === 1 }),
                      })),
                    },
                  ]),
            ],
          },
        },
        {
          key: 'filter',
          name: 'Filter by project',
          detail: filtered?.name ?? 'All',
          opens: {
            width: 240,
            search: 'Search projects',
            sections: [
              {
                key: 'all',
                searched: false,
                rows: [
                  {
                    key: 'all',
                    name: 'All projects',
                    selected: !filtered,
                    onPick: () => keep({ ...view, project: null }),
                  },
                ],
              },
              {
                key: 'projects',
                searched: true,
                rows: recentProjects(projects).map((project) => ({
                  key: project.id,
                  name: project.name,
                  selected: filtered?.id === project.id,
                  onPick: () => keep({ ...view, project: project.id }),
                })),
              },
            ],
          },
        },
        {
          key: 'account',
          name: 'Filter by account',
          detail: byAccount?.label ?? 'All',
          opens: {
            width: 240,
            search: 'Search accounts',
            sections: [
              {
                key: 'all',
                searched: false,
                rows: [
                  {
                    key: 'all',
                    name: 'All accounts',
                    selected: !byAccount,
                    onPick: () => keep({ ...view, account: null }),
                  },
                ],
              },
              {
                key: 'accounts',
                searched: true,
                note: 'No task has run on an account yet',
                rows: filters.accounts.map((account) => ({
                  key: account.id,
                  lead: <Tile name={account.label} family={account.family} />,
                  name: account.label,
                  detail: FAMILY_NAMES[account.family],
                  selected: byAccount?.id === account.id,
                  onPick: () => keep({ ...view, account: account.id }),
                })),
              },
            ],
          },
        },
        {
          key: 'model',
          name: 'Filter by model',
          detail: byModel?.name ?? 'All',
          opens: {
            width: 240,
            search: 'Search models',
            sections: [
              {
                key: 'all',
                searched: false,
                rows: [
                  {
                    key: 'all',
                    name: 'All models',
                    selected: !byModel,
                    onPick: () => keep({ ...view, model: null }),
                  },
                ],
              },
              {
                key: 'models',
                searched: true,
                note: 'No task has run with a model yet',
                rows: filters.models.map((model) => ({
                  key: model.id,
                  name: model.name,
                  selected: byModel?.id === model.id,
                  onPick: () => keep({ ...view, model: model.id }),
                })),
              },
            ],
          },
        },
        {
          key: 'unread',
          name: 'Unread only',
          detail: unreadCount > 0 ? `${unreadCount}` : undefined,
          selected: view.unreadOnly,
          onPick: () => keep({ ...view, unreadOnly: !view.unreadOnly }),
        },
      ],
    },
    {
      key: 'add',
      searched: false,
      rows: [
        { key: 'project', icon: iconFolderPlus, name: 'New project', onPick: onAddProject },
        ...(hidden.length > 0
          ? [
              {
                key: 'hidden',
                icon: iconShow,
                name: 'Hidden projects',
                detail: `${hidden.length}`,
                opens: {
                  width: 240,
                  sections: [
                    {
                      key: 'hidden',
                      heading: 'Show in the sidebar again',
                      searched: false,
                      rows: recentProjects(hidden).map((project) => ({
                        key: project.id,
                        icon: projectIcon(project),
                        name: project.name,
                        onPick: () => onShow(project.id),
                      })),
                    },
                  ],
                },
              },
            ]
          : []),
      ],
    },
    {
      key: 'reset',
      searched: false,
      rows: [
        {
          key: 'mark-all-read',
          icon: iconCheck,
          name: filtered ? `Mark all read in ${filtered.name}` : 'Mark all read',
          detail: unreadCount > 0 ? `${unreadCount}` : undefined,
          disabled: unreadCount === 0 || !onMarkAllRead,
          onPick: () => onMarkAllRead?.(),
        },
        {
          key: 'reset',
          name: 'Reset to defaults',
          disabled: isDefaultView(view),
          onPick: () => keep({ ...DEFAULT_VIEW, manual: view.manual }),
        },
      ],
    },
  ]
}
