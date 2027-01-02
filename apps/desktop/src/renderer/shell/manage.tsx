import type { EngineClient } from '@vecdo/client'
import { type Chat, namesText, type Project } from '@vecdo/protocol'
import { type ReactNode, useRef, useState } from 'react'
import { putAwayOf, putAwayWords } from '../archive/plan.ts'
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
import { useLasting } from '../state/lasting.ts'
import { type Archivable, useArchive } from './archiving.tsx'
import { hidNote, howHidden, isAway, isHidden } from './hiding.ts'
import { canToggleRead, isUnreadChat, keptNote, movedNote, type Task } from './plan.ts'
import { RenameProject } from './RenameProject.tsx'
import type { WindowNote } from './WindowNote.tsx'

/** So many tasks are hidden or shown with one request, as the engine takes them. */
const MOST = 1_000

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What became of tasks that were hidden or shown again. `undo` rejects with why it could not be taken back. */
export interface PutAway {
  /** All to which it was done, also what main chats split off. */
  ids: string[]
  words: string
  undo: () => Promise<void>
}

/** What waits for the user: a yes to having Vecdo forget a project or to moving a task, or the new name of a project. */
type Asking =
  | { kind: 'remove'; project: Project }
  | { kind: 'rename'; project: Project }
  | { kind: 'move'; task: Task; project: Project }

/**
 * What the user does to have a task or a project out of the way, from the sidebar, the ··· menu of a task, the page of a
 * project and the one of what is hidden and archived: mark a chat as read/unread or mark all read, hide a task and show
 * it again, archive it and restore it, delete it, hide a project from the sidebar or have Vecdo forget it. What cannot be
 * undone is asked first, with what happens to the folder and the branch, and what can be says so with Undo.
 */
