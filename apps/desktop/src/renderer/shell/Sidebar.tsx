import { ago, type Chat, FAMILY_NAMES, latestOf, type Project, stateOf, type Workspace } from '@vecdo/protocol'
import { memo, type ReactNode, useRef, useState } from 'react'
import { lastName } from '../../shared/paths.ts'
import { Logo } from '../appearance/Brand.tsx'
import { putAwayOf, putAwayWords } from '../archive/plan.ts'
import iconArchive from '../assets/icon-archive.svg'
import iconBoard from '../assets/icon-board.svg'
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
import iconListChecks from '../assets/icon-list-checks.svg'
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
import { FilterChips, FilteredOut, filterRow } from '../parts/Filter.tsx'
import { type Filter, lets } from '../parts/filtering.ts'
import { Menu, type MenuRow, type MenuSection } from '../parts/Menu.tsx'
import { AccountTile, accountColour, HiddenMark, Icon, projectIcon } from '../parts/parts.tsx'
import { useSortable } from '../parts/sortable.ts'
import { TaskMark } from '../parts/TaskMark.tsx'
import { leftLine, markOf, notesOf, saysDone, standsWords } from '../parts/task-marks.ts'
import { isSecondHalf } from '../parts/useMeant.ts'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import { Lead, SELECT_LINE, SelectBox, usePlace } from '../selection/Selection.tsx'
import { type SidebarData, useEveryMinute } from '../state/same.ts'
import { hiddenWords, seenOf, visibilityFilter } from './hiding.ts'
import { type BoxEntry, boxOf, familyQuestions, foldedBox, type Member } from './lead.ts'
import { useOpenTask } from './open-task.ts'
import { NotListedContext } from './Pause.tsx'
import {
  boxCount,
  DEFAULT_VIEW,
  filteredOut,
  filteredTasks,
  type Grouping,
  isDefaultView,
  isFiltered,
  isRunning,
  isUnreadChat,
  keptView,
  movedTabs,
  NO_FILTERS,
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
  seeing = [],
  onMarkAllRead,
  onRoute,
  onOpenBeside,
  onAddProject,
  onSearch,
  onKeepIdea,
  onHide,
  taskActions,
  projectActions,
  onShowProject,
  onSelect,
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
  seeing?: readonly string[]
  /** Marks all supplied unread tasks as read. */
  onMarkAllRead?: (tasks: readonly Task[]) => void
  onRoute: (route: Route) => void
  /** Shows the chat of a task beside the page, which stays: for the Decision Box. The list of tasks opens its page. */
  onOpenBeside: (workspaceId: string) => void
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
  /** Shows the box of every task here, to do something with several at once (selection/Selection.tsx). */
  onSelect?: () => void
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
  /** The view when the menu of the heading opened, `null` while it is closed. */
  const [viewing, setViewing] = useState<SidebarView | null>(null)
  /** The older ones of the Decision Box are open. */
  const [olderOpen, setOlderOpen] = useState(false)
  const viewButton = useRef<HTMLButtonElement>(null)
  /** The menu of a task or a project, under the row it belongs to. */
  const rowMenu = useRowMenu(264, 'right')
  // The Decision Box is a list of its own: it has tasks that the filters of the other one leave out, so that "Select all"
  // and a range in one of them never take what stands in the other. The one of all tasks is the last, which counts first.
  const boxPlace = usePlace('decisions', { beside: true })
  const place = usePlace('sidebar')
  const openMenu = (key: string, rows: MenuRow[], anchor: HTMLElement) => {
    if (rows.length > 0) rowMenu.open(key, rows, anchor)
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
  const { listed, hidden, tasks: there } = sidebarOf(shownProjects, tasks)
  // So are the tasks that they hid, until something new in one needs them or its filter asks for them (hiding.ts).
  const seen = seenOf(there, kept.visibility)
  const { tasks: unfiltered } = seen
  /** The colour of the account of a chat's last turn, for Pixel V while it works and its check when it is done. */
  const colourOf = (chat: Chat) => {
    const account = data.accounts.find(({ id }) => id === chat.lastTurn?.accountId)
    if (account) return accountColour(account)
    return stateOf(chat).is === 'done' ? 'var(--status-done)' : 'var(--status-running)'
  }
  const used = taskFiltersOf(unfiltered, data.accounts)
  const view = viewOf({ ...kept, visibility: seen.visibility }, listed, used)
  // Only the tasks of the accounts and the models that are chosen, and the hidden ones where they are. The Decision Box keeps
  // every question, like for a project.
  const inSidebar = filteredTasks(unfiltered, view)
  const byProject = view.group === 'project'
  const projects = sidebarProjects(listed, inSidebar, view, data.chats, seeing)
  const groups = byProject ? [] : taskGroups(inSidebar, view)
  /** The one project whose tasks are listed, when only one is chosen: it needs no name under each task. */
  const onlyProject = view.projects.length === 1 ? (listed.find(({ id }) => id === view.projects[0]) ?? null) : null
  const scopedUnread = unreadTasksOf(inSidebar, seeing, view.projects, view)
  /** The unread tasks that the filters leave out, which "Mark all read" does not touch. */
  const otherUnread = isFiltered(view) ? unreadTasksOf(unfiltered, seeing).length - scopedUnread.length : 0
  const listedNow = view.unreadOnly
    ? scopedUnread
    : byProject
      ? projects.flatMap(({ tasks, members }) => [...tasks, ...[...members.values()].flat().map(({ task }) => task)])
      : groups.flatMap((group) => group.tasks)
  /** The tasks that the filters leave out of the list, which are counted at its end. */
  const notListed = filteredOut(unfiltered, listedNow)
  /** The same with the hidden ones: "Pause all" means them too, and says so. */
  const notThere = filteredOut(there, listedNow)
  /** All that is hidden or archived, for the way to it at the end of the list. */
  const putAway = putAwayOf(tasks)
  const keepView = (next: SidebarView) => {
    if (next.unreadOnly && !view.unreadOnly) setProjectsOpen(true)
    setKept(next)
    localStorage.setItem(VIEW_KEY, JSON.stringify(next))
  }
  const filters = [
    ...filtersOf(view, listed, used, keepView),
    ...visibilityFilter(seen, (visibility) => keepView({ ...view, visibility })),
  ]
  const clearFilters = () => keepView({ ...view, ...NO_FILTERS })
  /** Said when none of the tasks has all that is chosen. */
  const noTasks =
    view.accounts.length + view.models.length + view.visibility.length > 0
      ? `No tasks match ${filters.filter(({ chosen }) => chosen.length > 0).length > 1 ? 'these filters' : 'this filter'}`
      : there.some(({ workspace }) => lets(view.projects, workspace.projectId))
        ? 'All tasks here are hidden'
        : onlyProject
          ? `No tasks in ${onlyProject.name} yet`
          : isFiltered(view)
            ? 'No tasks in these projects yet'
            : 'No tasks yet'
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
  const beside = useOpenTask()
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
    const isOpen = selected === workspace.id || beside === workspace.id
    return (
      <div key={workspace.id} className={`${styles.boxRow} ${SELECT_LINE}`}>
        <SelectBox id={workspace.id} title={chat.title} />
        <button
          type="button"
          data-select={workspace.id}
          title={[chat.title, need, hiddenWords(task)].filter(Boolean).join('\n')}
          className={`${styles.boxItem} ${isOpen ? styles.selected : ''}`}
          aria-current={isOpen || undefined}
          onClick={() => onOpenBeside(workspace.id)}
          // The same menu as in the list below, like to hand the task to Vecdo Bot.
          onContextMenu={(event) => {
            event.preventDefault()
            openMenu(workspace.id, taskActions(task), event.currentTarget)
          }}
        >
          <span className={styles.dot}>
            <Lead>
              <TaskMark is={left === undefined ? 'needs' : markOf(chat)} colour={colourOf(chat)} />
            </Lead>
          </span>
          <span className={styles.boxText}>
            <span className={styles.boxTop}>
              <span className={styles.boxTask}>{chat.title}</span>
              {led.has(workspace.id) && <BotMark led />}
              <span className={styles.time}>
                {/* One that the user hid is here only because it needs them. */}
                <HiddenMark words={hiddenWords(task)} />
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
            onClick={(event) => {
              if (!isSecondHalf(event)) onPutAway(chat.id, asked.at)
            }}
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
          className={`${styles.menuRow} ${route.kind === 'board' ? styles.selected : ''}`}
          title="Every task once, by whose turn it is"
          onClick={() => onRoute({ kind: 'board' })}
        >
          <Icon src={iconBoard} />
          {/* How many need the user stands once in the sidebar, at the Decision Box. */}
          <span className={styles.menuName}>Board</span>
        </button>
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
                aside > 0 ? `${aside} set aside for you, for which no task waits` : '',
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
          <div className={styles.boxList} {...boxPlace}>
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
          {(scopedUnread.length > 0 || view.unreadOnly) && (
            <button
              type="button"
              className={`${styles.unreadFilter} ${view.unreadOnly ? styles.unreadFilterOn : ''}`}
              aria-pressed={view.unreadOnly}
              aria-label={view.unreadOnly ? 'Show all tasks' : `Show ${scopedUnread.length} unread tasks`}
              title={
                view.unreadOnly
                  ? 'Show all tasks'
                  : ['Show unread tasks only', ...(otherUnread > 0 ? [othersStay(otherUnread)] : [])].join('\n')
              }
              onClick={() => keepView({ ...view, unreadOnly: !view.unreadOnly })}
            >
              <span className={styles.unreadFilterDot} />
              <span>Unread {scopedUnread.length}</span>
            </button>
          )}
          <span className={styles.space} />
          <button
            ref={viewButton}
            type="button"
            className={styles.iconButton}
            aria-label="Group, sort and filter"
            aria-haspopup="menu"
            aria-expanded={viewing !== null}
            title="Group, sort and filter"
            onClick={() => setViewing(viewing ? null : view)}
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
              { count: putAway.length, onOpen: () => onRoute({ kind: 'archive' }) },
              listedNow.length > 0 ? onSelect : undefined,
              {
                count: scopedUnread.length,
                more: otherUnread,
                onMarkAllRead: onMarkAllRead ? () => onMarkAllRead(scopedUnread) : undefined,
              },
              filters.map((filter, at) =>
                filterRow(filter, [viewing.projects, viewing.accounts, viewing.models][at] ?? []),
              ),
            )}
            onClose={(by) => {
              setViewing(null)
              if (by === 'keys') viewButton.current?.focus()
            }}
          />
        )}
        <FilterChips className={styles.taskFilters} filters={filters} onClear={clearFilters} />
        {projectsOpen && view.unreadOnly && (
          <div className={styles.unreadBar}>
            <span className={styles.quiet}>
              {scopedUnread.length === 0 ? 'No unread tasks' : `${scopedUnread.length} unread`}
            </span>
            <span className={styles.space} />
            {scopedUnread.length > 0 && onMarkAllRead && (
              <button
                type="button"
                className={styles.unreadAction}
                title={otherUnread > 0 ? othersStay(otherUnread) : undefined}
                onClick={() => onMarkAllRead(scopedUnread)}
              >
                {otherUnread > 0 ? `Mark ${scopedUnread.length} read` : 'Mark all read'}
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
        <div className={styles.scroll} {...place}>
          {projectsOpen && view.unreadOnly && scopedUnread.length > 0 && (
            <div className={styles.group}>
              {scopedUnread.map((task) => (
                <TaskRow
                  key={task.workspace.id}
                  task={task}
                  project={
                    onlyProject ? null : (data.projects.find(({ id }) => id === task.workspace.projectId)?.name ?? null)
                  }
                  selected={selected === task.workspace.id}
                  unread
                  led={led.has(task.workspace.id)}
                  until={taskUntil(task.workspace)}
                  colour={colourOf(task.chat)}
                  onRoute={onRoute}
                  menuOpen={rowMenu.openKey === task.workspace.id}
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
                    seeing={seeing}
                    drag={sortable.handle(id)}
                    questionsIn={(lead, members) => familyQuestions(lead, members, data.waiting, data.chats).length}
                    led={led}
                    taskUntil={taskUntil}
                    handed={leadsUntil(item.project)}
                    colourOf={colourOf}
                    onFold={() => fold(id)}
                    onRoute={onRoute}
                    menuOpen={rowMenu.openKey}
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
                      onlyProject
                        ? null
                        : (data.projects.find(({ id }) => id === task.workspace.projectId)?.name ?? null)
                    }
                    selected={selected === task.workspace.id}
                    unread={isUnreadChat(task.chat, seeing.includes(task.chat.id))}
                    led={led.has(task.workspace.id)}
                    until={taskUntil(task.workspace)}
                    colour={colourOf(task.chat)}
                    onRoute={onRoute}
                    menuOpen={rowMenu.openKey === task.workspace.id}
                    onMenu={(anchor) => openMenu(task.workspace.id, taskActions(task), anchor)}
                  />
                ))}
              </div>
            ))}
          {rowMenu.menu}
          {projectsOpen &&
            !view.unreadOnly &&
            (byProject ? isFiltered(view) && projects.length === 0 : groups.length === 0) && (
              <p className={styles.noTasks}>{noTasks}</p>
            )}
          {projectsOpen && (
            <FilteredOut
              filters={filters}
              count={view.unreadOnly ? otherUnread : notListed.size}
              what={view.unreadOnly ? 'unread' : ''}
              onClear={clearFilters}
            />
          )}
          {/* Where whoever looks for a task that is not in the list comes to in the end. */}
          {projectsOpen && !view.unreadOnly && putAway.length > 0 && (
            <button
              type="button"
              className={`${styles.putAway} ${route.kind === 'archive' ? styles.selectedTask : ''}`}
              title="Hidden and archived tasks of all projects"
              onClick={() => onRoute({ kind: 'archive' })}
            >
              <Icon src={iconArchive} />
              <span className={styles.quiet}>{putAwayWords(putAway)}</span>
            </button>
          )}
        </div>
      </section>

      {notice}
      <NotListedContext value={notThere}>{pause}</NotListedContext>
      {finished > 0 && onCleanUp && (
        <button
          type="button"
          className={styles.cleanUp}
          title={[
            'Of the tasks that are done, those with folders that nothing needs any more. These take space on this disk.',
            'Their chats and branches stay.',
            isFiltered(view) ? 'Of all projects, also those that the filter leaves out.' : '',
          ]
            .filter(Boolean)
            .join('\n')}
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
  seeing,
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
  seeing: readonly string[]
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
  menuOpen: string | null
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
                  unread={isUnreadChat(task.chat, seeing.includes(task.chat.id))}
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
                      const memberUnread = isUnreadChat(member.chat, seeing.includes(member.chat.id))
                      const memberReadDone = saysDone(markOf(member.chat)) && !memberUnread
                      return (
                        <div key={member.workspace.id} className={`${styles.memberLine} ${SELECT_LINE}`}>
                          <SelectBox id={member.workspace.id} title={member.chat.title} />
                          <button
                            type="button"
                            data-select={member.workspace.id}
                            title={`${member.chat.title}\n${standsWords(member.chat)}`}
                            className={`${styles.member} ${selected === member.workspace.id ? styles.selectedTask : ''} ${memberUnread ? styles.unreadTask : ''} ${memberReadDone ? styles.readDone : ''}`}
                            onClick={() => onRoute({ kind: 'task', workspaceId: member.workspace.id })}
                            onContextMenu={(event) => {
                              event.preventDefault()
                              onMenu(member.workspace.id, event.currentTarget)
                            }}
                          >
                            <Lead>
                              <TaskMark
                                is={markOf(member.chat)}
                                colour={colourOf(member.chat)}
                                says={standsWords(member.chat)}
                              />
                            </Lead>
                            <span className={styles.memberNumber}>{number}</span>
                            <span className={styles.taskTitle}>{member.chat.title}</span>
                            <span className={isRunning(member.chat) ? styles.running : styles.time}>
                              {memberUnread && <span className={styles.unreadDot} role="img" aria-label="Unread" />}
                              <HiddenMark words={hiddenWords(member)} />
                              <NotesMark chat={member.chat} />
                              {ago(latestOf(member.chat))}
                            </span>
                          </button>
                        </div>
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
 * automation has a clock before its time, and one that the user hid an eye that is crossed out.
 */
function TaskRow({
  task,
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
  const { workspace, chat } = task
  const is = markOf(chat)
  const readDone = saysDone(is) && !unread
  const left = leftLine(chat)
  return (
    <div className={`${styles.taskLine} ${SELECT_LINE} ${menuOpen ? styles.taskLineOpen : ''}`}>
      <SelectBox id={workspace.id} title={chat.title} />
      <button
        type="button"
        data-select={workspace.id}
        // The mark of a hidden one goes with the time while the row is pointed at, so its words are here too.
        title={[chat.title, project, standsWords(chat), hiddenWords(task)].filter(Boolean).join('\n')}
        className={`${styles.task} ${project || left ? styles.taskOfProject : ''} ${selected ? styles.selectedTask : ''} ${unread ? styles.unreadTask : ''} ${readDone ? styles.readDone : ''}`}
        onClick={() => onRoute({ kind: 'task', workspaceId: workspace.id })}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.currentTarget.parentElement ?? event.currentTarget)
        }}
      >
        <Lead>
          <TaskMark is={is} colour={colour} says={left ? undefined : standsWords(chat)} />
        </Lead>
        <span className={styles.taskText}>
          <span className={styles.taskTop}>
            <span className={styles.taskTitle}>{chat.title}</span>
            {led && <BotMark led until={until} />}
            {waiting > 0 && <span className={styles.waitingCount}>{waiting}</span>}
            <span className={isRunning(chat) ? styles.running : styles.time}>
              {unread && <span className={styles.unreadDot} role="img" aria-label="Unread" />}
              <HiddenMark words={hiddenWords(task)} />
              <NotesMark chat={chat} />
              {workspace.automationId && <RunMark />}
              {ago(latestOf(chat))}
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

/** What the sidebar can be filtered by, for the menu of its heading and for the chips under it. */
function filtersOf(
  view: SidebarView,
  projects: Project[],
  { accounts, models }: TaskFilters,
  keep: (view: SidebarView) => void,
): Filter[] {
  return [
    {
      ...{ one: 'project', many: 'projects', chosen: view.projects },
      options: recentProjects(projects).map((project) => ({
        ...{ id: project.id, name: project.name, icon: projectIcon(project) },
      })),
      onChoose: (projects) => keep({ ...view, projects }),
    },
    {
      ...{ one: 'account', many: 'accounts', chosen: view.accounts, none: 'No task has run on an account yet' },
      options: accounts.map((account) => ({
        ...{ id: account.id, name: account.label, detail: FAMILY_NAMES[account.family] },
        lead: <AccountTile account={account} />,
      })),
      onChoose: (accounts) => keep({ ...view, accounts }),
    },
    {
      ...{ one: 'model', many: 'models', chosen: view.models, none: 'No task has run with a model yet' },
      options: models,
      onChoose: (models) => keep({ ...view, models }),
    },
  ]
}

/** Why "Mark all read" is not about every unread task while the list is filtered. */
const othersStay = (count: number) => `Not the ${count} unread that the filter leaves out`

/**
 * The menu of the heading, like the sidebars of Claude and Conductor: Group by, Sort by and Filter by project, account
 * and model, and by what is hidden once something is (`filterRows`), open a menu beside it with a check at what is chosen,
 * then New project, the way to what is hidden and archived, and what is done with many tasks.
 */
function viewMenu(
  view: SidebarView,
  projects: Project[],
  keep: (view: SidebarView) => void,
  onAddProject: () => void,
  hidden: Project[],
  onShow: (projectId: string) => void,
  putAway: { count: number; onOpen: () => void },
  onSelect: (() => void) | undefined,
  unread: { count: number; more: number; onMarkAllRead: (() => void) | undefined },
  filterRows: MenuRow[],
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
  // One project alone is said by its name. With another filter it is a number, because "all" would be too much.
  const alone = view.accounts.length + view.models.length + view.visibility.length === 0 && view.projects.length === 1
  const [projectId] = alone ? view.projects : []
  const only = projects.find(({ id }) => id === projectId)
  const some = !only && unread.more > 0 && unread.count > 0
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
        ...filterRows,
        {
          key: 'unread',
          name: 'Unread only',
          detail: unread.count > 0 ? `${unread.count}` : undefined,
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
        {
          key: 'archive',
          icon: iconArchive,
          name: 'Hidden and archived',
          ...(putAway.count > 0 ? { detail: `${putAway.count}` } : {}),
          onPick: putAway.onOpen,
        },
      ],
    },
    {
      key: 'reset',
      searched: false,
      rows: [
        ...(onSelect ? [{ key: 'select', icon: iconListChecks, name: 'Select tasks…', onPick: onSelect }] : []),
        {
          key: 'mark-all-read',
          icon: iconCheck,
          name: only ? `Mark all read in ${only.name}` : some ? `Mark ${unread.count} read` : 'Mark all read',
          title: unread.more > 0 ? othersStay(unread.more) : undefined,
          detail: unread.count > 0 && !some ? `${unread.count}` : undefined,
          disabled: unread.count === 0 || !unread.onMarkAllRead,
          onPick: () => unread.onMarkAllRead?.(),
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
