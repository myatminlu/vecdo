import type { EngineClient } from '@vecdo/client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AccountsPage } from '../accounts/AccountsPage.tsx'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSettings from '../assets/icon-settings.svg'
import iconSquarePen from '../assets/icon-square-pen.svg'
import iconUsers from '../assets/icon-users.svg'
import { DecisionsPage } from '../decisions/DecisionsPage.tsx'
import { bridge } from '../engine.ts'
import { NewConversation } from '../new-conversation/NewConversation.tsx'
import { useNotifications } from '../notify/useNotifications.ts'
import { PANEL_START, type PanelState, shortcutTool, toggleTool } from '../panel/tools.ts'
import { Menu } from '../parts/Menu.tsx'
import { SearchBox } from '../search/SearchBox.tsx'
import { AgentsPage } from '../settings/AgentsPage.tsx'
import { DeciderPage } from '../settings/DeciderPage.tsx'
import { DefaultModelsPage } from '../settings/DefaultModelsPage.tsx'
import { GeneralPage, WhenToAskPage } from '../settings/GeneralPages.tsx'
import { NotificationsPage } from '../settings/NotificationsPage.tsx'
import { ProjectPage } from '../settings/ProjectPage.tsx'
import type { SettingsPage } from '../settings/plan.ts'
import { SettingsSidebar } from '../settings/SettingsSidebar.tsx'
import { ShortcutsPage } from '../settings/ShortcutsPage.tsx'
import { SkillsPage } from '../settings/SkillsPage.tsx'
import { EngineState, useEngineData } from '../state/engine-state.ts'
import { TaskView } from '../task/TaskView.tsx'
import { BranchMenu } from './BranchMenu.tsx'
import { CloneDialog } from './CloneDialog.tsx'
import { type Route, tasksOf, withoutTab, withTab } from './plan.ts'
import styles from './Shell.module.css'
import { Sidebar } from './Sidebar.tsx'
import { shortcutOf } from './shortcuts.ts'
import { TitleBar, type TitleBarProps } from './TitleBar.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Whether the sidebar is hidden, kept on this computer like the folded projects. */
const SIDEBAR_KEY = 'vecdo.sidebar'

const SETTINGS_TITLES: Record<Exclude<SettingsPage, `project:${string}`>, string> = {
  general: 'General',
  notifications: 'Notifications',
  shortcuts: 'Keyboard shortcuts',
  agents: 'Agents',
  models: 'Default models',
  decider: 'Decider',
  skills: 'Skills and tools',
  when: 'When to ask',
}

