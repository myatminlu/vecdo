import type { EngineClient } from '@vecdo/client'
import type { Chat, Project } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import iconArchive from '../assets/icon-archive.svg'
import iconCheck from '../assets/icon-check-16.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconHide from '../assets/icon-hide.svg'
import iconRestore from '../assets/icon-restore.svg'
import iconShow from '../assets/icon-show.svg'
import iconEdit from '../assets/icon-square-pen.svg'
import iconTrash from '../assets/icon-trash.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import type { MenuRow } from '../parts/Menu.tsx'
import { Dot } from '../parts/parts.tsx'
import { shortPath } from '../settings/plan.ts'
import { canToggleRead, isUnreadChat, keptNote, movedNote, type Task } from './plan.ts'
import { RenameProject } from './RenameProject.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What waits for the user: a yes to deleting a task or having Vecdo forget a project, or the new name of one. */
type Asking =
  | { kind: 'delete'; task: Task }
  | { kind: 'remove'; project: Project; tasks: number }
  | { kind: 'rename'; project: Project }
  | { kind: 'move'; task: Task; project: Project }

/**
 * What the user does to have a task or a project out of the way, from the sidebar, the ··· menu of a task and the page
 * of a project: mark a chat as read/unread or mark all read, archive a task and restore it, delete it, hide a project
 * from the sidebar or have Vecdo forget it. What cannot be undone is asked first, with what happens to the folder and
 * the branch.
 */
