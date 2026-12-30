import type { AttachmentUpload, SharedFolder } from '@vecdo/protocol'

// The files of a message before it is sent, with web APIs only, so that it works the same on a phone.

/** A file in the composer: what is sent, and a picture of it when it is one. */
export interface Draft extends AttachmentUpload {
  size: number
  /** A data URL for the composer, for pictures. */
  preview: string | null
}

const PICTURE = /^image\/(png|jpeg|gif|webp)$/

/** A file as a draft, with all of its bytes, so only one that fits into a message (`adding.ts`). */
export async function draftOf(file: File): Promise<Draft> {
  const data = base64Of(new Uint8Array(await file.arrayBuffer()))
  const mediaType = file.type || 'application/octet-stream'
  return {
    ...{ id: crypto.randomUUID(), name: file.name || 'pasted', mediaType, data, size: file.size },
    preview: PICTURE.test(mediaType) ? `data:${mediaType};base64,${data}` : null,
  }
}

/** The words of a message that only has files, because a message has to have words. */
export const FILES_ONLY = 'Look at the attached files.'

/** What `turn.start` sends of the drafts. */
export const uploadsOf = (drafts: Draft[]): AttachmentUpload[] =>
  drafts.map(({ id, name, mediaType, data }) => ({ id, name, mediaType, data }))

/** Base64 in pieces, because a whole file at once is too much for the arguments of a call. */
export function base64Of(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  }
  return btoa(binary)
}

/** The size of a file for people. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

/** The words of a message that only has folders, because a message has to have words. */
export const FOLDERS_ONLY = 'Read the added folders.'

/** How a folder says what is in it, like "14 files · 3.2 MB". Of a file that stays where it is, only its size. */
export function folderSummary({
  file,
  files,
  bytes,
  more,
}: Pick<SharedFolder, 'file' | 'files' | 'bytes' | 'more'>): string {
  if (file) return sizeOf(bytes)
  const count = `${files}${more ? '+' : ''} ${files === 1 && !more ? 'file' : 'files'}`
  return `${count} · ${sizeOf(Math.max(1024, bytes))}`
}

/**
 * The line under the name on the card of a folder, or of a file that stayed where it is, from its `path` as the user
 * reads it. A file says its size first and then the folder that it is in: its own name stands above already, and a long
 * one would push the size out of sight.
 */
export function placeFacts(shared: SharedFolder, path: string): string {
  if (!shared.file) return `${path} · ${folderSummary(shared)}`
  return `${folderSummary(shared)} · ${path.slice(0, -shared.name.length - 1) || '/'}`
}