/** The app after the first launch: the sidebar, and the title bar and the panel of what is open. */
export function Shell({ client }: { client: EngineClient }) {
  const state = useMemo(() => new EngineState(client), [client])
  const data = useEngineData(state)
  const [route, setRoute] = useState<Route>({ kind: 'new', projectId: null })
  /** Where "Back to tasks" of Settings goes. */
  const [beforeSettings, setBeforeSettings] = useState<Route>({ kind: 'new', projectId: null })
  const [tabs, setTabs] = useState<string[]>([])
  const [panel, setPanel] = useState<PanelState>(PANEL_START)
  const [searching, setSearching] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [sidebar, setSidebar] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'hidden')
  /** The branch of the title bar while its menu is open. */
  const branchAnchor = useRef<HTMLElement | null>(null)
  const [branchMenu, setBranchMenu] = useState<string | null>(null)
  const toggleSidebar = () =>
    setSidebar((open) => {
      localStorage.setItem(SIDEBAR_KEY, open ? 'hidden' : 'shown')
      return !open
    })

  useEffect(() => {
    state.start().catch((error: unknown) => setProblem(messageOf(error)))
    return () => state.stop()
  }, [state])

  const mac = (bridge?.platform ?? 'darwin') === 'darwin'
  const inTask = route.kind === 'task'
  // The shortcuts of the tools of the panel work in a task, also while the terminal has the keys.
  useEffect(() => {
    if (!inTask) return
    const keys = (event: KeyboardEvent) => {
      const tool = shortcutTool(event, mac)
      if (!tool) return
      event.preventDefault()
      event.stopPropagation()
      setPanel((now) => toggleTool(now, tool))
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [inTask, mac])

  const tasks = tasksOf(data.workspaces, data.chats)
  const task = route.kind === 'task' ? tasks.find(({ workspace }) => workspace.id === route.workspaceId) : undefined
  const project = task && data.projects.find(({ id }) => id === task.workspace.projectId)
  /** The tabs above the chat: the open tasks of the project of the one shown. Those of other projects are in the sidebar. */
  const shownTabs = task
    ? tabs.filter((id) => tasks.find(({ workspace }) => workspace.id === id)?.workspace.projectId === project?.id)
    : []
  const title: TitleBarProps =
    task && project
      ? {
          kind: 'task',
          projectIcon: project.git ? iconRepository : iconFolder,
          project: project.name,
          title: task.chat.title,
          branch: task.workspace.copy ? null : task.workspace.branch,
          onBranch: (anchor) => {
            branchAnchor.current = anchor
            setBranchMenu(task.workspace.id)
          },
          panel: { open: panel.open, onToggle: () => setPanel({ ...panel, open: !panel.open }) },
        }
      : route.kind === 'accounts'
        ? { kind: 'page', icon: iconUsers, title: 'Accounts' }
        : route.kind === 'decisions'
          ? { kind: 'page', icon: iconInbox, title: 'Decision Box' }
          : route.kind === 'settings'
            ? {
                kind: 'page',
                icon: iconSettings,
                parent: 'Settings',
                title: route.page.startsWith('project:')
                  ? (data.projects.find(({ id }) => route.page === `project:${id}`)?.name ?? 'Project')
                  : SETTINGS_TITLES[route.page as Exclude<SettingsPage, `project:${string}`>],
              }
            : { kind: 'page', icon: iconSquarePen, title: 'New conversation' }

  /** Goes to a place. A task that is opened becomes a tab above the chat. */
  const go = (next: Route) => {
    if (next.kind === 'settings' && route.kind !== 'settings') setBeforeSettings(route)
    setRoute(next)
    if (next.kind === 'task') setTabs((open) => withTab(open, next.workspaceId))
  }

  useNotifications(state, data, go)

  // The keys of the app, from anywhere. Writing a message and stopping belong to the task, which handles them.
  const latest = useRef({ go, route, tabs: shownTabs, project, toggleSidebar })
  latest.current = { go, route, tabs: shownTabs, project, toggleSidebar }
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, mac)
      if (!shortcut || shortcut === 'focus' || shortcut === 'stop') return
      event.preventDefault()
      event.stopPropagation()
      const { go: open, route: now, tabs: opened, project: current, toggleSidebar: toggle } = latest.current
      const at = now.kind === 'task' ? opened.indexOf(now.workspaceId) : -1
      const tab = (index: number) => {
        const workspaceId = opened[(index + opened.length) % opened.length]
        if (workspaceId) open({ kind: 'task', workspaceId })
      }
      if (shortcut === 'search') setSearching((open) => !open)
      else if (shortcut === 'new') open({ kind: 'new', projectId: current?.id ?? null })
      else if (shortcut === 'settings') open({ kind: 'settings', page: 'general' })
      else if (shortcut === 'decisions') open({ kind: 'decisions' })
      else if (shortcut === 'sidebar') toggle()
      else if (shortcut === 'previousTab') tab(at - 1)
      else if (shortcut === 'nextTab') tab(at + 1)
      else if (opened[shortcut.tab - 1]) tab(shortcut.tab - 1)
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [mac])

  const close = (workspaceId: string) => {
    const after = withoutTab(shownTabs, workspaceId)
    setTabs(tabs.filter((id) => id !== workspaceId))
    if (route.kind === 'task' && route.workspaceId === workspaceId) {
      setRoute(after.next ? { kind: 'task', workspaceId: after.next } : { kind: 'new', projectId: project?.id ?? null })
    }
  }

  const openFolder = async () => {
    const path = await bridge?.pickFolder()
    if (!path) return
    try {
      await client.request('project.add', { id: crypto.randomUUID(), path })
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  const addAnchor = useRef<HTMLElement | null>(null)
  const [adding, setAdding] = useState<'menu' | 'clone' | null>(null)
  const addProject = (anchor: HTMLElement) => {
    addAnchor.current = anchor
    setAdding('menu')
  }

  return (
    <div className={styles.shell}>
      {route.kind === 'settings' ? (
        <SettingsSidebar
          page={route.page}
          projects={data.projects}
          macOS={mac}
          onPage={(page) => go({ kind: 'settings', page })}
          onBack={() => go(beforeSettings)}
        />
      ) : (
        sidebar && (
          <Sidebar
            data={data}
            tasks={tasks}
            route={route}
            macOS={mac}
            onRoute={go}
            onAddProject={addProject}
            onSearch={() => setSearching(true)}
            onHide={toggleSidebar}
          />
        )
      )}
      <div className={styles.main}>
        <TitleBar
          {...title}
          sidebar={sidebar || route.kind === 'settings' ? undefined : { macOS: mac, onShow: toggleSidebar }}
        />
        <main className={styles.panel}>
          {problem && <p className={styles.problem}>{problem}</p>}
          {route.kind === 'new' && data.loaded && (
            <NewConversation
              state={state}
              data={data}
              projectId={route.projectId}
              onOpen={(workspaceId) => go({ kind: 'task', workspaceId })}
              onAddAccount={() => go({ kind: 'accounts', adding: true })}
            />
          )}
          {route.kind === 'accounts' && data.loaded && (
            <AccountsPage
              state={state}
              data={data}
              adding={route.adding}
              onAdding={(adding) => setRoute({ kind: 'accounts', adding })}
            />
          )}
          {route.kind === 'decisions' && data.loaded && (
            <DecisionsPage state={state} data={data} onOpen={(workspaceId) => go({ kind: 'task', workspaceId })} />
          )}
          {route.kind === 'settings' && data.settings && route.page === 'general' && (
            <GeneralPage state={state} settings={data.settings} accounts={data.accounts} />
          )}
          {route.kind === 'settings' && data.loaded && route.page === 'agents' && (
            <AgentsPage state={state} data={data} />
          )}
          {route.kind === 'settings' && data.loaded && data.settings && route.page === 'models' && (
            <DefaultModelsPage state={state} data={data} />
          )}
          {route.kind === 'settings' && data.loaded && route.page === 'skills' && (
            <SkillsPage state={state} data={data} />
          )}
          {route.kind === 'settings' && route.page === 'notifications' && <NotificationsPage />}
          {route.kind === 'settings' && route.page === 'shortcuts' && <ShortcutsPage />}
          {route.kind === 'settings' &&
            route.page.startsWith('project:') &&
            (() => {
              const shown = data.projects.find(({ id }) => route.page === `project:${id}`)
              return shown ? <ProjectPage state={state} project={shown} /> : null
            })()}
          {route.kind === 'settings' && data.settings && route.page === 'when' && (
            <WhenToAskPage state={state} settings={data.settings} />
          )}
          {route.kind === 'settings' && data.settings && route.page === 'decider' && (
            <DeciderPage state={state} settings={data.settings} runs={data.deciderRuns} />
          )}
          {route.kind === 'task' && task && (
            <TaskView
              state={state}
              data={data}
              task={task}
              tabs={shownTabs.flatMap((id) => tasks.find(({ workspace }) => workspace.id === id) ?? [])}
              onOpen={(workspaceId) => go({ kind: 'task', workspaceId })}
              onClose={close}
              onNew={() => go({ kind: 'new', projectId: project?.id ?? null })}
              onAddAccount={() => go({ kind: 'accounts', adding: true })}
              panel={panel}
              onPanel={setPanel}
              mac={mac}
            />
          )}
          {route.kind === 'task' && !task && data.loaded && <p className={styles.gone}>This task is gone.</p>}
          {adding === 'menu' && (
            <Menu
              anchor={addAnchor}
              search="Add a project"
              sections={[
                {
                  key: 'add',
                  searched: true,
                  rows: [
                    { key: 'open', icon: iconFolderOpen, name: 'Open a folder', onPick: () => void openFolder() },
                    {
                      key: 'clone',
                      icon: iconRepository,
                      name: 'Clone a repository',
                      onPick: () => setAdding('clone'),
                    },
                  ],
                },
              ]}
              onClose={() => setAdding((now) => (now === 'menu' ? null : now))}
            />
          )}
          {adding === 'clone' && (
            <CloneDialog
              client={client}
              projects={data.projects}
              onDone={(made) => {
                setAdding(null)
                go({ kind: 'new', projectId: made.id })
              }}
              onClose={() => setAdding(null)}
            />
          )}
          {branchMenu && task && branchMenu === task.workspace.id && (
            <BranchMenu
              client={client}
              projectId={task.workspace.projectId}
              target={{ workspaceId: task.workspace.id }}
              anchor={branchAnchor}
              onClose={() => setBranchMenu(null)}
            />
          )}
          {searching && (
            <SearchBox
              state={state}
              data={data}
              tasks={tasks}
              onOpenTask={(workspaceId) => go({ kind: 'task', workspaceId })}
              onNewTask={(projectId) => go({ kind: 'new', projectId })}
              onClose={() => setSearching(false)}
            />
          )}
        </main>
      </div>
    </div>
  )
}
