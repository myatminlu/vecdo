import { type Attachment, DELIVER_TITLE, type Delivered, deliveredLine } from '@vecdo/protocol'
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

/**
 * What was handed over with an answer, the same one each time the chat is read again from its events, so that its list
 * is not drawn again for every word that comes into the chat.
 */
export function handedOverOf(title: string | null, items: readonly Delivered[]): HandedOver {
  const known = handedOvers.get(items)
  if (known) return known
  const made = { title, items }
  handedOvers.set(items, made)
  return made
}
const handedOvers = new WeakMap<object, HandedOver>()

/** What the group is called: as the agent called it, else as Vecdo does. */
export const titleOf = ({ title }: Pick<HandedOver, 'title'>) => title ?? DELIVER_TITLE

/**
 * What was handed over as Markdown, for Copy with ⌥: its title, and each thing as a point with its whole path or its
 * address, like a copy of its rows gives them.
 */
export const markdownOfHandedOver = (handedOver: HandedOver): string =>
  [`**${asWords(titleOf(handedOver))}**`, ...handedOver.items.map((item) => `- ${markdownOf(item)}`)].join('\n')

/**
 * Words of an agent as Markdown shows them as they are, like a title with a star or a bracket in it, or one that
 * begins like a heading or a point of its own.
 */
const asWords = (text: string) =>
  text
    .replace(/[\\`*_[\]<>~&]/g, '\\$&')
    .replace(/^(\s*)(#+|[-+](?=\s)|\d+(?=[.)]\s))/, (_all, space: string, mark: string) =>
      /\d/.test(mark) ? `${space}${mark}\\` : `${space}\\${mark}`,
    )

/** A path as Markdown shows it as it is, whatever is in its name. */
const asCode = (text: string) => (text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``)

/** One thing as a point of Markdown: what it is in words, its path as code, its address as a link. */
function markdownOf(item: Delivered): string {
  const named = (where: string) => (item.title ? `${asWords(item.title)}: ${where}` : where)
  switch (item.kind) {
    case 'file':
      return named(asCode(item.from ?? item.file.name))
    case 'large':
    case 'folder':
      return named(asCode(item.from))
    case 'link':
      return named(`<${item.url}>`)
    case 'page':
    case 'missing':
      return asWords(deliveredLine(item))
  }
}

/**
 * An address as a person reads it: where it goes, without https:// and the slash at its end, and without a name before
 * an "@", which reads like the site, as in https://github.com@evil.example/.
 */
export function shortAddress(url: string): string {
  try {
    const { host, pathname, search, hash } = new URL(url)
    return `${host}${pathname}${search}${hash}`.replace(/\/$/, '')
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/$/, '')
  }
}

/** The name of a thing, in the strong words of its row. */
export function nameOf(item: Delivered): string {
  switch (item.kind) {
    case 'file':
      return item.file.name
    case 'large':
      return item.name
    case 'folder':
      // Also of a path of Windows.
      return lastName(item.from.replaceAll('\\', '/'))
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
        return [item.title, item.closed ? 'Closed to agents' : 'Not found']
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
