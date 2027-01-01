import {
  type Chat,
  type Storage,
  type StorageLeft,
  stayedText,
  type TaskStorage,
  type Workspace,
} from '@vecdo/protocol'
import { hasNothingOpen } from '../parts/task-marks.ts'

/** Like the Finder: 1.2 GB, 640 MB, 12 KB, in powers of 1000. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

/** One line of what takes the space, with its share of the largest one for its bar. */
export interface StorageLine {
  key: string
  name: string
  detail: string
  bytes: number
}

/** What takes the space in Vecdo's folder, the largest first, without what takes none. */
export function storageLines(storage: Storage): StorageLine[] {
  const tasks = storage.projects.flatMap((project) => project.tasks)
  const sum = (values: number[]) => values.reduce((all, value) => all + value, 0)
  const lines: StorageLine[] = [
    {
      key: 'tasks',
      name: 'Folders of tasks',
      detail: `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}, with what was installed and built in them`,
      bytes: sum(tasks.map(({ bytes }) => bytes)),
    },
    {
      key: 'backups',
      name: 'Backups',
      detail: 'The files before every turn, for Undo',
      bytes: sum(storage.projects.map(({ backups }) => backups)),
    },
    {
      key: 'history',
      name: 'Histories of folders',
      detail: 'What Vecdo keeps of folders without git',
      bytes: sum(storage.projects.map(({ history }) => history)),
    },
    {
      key: 'attachments',
      name: 'Files of chats',
      detail: 'Pictures and files of messages and agents',
      bytes: storage.attachments,
    },
    {
      key: 'database',
      name: 'Database',
      detail: `Chats, decisions and settings${storage.copies > 0 ? `, with ${formatBytes(storage.copies)} of copies` : ''}`,
      bytes: storage.database + storage.copies,
    },
    {
      key: 'kept',
      name: 'Kept for Undo',
      detail: 'What commands deleted or changed, for 7 days',
      bytes: storage.kept ?? 0,
    },
    { key: 'logs', name: 'Logs', detail: 'What agents said in each turn', bytes: storage.logs },
    {
      key: 'other',
      name: 'Other',
      detail: 'Accounts, conversations of the CLIs, skills and MCP servers',
      bytes: storage.other,
    },
  ]
  return lines.filter(({ bytes }) => bytes > 0).toSorted((a, b) => b.bytes - a.bytes)
}

/**
 * The tasks that have folders and nobody has used for 30 days, which archiving frees. `open`: how many of them stay,
 * because they are not done: one that still asks something would go out of sight with the others. `hidden`: how many stay
 * because the user hid them, which they did to have them again.
 */
export function unusedTasks(
  storage: Storage,
  workspaces: Workspace[],
  chats: Chat[],
  now = Date.now(),
  after = 30 * 24 * 60 * 60_000,
): { tasks: TaskStorage[]; open: number; hidden: number } {
  const chatsOf = (id: string) => chats.filter(({ workspaceId }) => workspaceId === id)
  const taskOf = (task: TaskStorage) => workspaces.find(({ id }) => id === task.workspaceId)
  const unused = storage.projects
    .flatMap(({ tasks }) => tasks)
    .filter((task) => {
      const workspace = taskOf(task)
      if (task.busy || !workspace) return false
      return now - Math.max(workspace.createdAt, ...chatsOf(workspace.id).map(({ updatedAt }) => updatedAt)) >= after
    })
  const shown = unused.filter((task) => !taskOf(task)?.hiddenAt)
  const tasks = shown.filter(({ workspaceId }) => chatsOf(workspaceId).every(hasNothingOpen))
  return { tasks, open: shown.length - tasks.length, hidden: unused.length - shown.length }
}

/** What archiving these does, and how many stay, with why. */
export function unusedDetail({
  tasks,
  open,
  hidden,
}: {
  tasks: readonly TaskStorage[]
  open: number
  hidden: number
}): string {
  const one = tasks.length === 1
  const go =
    tasks.length > 0
      ? `Archives ${tasks.length} ${one ? 'task' : 'tasks'}: ${one ? 'its folders go, its' : 'their folders go, their'} chats, branches and changes stay, and Restore brings ${one ? 'it' : 'them'} back.`
      : 'None. Archived tasks have no folders.'
  const stay = (count: number, why: string) =>
    count === 0 ? [] : [`${count} more ${count === 1 ? 'is' : 'are'} ${why}`]
  const stays = [...stay(open, 'not done'), ...stay(hidden, 'hidden')]
  return stays.length === 0 ? go : `${go} ${stays.join(' and ')}, so ${open + hidden === 1 ? 'it stays' : 'they stay'}.`
}

/** Names of projects or tasks in a sentence: "A", "A and B", or "A, B and 3 more". */
const inWords = (names: string[]) => {
  const said = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names
  return said.length < 2 ? (said[0] ?? '') : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`
}

/**
 * What Compact would free and what not now, by what was measured: only what the backups and histories of folders have
 * twice. `working`: the projects of these in which a task works or waits.
 */
export function compactDetail(doubled: number | undefined, working: string[]): string {
  // An engine from before does not say it, and its Compact also takes what deleted tasks left.
  if (doubled === undefined) return 'What deleted tasks left in them goes. Undo stays for the others.'
  if (doubled === 0) return 'Nothing in them is kept twice.'
  const waits = working.length > 0 ? ` Not now in ${inWords(working)}, where a task is in the middle of its work.` : ''
  return `${formatBytes(doubled)} of them are second copies. Only these go, so Undo and Restore stay.${waits}`
}

/**
 * What was done: how much it cleaned up, and what it left as it was, with why and what helps. Never how much got free: tasks
 * share their packages on the disk, so that is often far less, like 29 of 415 MB.
 */
export function cleanedNote(
  {
    freed,
    left = [],
    stayed = [],
  }: {
    freed: number
    /** What Compact left. */
    left?: StorageLeft[] | undefined
    /** The tasks that were not archived. */
    stayed?: readonly { workspaceId: string; why: string }[] | undefined
  },
  projectName: (id: string) => string,
  taskName: (id: string) => string,
): string {
  const kept = stayedText(stayed.map(({ workspaceId, why }) => ({ name: taskName(workspaceId), why })))
  const asBefore = left.map(({ projectId, why, workspaceIds }) => {
    const stays = `${projectId ? projectName(projectId) : 'Another repository of your tasks'} stays as it is`
    const one = workspaceIds.length === 1
    const tasks = inWords(workspaceIds.map((id) => `“${taskName(id)}”`))
    if (why === 'works') {
      return `${stays}: ${tasks} ${one ? 'is in the middle of its work' : 'are in the middle of their work'}. Press Compact again when ${one ? 'it has' : 'they have'} ended.`
    }
    if (why === 'held') return `${stays}: another program has a file of its history open. Try again in a moment.`
    if (why === 'damaged') return `${stays}: git found a damaged file in its history, so Vecdo removed nothing there.`
    return `${stays}: Vecdo could not prove that nothing is lost, so it removed nothing there. Try again.`
  })
  if (freed === 0 && asBefore.length === 0 && !kept) return 'Nothing was left to free.'
  return [...(freed > 0 ? [`${formatBytes(freed)} cleaned up.`] : []), ...asBefore, ...(kept ? [kept] : [])].join(' ')
}

/** All a project takes besides its own folder: its tasks, its backups and Vecdo's history of it. */
export const projectBytes = ({ tasks, backups, history }: Storage['projects'][number]) =>
  backups + history + tasks.reduce((sum, { bytes }) => sum + bytes, 0)
