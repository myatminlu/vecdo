import type { EngineClient } from '@vecdo/client'
import { useEffect, useMemo, useState } from 'react'
import { AccountsPage } from '../accounts/AccountsPage.tsx'
import iconFolder from '../assets/icon-folder.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSquarePen from '../assets/icon-square-pen.svg'
import iconUsers from '../assets/icon-users.svg'
import { bridge } from '../engine.ts'
import { NewConversation } from '../new-conversation/NewConversation.tsx'
import { EngineState, useEngineData } from '../state/engine-state.ts'
import { TaskView } from '../task/TaskView.tsx'
import { type Route, tasksOf, withoutTab, withTab } from './plan.ts'
import styles from './Shell.module.css'
import { Sidebar } from './Sidebar.tsx'
import { TitleBar, type TitleBarProps } from './TitleBar.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The app after the first launch: the sidebar, and the title bar and the panel of what is open. */
export function Shell({ client }: { client: EngineClient }) {
  const state = useMemo(() => new EngineState(client), [client])
  const data = useEngineData(state)
  const [route, setRoute] = useState<Route>({ kind: 'new', projectId: null })
  const [tabs, setTabs] = useState<string[]>([])
  const [panelOpen, setPanelOpen] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    state.start().catch((error: unknown) => setProblem(messageOf(error)))
    return () => state.stop()
  }, [state])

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
          panel: { open: panelOpen, onToggle: () => setPanelOpen(!panelOpen) },
        }
      : route.kind === 'accounts'
        ? { kind: 'page', icon: iconUsers, title: 'Accounts' }
        : { kind: 'page', icon: iconSquarePen, title: 'New conversation' }

  /** Goes to a place. A task that is opened becomes a tab above the chat. */
  const go = (next: Route) => {
    setRoute(next)
    if (next.kind === 'task') setTabs((open) => withTab(open, next.workspaceId))
  }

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
      <Sidebar
        data={data}
        tasks={tasks}
        route={route}
        macOS={(bridge?.platform ?? 'darwin') === 'darwin'}
        onRoute={go}
        onAddProject={addProject}
      />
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
              panelOpen={panelOpen}
            />
          )}
          {route.kind === 'task' && !task && data.loaded && <p className={styles.gone}>This task is gone.</p>}
        </main>
      </div>
    </div>
  )
}
