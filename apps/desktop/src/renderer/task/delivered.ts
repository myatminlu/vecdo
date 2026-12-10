import { type Attachment, type ChatEvent, DELIVER_TITLE, type Delivered } from '@vecdo/protocol'
import { sizeOf } from '../composer/attachments.ts'
import { lastName } from '../panel/files.ts'

// What an agent handed over at the end of an answer, as the owner asked on 2026-12-10: its files, the addresses to open
// and its pages in one place of the last message, each with what opens it. No React here, so that tests can check it.

/** What the agent handed over with one answer, as the engine found it. */
export interface HandedOver {
  /** Of the agent, in the user's language. `null` when Vecdo listed it itself. */
  title: string | null
  items: readonly Delivered[]
}

/** What the group is called: as the agent called it, else as Vecdo does. */
export const titleOf = ({ title }: Pick<HandedOver, 'title'>) => title ?? DELIVER_TITLE

/** An address as a person reads it: without https:// and the slash at its end. */
export const shortAddress = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '')

/** The name of a thing, in the strong words of its row. */
export function nameOf(item: Delivered): string {
  switch (item.kind) {
    case 'file':
      return item.file.name
    case 'large':
      return item.name
    case 'folder':
      return lastName(item.from)
    case 'link':
      return item.title ?? shortAddress(item.url)
    case 'page':
      return item.title
    case 'missing':
      return item.named
  }
}

/**
 * What a row says under the name: what the thing is, in the words of the agent, how big it is and where, like
 * "The guide, 18 pages · 2.4 MB · shop-app › docs". `whereOf` names the folder of a file as the task shows it.
 */
export function factsOf(item: Delivered, whereOf: (disk: string) => string): string {
  const facts: (string | null)[] = (() => {
    switch (item.kind) {
      case 'file':
        return [item.title, sizeOf(item.file.size), item.from && whereOf(item.from)]
      case 'large':
        return [item.title, sizeOf(item.size), whereOf(item.from), 'too large to open here']
      case 'folder':
        return [item.title, 'Folder', whereOf(item.from)]
      case 'link':
        // The address is the name when the agent gave no other.
        return [item.title === null ? null : shortAddress(item.url)]
      case 'page':
        return [item.artifactKind === 'html' ? 'Page' : 'Document']
      case 'missing':
        return [item.title, 'Not found']
    }
  })()
  return facts.filter(Boolean).join(' · ')
}

/** What stays the same for a thing while the list is drawn again. */
export const keyOf = (item: Delivered): string =>
  item.kind === 'file'
    ? `file:${item.file.id}`
    : item.kind === 'large' || item.kind === 'folder'
      ? `${item.kind}:${item.from}`
      : item.kind === 'link'
        ? `link:${item.url}`
        : item.kind === 'page'
          ? `page:${item.name}`
          : `missing:${item.named}`

/** The files of a list that the chat keeps, which open in the viewer, one after the other. */
export const keptFiles = (items: readonly Delivered[]): Attachment[] =>
  items.flatMap((item) => (item.kind === 'file' ? [item.file] : []))

/** The whole paths of the files and folders of a list, which the engine is asked about for Show in Finder. */
export const pathsOf = (items: readonly Delivered[]): string[] =>
  items.flatMap((item) =>
    (item.kind === 'file' || item.kind === 'large' || item.kind === 'folder') && item.from ? [item.from] : [],
  )

/**
 * What the last answer of a chat handed over, for where only the newest counts, like the line of a task in its main
 * chat. `null` when its last turn handed nothing over.
 */
export function lastHandedOver(events: readonly ChatEvent[]): HandedOver | null {
  let last: HandedOver | null = null
  for (const { event } of events) {
    if (event.type === 'turn.started') last = null
    else if (event.type === 'delivered') last = { title: event.title, items: event.items }
  }
  return last
}