export function useManage({
  client,
  projects,
  tasks: listed,
  unreadTasks,
  seeingChatId,
  onMarkRead,
  onMarkUnread,
  onMarkAllRead,
  onProblem,
  onNote,
  onTaskGone,
  onProjectGone,
  onCleanUp,
}: {
  client: EngineClient
  /** The projects of the tasks, for what deleting one of them takes with it. */
  projects: readonly Project[]
  /** All tasks, for those of a chat that go to another project with it. */
  tasks: readonly Task[]
  /** Unread completed tasks across listed sidebar projects. */
  unreadTasks: readonly Task[]
  /** The chat currently visible in front (exempted from appearing unread). */
  seeingChatId: string | null
  onMarkRead: (chat: Chat) => void
  onMarkUnread: (chat: Chat) => void
  onMarkAllRead: (tasks: readonly Task[]) => void
  onProblem: (problem: string) => void
  /** Something to know that is no problem, like a branch that stays. */
  onNote: (note: string) => void
  /** A task left the sidebar: archived or deleted. Its tab closes. */
  onTaskGone: (workspaceId: string) => void
  onProjectGone: (projectId: string) => void
  /** Shows the finished tasks of a project to clean them up. */
  onCleanUp: (projectId: string) => void
}): {
  taskRows: (task: Task) => MenuRow[]
  projectRows: (project: Project, tasks: number) => MenuRow[]
  dialog: ReactNode
} {
  const [asking, setAsking] = useState<Asking | null>(null)
  const run = (request: Promise<unknown>) => void request.catch((error: unknown) => onProblem(messageOf(error)))
  const hiddenProjects = new Set(projects.filter(({ hiddenAt }) => hiddenAt !== null).map(({ id }) => id))
  const visibleUnread = unreadTasks.filter(({ workspace }) => !hiddenProjects.has(workspace.projectId))

  /** Moves a task to another project, with the tasks of its chat that are in the same one and have no work of their own. */
  const move = async ({ workspace, chat }: Task, project: Project) => {
    const along = listed.filter(
      (one) => one.workspace.leadChatId === chat.id && one.workspace.projectId === workspace.projectId,
    )
    const tasks = along.filter((one) => one.workspace.archivedAt === null).map((one) => one.workspace.id)
    const { stayed } = await client.request('workspace.move', { id: workspace.id, projectId: project.id, tasks })
    onNote(movedNote(chat.title, project.name, stayed))
  }
  /** The other projects that a task can go to, those used last first, in a menu beside this one. */
  const moveRow = (task: Task): MenuRow[] => {
    const { projectId, automationId } = task.workspace
    const now = projects.find(({ id }) => id === projectId)
    const others = projects.filter(({ id, computer, hiddenAt }) => id !== projectId && !computer && hiddenAt === null)
    if (automationId !== null || others.length === 0) return []
    const rows = others
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map((project) => ({
        key: project.id,
        icon: iconFolder,
        name: project.name,
        under: shortPath(project.path, bridge?.home ?? null),
        onPick: () =>
          project.access === 'full' && now?.access !== 'full'
            ? setAsking({ kind: 'move', task, project })
            : run(move(task, project)),
      }))
    const opens = {
      sections: [{ key: 'projects', heading: 'Move to', rows, searched: true }],
      ...(rows.length > 6 ? { search: 'Find a project' } : {}),
      width: 280,
    }
    return [{ key: 'move', icon: iconFolder, name: 'Move to project', opens }]
  }

  const taskRows = (task: Task): MenuRow[] => {
    const { id } = task.workspace
    const remove: MenuRow = {
      key: 'delete',
      icon: iconTrash,
      name: 'Delete…',
      danger: true,
      onPick: () => setAsking({ kind: 'delete', task }),
    }
    if (task.workspace.archivedAt !== null) {
      const restore = () => run(client.request('workspace.restore', { id }))
      return [{ key: 'restore', icon: iconRestore, name: 'Restore', onPick: restore }, remove]
    }
    const readRows: MenuRow[] = []
    if (canToggleRead(task.chat)) {
      if (isUnreadChat(task.chat, task.chat.id === seeingChatId)) {
        readRows.push({
          key: 'mark-read',
          icon: iconCheck,
          name: 'Mark as read',
          onPick: () => onMarkRead(task.chat),
        })
      } else {
        readRows.push({
          key: 'mark-unread',
          lead: (
            <span style={{ display: 'grid', placeItems: 'center', width: 16, height: 16 }}>
              <Dot colour="var(--status-running)" size={7} />
            </span>
          ),
          name: 'Mark as unread',
          onPick: () => onMarkUnread(task.chat),
        })
      }
    }
    const markAllTargets = hiddenProjects.has(task.workspace.projectId)
      ? unreadTasks.filter(({ workspace }) => workspace.projectId === task.workspace.projectId)
      : visibleUnread
    if (markAllTargets.length > 0) {
      readRows.push({
        key: 'mark-all-read',
        icon: iconCheck,
        name: 'Mark all read',
        detail: `${markAllTargets.length}`,
        onPick: () => onMarkAllRead(markAllTargets),
      })
    }
    const archive = () => run(client.request('workspace.archive', { id }).then(() => onTaskGone(id)))
    return [
      ...readRows,
      ...moveRow(task),
      { key: 'archive', icon: iconArchive, name: 'Archive', onPick: archive },
      remove,
    ]
  }

  const projectRows = (project: Project, tasks: number): MenuRow[] => {
    const hide = (hidden: boolean) => run(client.request('project.hide', { id: project.id, hidden }))
    const projectUnread = unreadTasks.filter(({ workspace }) => workspace.projectId === project.id)
    return [
      ...(project.computer
        ? []
        : [
            {
              key: 'rename',
              icon: iconEdit,
              name: 'Rename…',
              onPick: () => setAsking({ kind: 'rename', project }),
            },
          ]),
      ...(projectUnread.length > 0
        ? [
            {
              key: 'mark-project-read',
              icon: iconCheck,
              name: 'Mark all read',
              detail: `${projectUnread.length}`,
              onPick: () => onMarkAllRead(projectUnread),
            },
          ]
        : []),
      ...(tasks > 0 && !project.computer
        ? [
            {
              key: 'clean-up',
              icon: iconArchive,
              name: 'Clean up finished tasks…',
              onPick: () => onCleanUp(project.id),
            },
          ]
        : []),
      project.hiddenAt === null
        ? { key: 'hide', icon: iconHide, name: 'Hide from the sidebar', onPick: () => hide(true) }
        : { key: 'show', icon: iconShow, name: 'Show in the sidebar', onPick: () => hide(false) },
      {
        key: 'remove',
        icon: iconTrash,
        name: 'Remove from Vecdo…',
        danger: true,
        onPick: () => setAsking({ kind: 'remove', project, tasks }),
      },
    ]
  }

  const close = () => setAsking(null)
  let dialog: ReactNode = null
  if (asking?.kind === 'rename') {
    const { project } = asking
    dialog = (
      <RenameProject
        project={project}
        onRename={(name) => client.request('project.rename', { id: project.id, name })}
        onClose={close}
      />
    )
  }
  if (asking?.kind === 'move') {
    const { task, project } = asking
    dialog = (
      <Confirm
        title={`Move "${task.chat.title}" to ${project.name}?`}
        action="Move"
        look="primary"
        onConfirm={() => move(task, project)}
        onClose={close}
      >
        <p>
          Agents have Full access in {project.name}: this chat goes on there without the data guard, as in your own
          terminal. It has the guard where it is now.
        </p>
      </Confirm>
    )
  }
  if (asking?.kind === 'delete') {
    const { workspace, chat } = asking.task
    // A chat of This computer has no folder of the user, only its own.
    const computer = projects.find(({ id }) => id === workspace.projectId)?.computer ?? false
    const confirm = async () => {
      const { kept } = await client.request('workspace.delete', { id: workspace.id })
      onTaskGone(workspace.id)
      if (kept.length > 0) onNote(keptNote(kept))
    }
    dialog = (
      <Confirm title={`Delete "${chat.title}"?`} action="Delete" onConfirm={confirm} onClose={close}>
        <p>Its chat and its folder are deleted, with the changes that are not committed. This cannot be undone.</p>
        {!computer && (
          <p>
            {workspace.copy
              ? 'Changes that are not put into the folder yet are lost.'
              : `Its branch ${workspace.branch} goes too, unless it has commits that are not merged anywhere: then it stays in the repository.`}
          </p>
        )}
        <p>To keep it and free the disk anyway, archive it instead.</p>
      </Confirm>
    )
  } else if (asking?.kind === 'remove') {
    const { project, tasks } = asking
    const confirm = async () => {
      const { kept } = await client.request('project.remove', { id: project.id })
      onProjectGone(project.id)
      if (kept.length > 0) onNote(keptNote(kept))
    }
    const folder = shortPath(project.path, bridge?.home ?? null)
    dialog = (
      <Confirm title={`Remove ${project.name} from Vecdo?`} action="Remove" onConfirm={confirm} onClose={close}>
        <p>
          Vecdo forgets it
          {tasks > 0 ? ` and deletes its ${tasks === 1 ? 'task' : `${tasks} tasks`}, with their chats and folders` : ''}
          .
        </p>
        <p>
          {project.computer
            ? 'Your files, its rules and its memory stay as they are. A new chat about this computer brings it back without these chats, Full access and allowed commands.'
            : `Your folder ${folder} stays as it is, with its files${project.git ? ', its git history' : ''}, its rules and its memory. Adding it again brings the project back as a new one: without these tasks, Full access, allowed commands, checks and linked repositories.`}
        </p>
      </Confirm>
    )
  }
  return { taskRows, projectRows, dialog }
}
