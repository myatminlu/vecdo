import type { ArtifactKind, Located, Project, Workspace } from '@vecdo/protocol'
import { createContext, useContext, useEffect, useReducer } from 'react'
import { bridge } from '../engine.ts'
import type { TaskFile } from '../panel/files.ts'
import { lastName } from '../panel/files.ts'
import type { Locator } from './paths.ts'
import { whereOf } from './paths.ts'
import type { PlaceInTask, TaskPlace } from './steps.ts'

// Files and folders of a task in Finder, or in the file manager of Windows and Linux, as the owner asked on 2026-12-09:
// from the steps of the chat, from Changes and Files, from the tab of a file, and from the links of the chat.

/** The folders of the task on the disk, its own first, for the parts of a task deep below it. */
export const TaskPlaces = createContext<TaskPlace[]>([])

/**
 * The folders of a task on the disk, its own first, each named after its repository, for the files and folders of the
 * steps of agents and the links of the chat. `project`: the one of the task, whose name its own folder has.
 */
export function placesOfTask(
  workspace: Pick<Workspace, 'path' | 'repositories'>,
  project: Pick<Project, 'path'> | null | undefined,
): TaskPlace[] {
  return [
    { repository: null, path: workspace.path, ...(project ? { name: lastName(project.path) } : {}) },
    ...workspace.repositories.map(({ repository, path }) => ({ repository, path, name: lastName(repository) })),
  ]
}

/** What the menus call it on this computer. */
export const REVEAL_LABEL =
  { darwin: 'Show in Finder', win32: 'Show in Explorer' }[bridge?.platform ?? 'darwin'] ?? 'Show in folder'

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

/**
 * Where a file of the task is, for the card of a file that Vecdo cannot show, like "vecdo › docs › brand": its folders
 * named like their repositories, and the home folder as ~.
 */
export function useWhereOf(): (disk: string) => string {
  const places = useContext(TaskPlaces)
  const named = places.map(({ path, name }) => ({ path, name: name ?? lastName(path) }))
  return (disk) => whereOf(disk, named, bridge?.home ?? null)
}

/** What the links of a chat need: where their paths are, and what shows a file beside the chat or a folder in Files. */
export interface ChatLinks {
  locator: Locator
  /** Opens a file of the task beside the chat. */
  onOpenFile?: ((file: TaskFile) => void) | undefined
  /** Shows a folder of the task among its files. */
  onShowFolder?: ((place: PlaceInTask) => void) | undefined
  /** Reads a file that the chat keeps, like one that an agent handed over, for the viewer. */
  read?: ((id: string) => Promise<{ mediaType: string; data: string }>) | undefined
  /** Opens a page that an agent showed beside the chat. */
  onArtifact?: ((artifact: { name: string; title: string; kind: ArtifactKind }) => void) | undefined
}

/** Where a path of the chat is, as the engine said: `null` when it is not there, `undefined` while it looks. */
export function useLocated(locator: Locator | null | undefined, path: string | null): Located | null | undefined {
  const [, heard] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    if (!locator || !path || locator.known(path) !== undefined) return
    return locator.want(path, heard)
  }, [locator, path])
  return locator && path ? locator.known(path) : null
}
