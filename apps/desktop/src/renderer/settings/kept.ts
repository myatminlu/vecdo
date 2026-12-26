import type { Backup } from '@vecdo/protocol'
import { createContext } from 'react'
import { isOfWindows } from '../../shared/paths.ts'
import { formatBytes } from './storage.ts'

// What Vecdo kept before a command took it away, for the line in the chat where it happened and for the list in Storage.

/** What is kept now, and how the user puts it back or removes it. `null` where nobody can, like in a preview. */
export const KeptBackups = createContext<{
  /** `null` until the engine said what it keeps. */
  list: Backup[] | null
  /** What is in the way of an Undo now, each in words. */
  inTheWay: (id: string) => Promise<string[]>
  undo: (id: string) => Promise<unknown>
  /** Opens the page where all of them are. */
  open: () => void
} | null>(null)

/** A command with the folder of the user as ~ in its paths, so that it is short enough to read. */
export function shortCommand(command: string, home: string | null): string {
  const end = home?.replace(/[\\/]+$/, '')
  if (!end) return command
  const short = command.replaceAll(`${end}/`, '~/')
  return isOfWindows(end) ? short.replaceAll(`${end}\\`, '~\\') : short
}

/** A day like "Dec 26". */
export const dayOf = (at: number): string =>
  new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** Whether a backup can still be put back: kept, and not older than it is kept. */
export const canUndo = (backup: Backup, now: number): boolean => backup.status === 'kept' && backup.expiresAt > now

/** What follows the name of a backup in its line: more about it, its size and until when, without what is empty. */
export function restOf({ detail, bytes, expiresAt }: Pick<Backup, 'detail' | 'bytes' | 'expiresAt'>): string {
  return [detail, bytes > 0 ? formatBytes(bytes) : '', `until ${dayOf(expiresAt)}`]
    .filter(Boolean)
    .map((part) => ` · ${part}`)
    .join('')
}

/** What all backups take, which is nothing for those that were put back. */
export const keptBytes = (list: Backup[]): number => list.reduce((sum, { bytes }) => sum + bytes, 0)

/** When one was put back, like "today" or "Dec 20". */
export function putBackOn(at: number, now: number): string {
  const day = (time: number) => new Date(time).toDateString()
  return day(at) === day(now) ? 'today' : dayOf(at)
}
