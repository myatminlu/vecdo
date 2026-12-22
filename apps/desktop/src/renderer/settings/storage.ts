import type { Chat, Storage, TaskStorage, Workspace } from '@vecdo/protocol'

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

/** The tasks that have folders and nobody has used for 30 days, which archiving frees. */
export function unusedTasks(
  storage: Storage,
  workspaces: Workspace[],
  chats: Chat[],
  now = Date.now(),
  after = 30 * 24 * 60 * 60_000,
): TaskStorage[] {
  return storage.projects
    .flatMap(({ tasks }) => tasks)
    .filter((task) => {
      if (task.busy) return false
      const workspace = workspaces.find(({ id }) => id === task.workspaceId)
      if (!workspace) return false
      const own = chats.filter(({ workspaceId }) => workspaceId === workspace.id)
      return now - Math.max(workspace.createdAt, ...own.map(({ updatedAt }) => updatedAt)) >= after
    })
}

/** All a project takes besides its own folder: its tasks, its backups and Vecdo's history of it. */
export const projectBytes = ({ tasks, backups, history }: Storage['projects'][number]) =>
  backups + history + tasks.reduce((sum, { bytes }) => sum + bytes, 0)
