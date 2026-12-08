import { createContext, useContext } from 'react'
import { bridge } from '../engine.ts'
import type { TaskPlace } from './steps.ts'

// Files and folders of a task in Finder, or in the file manager of Windows and Linux, as the owner asked on 2026-12-09:
// from the steps of the chat, from Changes and Files, and from the tab of a file.

/** The folders of the task on the disk, its own first, for the parts of a task deep below it. */
export const TaskPlaces = createContext<TaskPlace[]>([])

/** What the menus call it on this computer. */
export const REVEAL_LABEL = (bridge?.platform ?? 'darwin') === 'darwin' ? 'Show in Finder' : 'Show in folder'

/** Where a file or folder of the task is on the disk, `null` when the task has no folder of that repository. */
export function diskPathOf(places: TaskPlace[], repository: string | null, path: string): string | null {
  const place = places.find((known) => known.repository === repository)
  if (!place) return null
  return path ? `${place.path}/${path}` : place.path
}

/** What can be done with a file or folder of the task from outside the app: show it, and copy where it is. */
export interface OnDisk {
  reveal: (repository: string | null, path: string) => void
  copyPath: (repository: string | null, path: string) => void
}

/** Shows a file or folder of the task in Finder and copies its path. `null` without the app around the window. */
export function useOnDisk(): OnDisk | null {
  const places = useContext(TaskPlaces)
  if (!bridge?.reveal || places.length === 0) return null
  const where = (repository: string | null, path: string) => diskPathOf(places, repository, path)
  return {
    reveal: (repository, path) => {
      const disk = where(repository, path)
      if (disk) void bridge?.reveal(disk)
    },
    copyPath: (repository, path) => {
      const disk = where(repository, path)
      if (disk) void navigator.clipboard.writeText(disk)
    },
  }
}
