import type { EngineClient } from '@vecdo/client'
import { taskName } from '@vecdo/protocol'
import { useEffect, useMemo, useState } from 'react'
import iconFolder from '../assets/icon-folder.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSquarePen from '../assets/icon-square-pen.svg'
import { bridge } from '../engine.ts'
import { NewConversation } from '../new-conversation/NewConversation.tsx'
import { EngineState, useEngineData } from '../state/engine-state.ts'
import { type Route, type Task, tasksOf } from './plan.ts'
import styles from './Shell.module.css'
import { Sidebar } from './Sidebar.tsx'
import { TitleBar, type TitleBarProps } from './TitleBar.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The app after the first launch: the sidebar, and the title bar and the panel of what is open. */
export function Shell({ client }: { client: EngineClient }) {
  const state = useMemo(() => new EngineState(client), [client])
  const data = useEngineData(state)
  const [route, setRoute] = useState<Route>({ kind: 'new', projectId: null })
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
        }
      : { kind: 'page', icon: iconSquarePen, title: 'New conversation' }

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
        onRoute={setRoute}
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
              onOpen={(workspaceId) => setRoute({ kind: 'task', workspaceId })}
            />
          )}
          {route.kind === 'task' && <TaskSoon task={task} />}
        </main>
      </div>
    </div>
  )
}

/** Stands in for the chat of a task, which comes with the next screen. */
function TaskSoon({ task }: { task: Task | undefined }) {
  return (
    <div className={styles.soon}>
      <p className={styles.soonTitle}>{task ? task.chat.title : 'This task is gone'}</p>
      {task && (
        <p className={styles.soonText}>
          The chat of a task comes with the next screen of the app. Until then, follow it in the terminal: vecdo watch{' '}
          {taskName(task.workspace)}
        </p>
      )}
    </div>
  )
}
