import type { EngineClient } from '@vecdo/client'
import { type Idea, MESSAGE_FILES, MESSAGE_FOLDERS, type Params, type SharedFolder } from '@vecdo/protocol'
import { draftsOf, uploadsOf } from '../composer/attachments.ts'
import {
  CLIP_TYPE,
  chipOf,
  fileOfEngine,
  forChat,
  keepFile,
  keepFolder,
  keptFile,
  keptFolder,
  keptWords,
  type Part,
  partsOf,
  partsOfClip,
  textOf,
  thumbOf,
} from '../composer/chips.ts'

// Ideas between the engine, which keeps them, and composers, whose text they are while they are written or used. No React
// here, so that tests can check it.

/** Where the words of an idea that is not kept yet stay, like those of a composer. */
export const NEW_IDEA = 'idea:new'

/** What the engine needs for files and folders. */
export interface Reads {
  describe: (path: string) => Promise<SharedFolder>
  readSent: (id: string) => Promise<{ name: string; mediaType: string; data: string }>
}

/**
 * A client that connects with its first request, and again after the connection was lost or could not be made: for the
 * box over the other apps, which is there before the engine is.
 */
export function lazyClient(connect: () => Promise<EngineClient>): Pick<EngineClient, 'request'> {
  let connected: Promise<EngineClient> | null = null
  const client = () => {
    connected ??= connect().then(
      (made) => {
        void made.closed.then(() => {
          connected = null
        })
        return made
      },
      (error: unknown) => {
        connected = null
        throw error
      },
    )
    return connected
  }
  return { request: async (method, params) => (await client()).request(method, params) }
}

/** What keeps the text of a composer as an idea, `null` when there is nothing in it. */
export function savedIdea(id: string, text: string, projectId: string | null): Params<'idea.save'> | null {
  // A secret is of one task alone, and an idea of none: it keeps its name.
  const { words, chips, files, folders } = keptWords(textOf(forChat(partsOf(text), null)))
  return words ? { id, text: words, chips, attachments: uploadsOf(files), folders, projectId } : null
}