export function useManage({
  client,
  projects,
  tasks: listed,
  unreadTasks,
  seeing,
  onMarkRead,
  onMarkUnread,
  onMarkAllRead,
  onProblem,
  onNote,
  onTaskGone,
  onDelete,
  onProjectGone,
  onCleanUp,
  openIds = [],
  onOpen,
}: {
  client: EngineClient
  /** The projects of the tasks, for what deleting one of them takes with it. */
  projects: readonly Project[]
  /** All tasks, for those of a chat that go to another project with it. */
  tasks: readonly Task[]
  /** Unread completed tasks across listed sidebar projects. */
  unreadTasks: readonly Task[]
  /** The chats of which the user sees the newest now, which are not unread. */
  seeing: readonly string[]
  onMarkRead: (chat: Chat) => void
  onMarkUnread: (chat: Chat) => void
  onMarkAllRead: (tasks: readonly Task[]) => void
  onProblem: (problem: string) => void
  /** Something to know that is no problem, like a branch that stays, or how what was done is taken back. */
  onNote: (note: WindowNote) => void
  /** Tasks left the lists: hidden, archived or deleted. Their tabs close. */
  onTaskGone: (...workspaceIds: string[]) => void
  /** Asks before a task is deleted, as before many are (selection/). */
  onDelete: (task: Task) => void
  onProjectGone: (projectId: string) => void
  /** Shows the finished tasks of a project to clean them up. */
  onCleanUp: (projectId: string) => void
  /** The tasks on the screen, which Undo shows again, with `again`, where they were. */
  openIds?: readonly string[]
  onOpen?: (workspaceId: string, again?: boolean) => void
}): {
  taskRows: (task: Task) => MenuRow[]
  projectRows: (project: Project, tasks: number) => MenuRow[]
  dialog: ReactNode
  /** Takes tasks out of the lists, or shows them there again, and says so with Undo. */
  hide: (tasks: readonly Task[], hidden: boolean) => void
  /** The same for who says it themselves, with what else was done. `null`: they were archived or deleted meanwhile. */
  setAway: (tasks: readonly Task[], hidden: boolean) => Promise<PutAway | null>
  /** Hides tasks again that were shown since, each exactly as it was hidden before. `were`: as they were then. */
  hideAgain: (were: readonly Task[]) => Promise<void>
  /** Archives a task, and asks first where files would go for good. Done once it is archived, refused or asked about. */
  archive: (task: Task) => Promise<void>
  /** Brings an archived task back. Rejects with why it could not. */
  restore: (task: Task) => Promise<void>
  /** Why the sidebar does not show these although they are there again: their projects are hidden. Else no words. */
  unseen: (tasks: readonly Task[]) => string
} {
  const [asking, setAsking] = useState<Asking | null>(null)
  /** For what does nothing twice, and for each Undo. */
  const lasting = useLasting(client)
  const run = (request: Promise<unknown>) => void request.catch((error: unknown) => onProblem(messageOf(error)))
  /** What is on the screen when the engine has answered, which may be a while after the menu was used. */
  const shown = useRef(openIds)
  shown.current = openIds
  const hiddenProjects = new Set(projects.filter(({ hiddenAt }) => hiddenAt !== null).map(({ id }) => id))
  const visibleUnread = unreadTasks.filter(({ workspace }) => !hiddenProjects.has(workspace.projectId))

  /** Says that a task is there again, or why the sidebar still does not show it, when its whole project is hidden. */
  const noteBack = (words: string, projectId: string, action?: WindowNote['action']) => {
    const project = hiddenProjects.has(projectId) && projects.find(({ id }) => id === projectId)
    onNote(
      project
        ? {
            words: `${words} The sidebar does not show it, because its project ${project.name} is hidden.`,
            action: {
              name: 'Show the project',
              onPick: () => run(client.request('project.hide', { id: projectId, hidden: false })),
            },
          }
        : { words, ...(action ? { action } : {}) },
    )
  }

  const setHidden = async (ids: string[], hidden: boolean): Promise<string[]> => {
    const changed: string[] = []
    for (let at = 0; at < ids.length; at += MOST) {
      const part = await lasting.request('workspace.hide', { workspaceIds: ids.slice(at, at + MOST), hidden })
      changed.push(...part.map(({ id }) => id))
    }
    return changed
  }
  /** Gives each of these back how it was hidden, with none that went along with it otherwise. `were`: as they were then. */
  const giveBack = async (ids: readonly string[], were: readonly Task[], hidden: boolean) => {
    for (let at = 0; at < ids.length; at += MOST) {
      const workspaceIds = ids.slice(at, at + MOST)
      await lasting.request('workspace.hide', { workspaceIds, hidden, was: howHidden(workspaceIds, were) })
    }
  }
  const setAway = async (picked: readonly Task[], hidden: boolean): Promise<PutAway | null> => {
    const were = listed
    const ids = await setHidden(
      picked.map(({ workspace }) => workspace.id),
      hidden,
    )
    if (ids.length === 0) return null
    const open = shown.current.filter((id) => ids.includes(id))
    if (hidden) onTaskGone(...ids)
    const undo = async () => {
      await giveBack(ids, were, !hidden)
      if (hidden) for (const id of open) onOpen?.(id, true)
    }
    return { ids, words: hidNote(picked, ids.length, hidden), undo }
  }
  const hide = (picked: readonly Task[], hidden: boolean) => {
    const done = async () => {
      const did = await setAway(picked, hidden)
      if (!did) return
      const action = { name: 'Undo', onPick: () => run(did.undo()) }
      const [one] = picked
      if (!hidden && picked.length === 1 && one) noteBack(did.words, one.workspace.projectId, action)
      else onNote({ words: did.words, action })
    }
    run(done())
  }
  const unseen = (back: readonly Task[]): string => {
    const { length: count } = back.filter(({ workspace }) => hiddenProjects.has(workspace.projectId))
    if (count === 0) return ''
    const who = count === back.length ? (count === 1 ? 'it' : 'them') : count === 1 ? 'one of them' : `${count} of them`
    return `The sidebar does not show ${who}, because ${count === 1 ? 'its project is' : 'their projects are'} hidden.`
  }
  const archiving = useArchive({
    client,
    onArchived: ({ id, title, hidden }, without) => {
      const open = shown.current.includes(id)
      const were = byId([id])
      onTaskGone(id)
      const undo = async () => {
        await lasting.request('workspace.restore', { id })
        // Restoring shows it, and before it was hidden.
        if (hidden) await giveBack([id], were, true)
        if (open) onOpen?.(id, true)
      }
      const lost = without === null || without.length > 0
      onNote({
        words: `“${title}” is archived${without && lost ? `, without ${namesText(without)}` : ''}.`,
        // Not all of it comes back, so it is not called Undo.
        action: { name: lost ? 'Restore' : 'Undo', onPick: () => run(undo()) },
      })
    },
    onHide: ({ id }) => hide(byId([id]), true),
    onProblem: (error) => onProblem(messageOf(error)),
  })
  const byId = (ids: string[]) => listed.filter(({ workspace }) => ids.includes(workspace.id))
  const archivable = (task: Task): Archivable => {
    return { id: task.workspace.id, title: task.chat.title, hidden: isHidden(task) }
  }
  const archiveTask = (task: Task) => archiving.archive(archivable(task))
  const restore = async ({ workspace: { id, projectId }, chat }: Task) => {
    await lasting.request('workspace.restore', { id })
    const open = onOpen && { name: 'Open', onPick: () => onOpen(id) }
    noteBack(`“${chat.title}” is restored.`, projectId, open)
  }

  /** Moves a task to another project, with the tasks of its chat that are in the same one and have no work of their own. */
  const move = async ({ workspace, chat }: Task, project: Project) => {
    const along = listed.filter(
      (one) => one.workspace.leadChatId === chat.id && one.workspace.projectId === workspace.projectId,
    )
    const tasks = along.filter((one) => one.workspace.archivedAt === null).map((one) => one.workspace.id)
    const { stayed } = await client.request('workspace.move', { id: workspace.id, projectId: project.id, tasks })
    onNote({ words: movedNote(chat.title, project.name, stayed) })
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

  /** Hide, or for one that is hidden the way back. One that needs the user now is in the lists meanwhile. */
  const hideRows = (task: Task): MenuRow[] => {
    const hidden = isHidden(task)
    const here = hidden && !isAway(task)
    const row = (name: string, on: boolean, title: string): MenuRow => ({
      ...{ key: on ? 'hide' : 'show', icon: on ? iconHide : iconShow, name, title, onPick: () => hide([task], on) },
    })
    return [
      ...(hidden
        ? [
            here
              ? row('Keep in the lists', false, 'Also when it does not need you any more.')
              : row('Show again', false, 'The sidebar and the Board have it again.'),
          ]
        : []),
      ...(!hidden || here
        ? [
            row(
              here ? 'Hide again' : 'Hide',
              true,
              'Out of the lists, until you show it again or it needs you. Nothing of it stops or goes.',
            ),
          ]
        : []),
    ]
  }

  const taskRows = (task: Task): MenuRow[] => {
    const remove: MenuRow = {
      key: 'delete',
      icon: iconTrash,
      name: 'Delete…',
      danger: true,
      onPick: () => onDelete(task),
    }
    if (task.workspace.archivedAt !== null)
      return [{ key: 'restore', icon: iconRestore, name: 'Restore', onPick: () => run(restore(task)) }, remove]
    const readRows: MenuRow[] = []
    if (canToggleRead(task.chat)) {
      if (isUnreadChat(task.chat, seeing.includes(task.chat.id))) {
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
    const archive: MenuRow = {
      ...{ key: 'archive', icon: iconArchive, name: 'Archive' },
      title:
        'Its folder goes, to free the disk. Its chat, its branch and its changes stay, and Restore brings it back.',
      onPick: () => void archiveTask(task),
    }
    return [...readRows, ...moveRow(task), ...hideRows(task), archive, remove]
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
        onPick: () => setAsking({ kind: 'remove', project }),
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
  if (asking?.kind === 'remove') {
    const { project } = asking
    const own = listed.filter(({ workspace }) => workspace.projectId === project.id)
    const confirm = async () => {
      const { kept } = await client.request('project.remove', { id: project.id })
      onProjectGone(project.id)
      if (kept.length > 0) onNote({ words: keptNote(kept) })
    }
    const folder = shortPath(project.path, bridge?.home ?? null)
    dialog = (
      <Confirm title={`Remove ${project.name} from Vecdo?`} action="Remove" onConfirm={confirm} onClose={close}>
        <p>
          Vecdo forgets it
          {own.length > 0
            ? ` and deletes its ${own.length === 1 ? 'task, with its chat and folder' : `${own.length} tasks, with their chats and folders`}`
            : ''}
          {/* Those that no list shows, so that nobody finds out afterwards that they went too. */}
          {putAwayWords(putAwayOf(own)) ? ` (${putAwayWords(putAwayOf(own))})` : ''}.
        </p>
        <p>
          {project.computer
            ? 'Your files, its rules and its memory stay as they are. A new chat about this computer brings it back without these chats, Full access and allowed commands.'
            : `Your folder ${folder} stays as it is, with its files${project.git ? ', its git history' : ''}, its rules and its memory. Adding it again brings the project back as a new one: without these tasks, Full access, allowed commands, checks and linked repositories.`}
        </p>
      </Confirm>
    )
  }
  return {
    ...{ taskRows, projectRows, hide, setAway, archive: archiveTask, restore, unseen },
    hideAgain: (were) =>
      giveBack(
        were.map(({ workspace }) => workspace.id),
        were,
        true,
      ),
    dialog: (
      <>
        {dialog}
        {archiving.dialog}
      </>
    ),
  }
}
