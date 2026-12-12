import { createHash } from 'node:crypto'

// No Electron here, so that tests can check it.

/** The most that Windows takes for the id and the group of a notification, in UTF-16 characters. */
export const WINDOWS_ID_LENGTH = 64

/**
 * The id or group of a notification as the system gets it. Windows takes at most 64 characters, and Electron throws for
 * more, which ended the app with a dialog: a question of a task has two UUIDs in its id. There a hash of a longer one
 * then, the same for the same id, so that a newer one still replaces it. The app keeps the whole id for the answer.
 * Elsewhere as it is.
 */
export function systemNoteId(id: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32' || id.length <= WINDOWS_ID_LENGTH) return id
  return `vecdo-${createHash('sha256').update(id).digest('hex').slice(0, 40)}`
}
