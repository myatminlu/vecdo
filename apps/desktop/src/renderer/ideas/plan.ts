import type { EngineClient } from '@vecdo/client'
import { type Idea, type Params, RequestError } from '@vecdo/protocol'
import { type Added, partsOfAdded, partsOfCopied, type Reads } from '../composer/adding.ts'
import { uploadsOf } from '../composer/attachments.ts'
import {
  CLIP_TYPE,
  fileOfEngine,
  forChat,
  keepFile,
  keepFolder,
  keptWords,
  nameOf,
  type Part,
  partsOf,
  partsOfClip,
  placeChip,
  textOf,
} from '../composer/chips.ts'

// Ideas between the engine, which keeps them, and composers, whose text they are while they are written or used. No React
// here, so that tests can check it.

/** Where the words of an idea that is not kept yet stay, like those of a composer. */
export const NEW_IDEA = 'idea:new'

/** What an idea needs of the engine: the box over the other apps connects only once it asks for something. */
export type IdeaClient = Pick<EngineClient, 'request'>

/**
 * A client that connects with its first request, and again after the connection was lost or could not be made: for the
 * box over the other apps, which is there before the engine is.
 */
export function lazyClient(connect: () => Promise<EngineClient>): IdeaClient {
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

/** What an idea has of the text of a composer, `null` when there is nothing in it. */
export function wordsOfIdea(text: string): Omit<Params<'idea.append'>, 'id' | 'ideaId'> | null {
  // A secret is of one task alone, and an idea of none: it keeps its name.
  const { words, chips, files, folders } = keptWords(textOf(forChat(partsOf(text), null)))
  return words ? { text: words, chips, attachments: uploadsOf(files), folders } : null
}

/** What keeps the text of a composer as an idea, `null` when there is nothing in it. */
export function savedIdea(id: string, text: string, projectId: string | null): Params<'idea.save'> | null {
  const words = wordsOfIdea(text)
  return words && { id, ...words, projectId }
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
    else if (folder) parts.push(placeChip(folder))
    at = chip.at + chip.length
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

/**
 * The text of an idea for a composer, with its files read from the engine. To use it, its files are copies with ids of
 * their own (`copies`), so that the message keeps them when the idea is deleted; to change it, they stay the same. A file
 * that is gone is only its name. One that could not be read now, like without a connection, is no such file: the idea
 * would lose it with the next change, so then this fails.
 */
export async function composerOf(idea: Idea, reads: Pick<Reads, 'readSent'>, copies: boolean): Promise<string> {
  for (const folder of idea.folders) keepFolder(folder)
  let problem: unknown = null
  const read = async (id: string) => {
    try {
      return await reads.readSent(id)
    } catch (error) {
      if (!(error instanceof RequestError) || error.code !== 'not_found') problem = error
      throw error
    }
  }
  const ids = new Map<string, string>()
  for (const { id } of idea.attachments) {
    const as = copies ? crypto.randomUUID() : id
    const file = await fileOfEngine(read, id, as)
    if (problem) throw problem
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

/** So many letters of a long line say which idea it is. */
const NAME_LETTERS = 90
/** A letter of Burmese has more than one sign, and is never cut in the middle. */
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** What an idea is called where it is chosen: the first line of its words, a chip by its name. */
export function ideaName(idea: Idea): string {
  const words = partsOfIdea(idea).map((part) => (typeof part === 'string' ? part : nameOf(part)))
  const line = words.join('').trim().split('\n', 1)[0]?.trimEnd() ?? ''
  if (line.length <= NAME_LETTERS) return line
  let end = 0
  for (const { index, segment } of letters.segment(line)) {
    if (index + segment.length > NAME_LETTERS) break
    end = index + segment.length
  }
  return `${line.slice(0, end).trimEnd()}…`
}

/** Words after those that a composer has already. */
export const after = (text: string, more: string) => (text.trim() ? `${text.trimEnd()}\n\n${more}` : more)

/** What was dragged from elsewhere, read at once, because the browser forgets it after the drop. */
export interface Dropped extends Added {
  parts: Part[] | null
  words: string
}

/** Whether something dragged can become an idea: words, files, or a piece of a message. */
export const canDrop = (types: readonly string[]) =>
  types.includes('Files') || types.includes('text/plain') || types.includes(CLIP_TYPE)

export function droppedOf(transfer: DataTransfer, pathOf: (file: File) => string): Dropped {
  const files: File[] = []
  const folders: string[] = []
  for (const item of transfer.items) {
    const file = item.kind === 'file' ? item.getAsFile() : null
    if (!file) continue
    const path = item.webkitGetAsEntry?.()?.isDirectory ? pathOf(file) : ''
    if (path) folders.push(path)
    else files.push(file)
  }
  const clip = transfer.getData(CLIP_TYPE)
  return { parts: clip ? partsOfClip(clip) : null, files, folders, words: transfer.getData('text/plain') }
}

/**
 * The text of a composer for what was dropped, and what could not be added. `has`: the text that it comes to, whose
 * files and folders count too.
 */
export async function textOfDropped(
  { parts, files, folders, words }: Dropped,
  reads: Reads,
  has = '',
): Promise<{ text: string; problem: string | null }> {
  if (files.length > 0 || folders.length > 0) {
    const added = await partsOfAdded({ files, folders }, has, reads)
    return { text: textOf(added.parts), problem: added.problem }
  }
  if (!parts) return { text: textOf([words]), problem: null }
  const copied = await partsOfCopied(forChat(parts, null), has, reads)
  return { text: textOf(copied.parts), problem: copied.problem }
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
