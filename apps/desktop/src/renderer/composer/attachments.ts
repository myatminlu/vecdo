import { ATTACHMENT_BYTES, type AttachmentUpload, MESSAGE_ATTACHMENT_BYTES, type SharedFolder } from '@vecdo/protocol'

// The files of a message before it is sent, with web APIs only, so that it works the same on a phone.

/** A file in the composer: what is sent, and a picture of it when it is one. */
export interface Draft extends AttachmentUpload {
  size: number
  /** A data URL for the composer, for pictures. */
  preview: string | null
}

const PICTURE = /^image\/(png|jpeg|gif|webp)$/

/** The files that can be added, as drafts, and what is wrong with the others. */
export async function draftsOf(files: File[], already: Draft[]): Promise<{ drafts: Draft[]; problem: string | null }> {
  const drafts: Draft[] = []
  let total = already.reduce((sum, { size }) => sum + size, 0)
  for (const file of files) {
    if (file.size > ATTACHMENT_BYTES) return { drafts, problem: `${file.name} is larger than 10 MB` }
    if (total + file.size > MESSAGE_ATTACHMENT_BYTES)
      return { drafts, problem: 'The files are larger than 25 MB together' }
    total += file.size
    const data = base64Of(new Uint8Array(await file.arrayBuffer()))
    const mediaType = file.type || 'application/octet-stream'
    drafts.push({
      ...{ id: crypto.randomUUID(), name: file.name || 'pasted', mediaType, data, size: file.size },
      preview: PICTURE.test(mediaType) ? `data:${mediaType};base64,${data}` : null,
    })
  }
  return { drafts, problem: null }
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
export const sizeOf = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** The words of a message that only has folders, because a message has to have words. */
export const FOLDERS_ONLY = 'Read the added folders.'

/** How a folder says what is in it, like "14 files · 3.2 MB". */
export function folderSummary({ files, bytes, more }: Pick<SharedFolder, 'files' | 'bytes' | 'more'>): string {
  const count = `${files}${more ? '+' : ''} ${files === 1 && !more ? 'file' : 'files'}`
  const size =
    bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${count} · ${size}`
}
