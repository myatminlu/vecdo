import { ago } from '@vecdo/protocol'
import { useRef, useState } from 'react'
import dotWaiting from '../assets/dot-waiting.svg'
import iconChart from '../assets/icon-chart.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconChevronRight from '../assets/icon-chevron-right.svg'
import iconDisclosure from '../assets/icon-disclosure.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderPlus from '../assets/icon-folder-plus.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconPanelLeft from '../assets/icon-panel-left.svg'
import iconPlus from '../assets/icon-plus.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSearch from '../assets/icon-search.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconSkills from '../assets/icon-skills.svg'
import iconSort from '../assets/icon-sort-14.svg'
import iconUsers from '../assets/icon-users.svg'
import { Menu } from '../parts/Menu.tsx'
import { Icon } from '../parts/parts.tsx'
import { useSortable } from '../parts/sortable.ts'
import type { EngineData } from '../state/engine-state.ts'
import {
  decisionBox,
  isRunning,
  type ProjectOrder,
  type ProjectSort,
  RECENT_FIRST,
  type Route,
  type SidebarProject,
  sidebarProjects,
  type Task,
} from './plan.ts'
import styles from './Sidebar.module.css'

const LATER = 'Comes later'

/** The projects whose tasks the user has folded away, kept in this window between starts. */
const CLOSED_KEY = 'vecdo.sidebar.closed'

/** How the user orders the projects, kept in this window like the folded ones. */
const ORDER_KEY = 'vecdo.sidebar.order'

function readOrder(): ProjectOrder {
  try {
    const kept = JSON.parse(localStorage.getItem(ORDER_KEY) ?? 'null') as Partial<ProjectOrder> | null
    const sort: ProjectSort = kept?.sort === 'name' || kept?.sort === 'manual' ? kept.sort : 'recent'
    const manual = Array.isArray(kept?.manual) ? kept.manual.filter((id) => typeof id === 'string') : []
    return { sort, manual }
  } catch {
    return RECENT_FIRST
  }
}

/** The ways to order the projects, in the menu of the Projects heading. */
const SORTS: { sort: ProjectSort; name: string }[] = [
  { sort: 'recent', name: 'Used last first' },
  { sort: 'name', name: 'By name' },
  { sort: 'manual', name: 'As I drag them' },
]