/** The parts of an idea as a composer has them: its words, with its files and folders in their places. */
export function partsOfIdea({ text, chips, attachments, folders }: Idea): Part[] {
  const parts: Part[] = []
  let at = 0
  for (const chip of chips) {
    const file = attachments.find(({ id }) => id === chip.attachment)
    const folder = folders.find(({ path }) => path === chip.folder)
    if ((!file && !folder) || chip.at < at) continue
    if (chip.at > at) parts.push(text.slice(at, chip.at))
    if (file) parts.push({ k: 'file', id: file.id, name: file.name })
    else if (folder) parts.push({ k: 'folder', path: folder.path })
    at = chip.at + chip.length
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

/**
 * The text of an idea for a composer, with its files read from the engine. To use it, its files are copies with ids of
 * their own (`copies`), so that the message keeps them when the idea is deleted; to change it, they stay the same.
 */
export async function composerOf(idea: Idea, reads: Reads, copies: boolean): Promise<string> {
  for (const folder of idea.folders) keepFolder(folder)
  const ids = new Map<string, string>()
  for (const { id } of idea.attachments) {
    const as = copies ? crypto.randomUUID() : id
    const file = await fileOfEngine(reads.readSent, id, as)
    if (!file) continue
    keepFile(file)
    ids.set(id, as)
  }
  return textOf(
    partsOfIdea(idea).map((part) => {
      if (typeof part === 'string' || part.k !== 'file') return part
      const id = ids.get(part.id)
      return id ? { ...part, id } : part.name
    }),
  )
}

/** Words after those that a composer has already. */
export const after = (text: string, more: string) => (text.trim() ? `${text.trimEnd()}\n\n${more}` : more)

/** What was dragged from elsewhere, read at once, because the browser forgets it after the drop. */
export interface Dropped {
  parts: Part[] | null
  files: File[]
  folders: string[]
  words: string
}

/** Whether something dragged can become an idea: words, files, or a piece of a message. */
export const canDrop = (types: readonly string[]) =>
  types.includes('Files') || types.includes('text/plain') || types.includes(CLIP_TYPE)

export function droppedOf(transfer: DataTransfer, pathOf: ((file: File) => string) | null): Dropped {
  const files: File[] = []
  const folders: string[] = []
  for (const item of transfer.items) {
    const file = item.kind === 'file' ? item.getAsFile() : null
    if (!file) continue
    const path = pathOf && item.webkitGetAsEntry?.()?.isDirectory ? pathOf(file) : ''
    if (path) folders.push(path)
    else files.push(file)
  }
  const clip = transfer.getData(CLIP_TYPE)
  return { parts: clip ? partsOfClip(clip) : null, files, folders, words: transfer.getData('text/plain') }
}

/**
 * The text of a composer for what was dropped, and what went wrong, like with a file larger than 10 MB. `has`: the text
 * that it comes to, whose files and folders count too. What has no room is said, never left out without a word.
 */
export async function textOfDropped(
  { parts, files, folders, words }: Dropped,
  reads: Reads,
  has = '',
): Promise<{ text: string; problem: string | null }> {
  const there = keptWords(has)
  const room = { files: MESSAGE_FILES - there.files.length, folders: MESSAGE_FOLDERS - there.folders.length }
  const full = (kind: 'files' | 'folders') =>
    `At most ${kind === 'files' ? MESSAGE_FILES : MESSAGE_FOLDERS} ${kind} go with an idea`
  if (files.length === 0 && folders.length === 0) {
    if (!parts) return { text: textOf([words]), problem: null }
    const out: Part[] = []
    let problem: string | null = null
    for (const part of forChat(parts, null)) {
      const chip = typeof part === 'string' ? null : chipOf(part)
      if (!chip || chip.k === 'secret' || chip.k === 'ref') out.push(part)
      else if (room[chip.k === 'folder' ? 'folders' : 'files'] <= 0) {
        problem ??= full(chip.k === 'folder' ? 'folders' : 'files')
        out.push(chip.k === 'folder' ? chip.path : chip.name)
      } else if (chip.k === 'folder') {
        const folder = keptFolder(chip.path) ?? (await reads.describe(chip.path).catch(() => null))
        if (folder) keepFolder(folder)
        if (folder) room.folders--
        out.push(folder ? chip : chip.path)
      } else {
        // A copy of its own, so that deleting the idea never takes the file of a message.
        const id = crypto.randomUUID()
        const kept = keptFile(chip.id)
        const file = kept ? { ...kept, id } : await fileOfEngine(reads.readSent, chip.id, id)
        if (file) keepFile(file)
        if (file) room.files--
        out.push(file ? { ...chip, id } : chip.name)
      }
    }
    return { text: textOf(out), problem }
  }
  const { drafts, problem: wrong } = await draftsOf(files.slice(0, Math.max(0, room.files)), there.files)
  const problem =
    wrong ??
    (files.length > room.files ? full('files') : null) ??
    (folders.length > room.folders ? full('folders') : null)
  const chips: Part[] = drafts.map((draft) => {
    keepFile({ ...draft, from: null, thumb: thumbOf(draft) })
    return { k: 'file' as const, id: draft.id, name: draft.name }
  })
  for (const path of folders.slice(0, Math.max(0, room.folders))) {
    const folder = await reads.describe(path).catch(() => null)
    if (!folder) continue
    keepFolder(folder)
    chips.push({ k: 'folder', path: folder.path })
  }
  return { text: textOf(chips.flatMap((chip, index) => (index > 0 ? [' ', chip] : [chip]))), problem }
}

/** Those that wait, and those that went into a message, the last used first. */
export function ideasOf(ideas: Idea[]): { open: Idea[]; used: Idea[] } {
  return {
    open: ideas.filter(({ usedAt }) => usedAt === null),
    used: ideas.filter(({ usedAt }) => usedAt !== null).toSorted((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0)),
  }
}

/** Whether a text of a composer has anything to keep. */
export const hasIdea = (text: string) => partsOf(text).some((part) => typeof part !== 'string' || part.trim() !== '')

/**
 * Whether a click on the card of an idea opens it, large, as the owner asked on 2026-12-23: not one on a button or a
 * picture of it, which does its own, and not the end of a drag that selected some of its words.
 */
export const opensCard = (
  target: Pick<Element, 'closest'>,
  selection: Pick<Selection, 'isCollapsed'> | null,
): boolean => !target.closest('button, a, [role="menu"]') && (selection?.isCollapsed ?? true)
