import type { EngineClient } from '@vecdo/client'
import { useEffect, useMemo, useState } from 'react'
import { AccountsPage } from '../accounts/AccountsPage.tsx'
import iconFolder from '../assets/icon-folder.svg'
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
import { SearchBox } from '../search/SearchBox.tsx'
import { AgentsPage } from '../settings/AgentsPage.tsx'
import { GeneralPage, WhenToAskPage } from '../settings/GeneralPages.tsx'
import { NotificationsPage } from '../settings/NotificationsPage.tsx'
import type { SettingsPage } from '../settings/plan.ts'
import { SettingsSidebar } from '../settings/SettingsSidebar.tsx'
import { SkillsPage } from '../settings/SkillsPage.tsx'
import { EngineState, useEngineData } from '../state/engine-state.ts'
import { TaskView } from '../task/TaskView.tsx'
import { type Route, tasksOf, withoutTab, withTab } from './plan.ts'
import styles from './Shell.module.css'
import { Sidebar } from './Sidebar.tsx'
import { TitleBar, type TitleBarProps } from './TitleBar.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const SETTINGS_TITLES: Record<SettingsPage, string> = {
  general: 'General',
  notifications: 'Notifications',
  agents: 'Agents',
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

  // ⌘K opens Search from anywhere, and closes it again.
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (!command || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'k' && event.code !== 'KeyK') return
      event.preventDefault()
      event.stopPropagation()
      setSearching((open) => !open)
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [mac])

  const tasks = tasksOf(data.workspaces, data.chats)
  const task = route.kind === 'task' ? tasks.find(({ workspace }) => workspace.id === route.workspaceId) : undefined
  const project = task && data.projects.find(({ id }) => id === task.workspace.projectId)
  const title: TitleBarProps =
    task && project
      ? {
          kind: 'task',
          projectIcon: project.git ? iconRepository : iconFolder,
          project: project.name,
          title: task.chat.title,
          branch: task.workspace.copy ? null : task.workspace.branch,
          panel: { open: panel.open, onToggle: () => setPanel({ ...panel, open: !panel.open }) },
        }
      : route.kind === 'accounts'
        ? { kind: 'page', icon: iconUsers, title: 'Accounts' }
        : route.kind === 'decisions'
          ? { kind: 'page', icon: iconInbox, title: 'Decision Box' }
          : route.kind === 'settings'
            ? { kind: 'page', icon: iconSettings, parent: 'Settings', title: SETTINGS_TITLES[route.page] }
            : { kind: 'page', icon: iconSquarePen, title: 'New conversation' }

  /** Goes to a place. A task that is opened becomes a tab above the chat. */
  const go = (next: Route) => {
    if (next.kind === 'settings' && route.kind !== 'settings') setBeforeSettings(route)
    setRoute(next)
    if (next.kind === 'task') setTabs((open) => withTab(open, next.workspaceId))
  }

  useNotifications(state, data, go)

  const close = (workspaceId: string) => {
    const after = withoutTab(tabs, workspaceId)
    setTabs(after.tabs)
    if (route.kind === 'task' && route.workspaceId === workspaceId) {
      setRoute(after.next ? { kind: 'task', workspaceId: after.next } : { kind: 'new', projectId: project?.id ?? null })
    }
  }

  const addProject = async () => {
    const path = await bridge?.pickFolder()
    if (!path) return
    try {
      await client.request('project.add', { id: crypto.randomUUID(), path })
    } catch (error) {
      setProblem(messageOf(error))
    }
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
        <Sidebar
          data={data}
          tasks={tasks}
          route={route}
          macOS={mac}
          onRoute={go}
          onAddProject={addProject}
          onSearch={() => setSearching(true)}
        />
      )}
      <div className={styles.main}>
        <TitleBar {...title} />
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
          {route.kind === 'settings' && data.loaded && route.page === 'skills' && (
            <SkillsPage state={state} data={data} />
          )}
          {route.kind === 'settings' && route.page === 'notifications' && <NotificationsPage />}
          {route.kind === 'settings' && data.settings && route.page === 'when' && (
            <WhenToAskPage state={state} settings={data.settings} />
          )}
          {route.kind === 'task' && task && (
            <TaskView
              state={state}
              data={data}
              task={task}
              tabs={tabs.flatMap((id) => tasks.find(({ workspace }) => workspace.id === id) ?? [])}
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