function readClosed(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Sidebar of the design: the same on every screen. */
export function Sidebar({
  data,
  tasks,
  route,
  macOS,
  onRoute,
  onAddProject,
  onSearch,
  onHide,
}: {
  data: EngineData
  tasks: Task[]
  route: Route
  macOS: boolean
  onRoute: (route: Route) => void
  /** Opens the ways to add a project under the button. */
  onAddProject: (anchor: HTMLElement) => void
  onSearch: () => void
  /** Hides the sidebar, until the button of the title bar or ⌘B shows it again. */
  onHide: () => void
}) {
  const [closed, setClosed] = useState(readClosed)
  const [projectsOpen, setProjectsOpen] = useState(true)
  const [order, setOrder] = useState(readOrder)
  const [sorting, setSorting] = useState(false)
  const sortButton = useRef<HTMLButtonElement>(null)
  const waiting = decisionBox(tasks)
  const projects = sidebarProjects(data.projects, tasks, order)
  const keepOrder = (next: ProjectOrder) => {
    setOrder(next)
    localStorage.setItem(ORDER_KEY, JSON.stringify(next))
  }
  // Dragging a project puts the projects in the user's own order.
  const sortable = useSortable({
    axis: 'y',
    keys: projects.map(({ project }) => project.id),
    onMove: (manual) => keepOrder({ sort: 'manual', manual }),
  })
  const tools = data.skills && data.skills.length + data.servers.reduce((sum, s) => sum + s.tools.length, 0)
  const selected = route.kind === 'task' ? route.workspaceId : null
  const shownProject = route.kind === 'project' ? route.projectId : null

  const fold = (projectId: string) => {
    const next = new Set(closed)
    if (!next.delete(projectId)) next.add(projectId)
    setClosed(next)
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]))
  }

  return (
    <nav className={styles.sidebar} aria-label="Sidebar">
      <div className={styles.windowBar}>
        {macOS && <span className={styles.windowButtons} />}
        <p className={styles.appName}>Vecdo</p>
        <button
          type="button"
          className={styles.hide}
          aria-label="Hide the sidebar"
          title="⌘B"
          data-shortcut="⌘B"
          onClick={onHide}
        >
          <Icon src={iconPanelLeft} />
        </button>
      </div>

      <div className={styles.mainMenu}>
        <button
          type="button"
          className={styles.search}
          title={macOS ? 'Search (⌘K)' : 'Search (Ctrl+K)'}
          data-shortcut="⌘K"
          onClick={onSearch}
        >
          <Icon src={iconSearch} />
          <span className={styles.searchText}>Search</span>
        </button>
        <button
          type="button"
          className={`${styles.menuRow} ${route.kind === 'new' ? styles.selected : ''}`}
          data-shortcut="⌘N"
          onClick={() => onRoute({ kind: 'new', projectId: null })}
        >
          <Icon src={iconPlus} />
          <span className={styles.menuName}>New conversation</span>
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
          className={`${styles.menuRow} ${route.kind === 'settings' && route.page === 'skills' ? styles.selected : ''}`}
          onClick={() => onRoute({ kind: 'settings', page: 'skills' })}
        >
          <Icon src={iconSkills} />
          <span className={styles.menuName}>Skills and tools</span>
          {tools !== null && <span className={styles.count}>{tools}</span>}
        </button>
      </div>

      <div className={styles.scroll}>
        <section className={styles.decisionBox} aria-label="Decision Box">
          <div className={styles.boxHeader}>
            <Icon src={iconInbox} size={14} />
            <span className={styles.boxTitle}>Decision Box</span>
            <span className={styles.boxCount}>{waiting.length}</span>
            <button
              type="button"
              className={styles.open}
              data-shortcut="⌘I"
              onClick={() => onRoute({ kind: 'decisions' })}
            >
              Open
            </button>
          </div>
          {waiting.map(({ workspace, chat }) => (
            <button
              key={workspace.id}
              type="button"
              className={`${styles.boxItem} ${selected === workspace.id ? styles.selected : ''}`}
              onClick={() => onRoute({ kind: 'task', workspaceId: workspace.id })}
            >
              <img className={styles.dot} src={dotWaiting} width={8} height={20} alt="" />
              <span className={styles.boxText}>
                <span className={styles.boxTop}>
                  <span className={styles.boxTask}>{chat.title}</span>
                  <span className={styles.time}>{ago(chat.updatedAt)}</span>
                </span>
                <span className={styles.need}>{chat.waitingFor?.title}</span>
              </span>
            </button>
          ))}
        </section>

        <section className={styles.projects} aria-label="Projects">
          <div className={styles.projectsHeader}>
            <button
              type="button"
              className={`${styles.disclosure} ${projectsOpen ? '' : styles.folded}`}
              aria-expanded={projectsOpen}
              aria-label="Projects"
              onClick={() => setProjectsOpen(!projectsOpen)}
            >
              <Icon src={iconDisclosure} size={12} />
            </button>
            <span className={styles.quiet}>Projects</span>
            <span className={styles.quiet}>{data.projects.length}</span>
            <span className={styles.space} />
            <button
              ref={sortButton}
              type="button"
              className={styles.iconButton}
              aria-label="Order of the projects"
              aria-haspopup="menu"
              aria-expanded={sorting}
              title="Order of the projects"
              onClick={() => setSorting(!sorting)}
            >
              <Icon src={iconSort} size={14} />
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
          {sorting && (
            <Menu
              anchor={sortButton}
              align="right"
              sections={[
                {
                  key: 'sort',
                  heading: 'Order of the projects',
                  searched: false,
                  rows: SORTS.map(({ sort, name }) => ({
                    key: sort,
                    icon: iconSort,
                    name,
                    selected: order.sort === sort,
                    onPick: () =>
                      keepOrder({
                        sort,
                        // Starting the own order from what is shown now, until the user drags.
                        manual: sort === 'manual' && order.manual.length === 0 ? sortable.order : order.manual,
                      }),
                  })),
                },
              ]}
              onClose={() => setSorting(false)}
            />
          )}
          {projectsOpen &&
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
                    drag={sortable.handle(id)}
                    onFold={() => fold(id)}
                    onRoute={onRoute}
                  />
                </div>,
              ]
            })}
        </section>
      </div>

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
        <button type="button" className={styles.iconButton} aria-label="Usage" title={LATER}>
          <Icon src={iconChart} />
        </button>
      </div>
    </nav>
  )
}

/** Sidebar / Project of the design, Expanded or Collapsed, with its tasks (Sidebar / Task). */
function ProjectRows({
  item: { project, tasks, count },
  open,
  selected,
  shown,
  drag,
  onFold,
  onRoute,
}: {
  item: SidebarProject
  open: boolean
  selected: string | null
  /** Its page is shown. */
  shown: boolean
  /** Pressing its header and moving drags it to another place. */
  drag: { onPointerDown: (event: React.PointerEvent) => void }
  onFold: () => void
  onRoute: (route: Route) => void
}) {
  return (
    <div className={styles.project}>
      <div className={`${styles.projectHeader} ${shown ? styles.shownProject : ''}`} {...drag}>
        <button
          type="button"
          className={styles.projectChevron}
          onPointerDown={(event) => event.stopPropagation()}
          aria-expanded={open}
          aria-label={open ? `Fold ${project.name}` : `Unfold ${project.name}`}
          onClick={onFold}
        >
          <Icon src={open ? iconChevronDown : iconChevronRight} size={12} />
        </button>
        <button
          type="button"
          className={styles.projectFold}
          title={`The tasks of ${project.name} by day`}
          onClick={() => onRoute({ kind: 'project', projectId: project.id })}
        >
          <Icon src={project.git ? iconRepository : iconFolder} />
          <span className={styles.projectName}>{project.name}</span>
          <span className={styles.quiet}>{count}</span>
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
              {path.split('/').filter(Boolean).at(-1) ?? path}
            </span>
          ))}
        </div>
      )}
      {open && tasks.length > 0 && (
        <div className={styles.tasks}>
          {tasks.map(({ workspace, chat }) => (
            <button
              key={workspace.id}
              type="button"
              title={chat.title}
              className={`${styles.task} ${selected === workspace.id ? styles.selectedTask : ''}`}
              onClick={() => onRoute({ kind: 'task', workspaceId: workspace.id })}
            >
              <span
                className={
                  chat.status === 'waiting' ? styles.dotWaiting : isRunning(chat) ? styles.dotRunning : styles.dotNone
                }
              />
              <span className={styles.taskTitle}>{chat.title}</span>
              <span className={isRunning(chat) ? styles.running : styles.time}>{ago(chat.updatedAt)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
