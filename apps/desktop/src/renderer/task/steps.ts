import { isOfWindows, namesIn, wayFrom } from '../../shared/paths.ts'
import type { TaskFile } from '../panel/files.ts'
import type { ToolStep } from './transcript.ts'

// The files and folders that the steps of an agent are about, so that a click shows them, as the owner asked on
// 2026-12-09: which file it reads or edits now, and which folder a command works in.

/** A folder of a task on the disk: its own (`repository: null`) first, then its folders of other repositories. */
export interface TaskPlace {
  repository: string | null
  path: string
  /** What it is called, like its repository. The last part of its path when not given. */
  name?: string
}

/** A place in the folders of a task: its repository, and the path in it, empty for the folder itself. */
export interface PlaceInTask {
  repository: string | null
  path: string
}

/**
 * A path as the shell reads it from `from`, with `.` and `..` worked out. On Windows also as Git Bash writes it, in which
 * agents run commands there: `/c/Code` for `C:\Code`.
 */
export function resolvePath(from: string, path: string): string {
  const windows = isOfWindows(from)
  const written = windows ? path.replace(/^\/([a-z])(?=\/|$)/i, (_, drive: string) => `${drive.toUpperCase()}:`) : path
  const isWhole = windows ? isOfWindows(written) : written.startsWith('/')
  // `\temp` is a folder of the same drive.
  const start = isWhole ? [] : windows && /^[\\/]/.test(written) ? namesIn(from).slice(0, 1) : namesIn(from)
  const parts = [...start]
  for (const part of written.split(windows ? /[\\/]/ : '/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  if (!windows) return `/${parts.join('/')}`
  return `${(isWhole ? written : from).startsWith('\\\\') ? '\\\\' : ''}${parts.join('\\')}`
}

/** Where a path of a step is among the folders of the task, read from the task's own folder. `null` outside of them. */
export function placeOf(path: string, places: TaskPlace[]): PlaceInTask | null {
  const [own] = places
  if (!own || !path || path.startsWith('~')) return null
  const whole = resolvePath(own.path, path)
  // The deepest first, in case one folder is inside another.
  for (const place of places.toSorted((a, b) => b.path.length - a.path.length)) {
    const way = wayFrom(place.path, whole)
    if (way !== null) return { repository: place.repository, path: way }
  }
  return null
}

/** The file that a step of reading or editing is about, to open it beside the chat. `null` for one outside the task. */
export function fileOfStep(step: ToolStep, places: TaskPlace[]): TaskFile | null {
  if (step.kind !== 'read' && step.kind !== 'edit') return null
  const at = placeOf(step.title.split('\n')[0]?.trim() ?? '', places)
  return at?.path ? { repository: at.repository, path: at.path } : null
}

/**
 * The folder a command works in, when it goes there first with `cd`, like "cd water_bottle/ui && python3 …". `null`
 * for one that stays in the task's own folder, or goes outside the task.
 */
export function folderOfStep(step: ToolStep, places: TaskPlace[]): PlaceInTask | null {
  if (step.kind !== 'command') return null
  const cd = /^cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s*(?:&&|;|\n|$)/.exec(step.title.trim())
  const folder = cd?.[1] ?? cd?.[2] ?? cd?.[3]
  const at = folder ? placeOf(folder, places) : null
  return at?.path ? at : null
}
