import type { Delivered } from './index.ts'
import { DELIVER, findStatus } from './status.ts'

// What an agent hands over at the end of an answer, as the owner asked on 2026-12-10: the files it made for the user,
// the addresses they will open, like a pull request, and the pages it showed, in one place of the last message instead
// of somewhere above in the chat. The agent names them itself in its status, under `deliver`, so nothing reads its
// words to guess what is meant for the user. The engine looks at each and stores what it found as the event
// `delivered`, which clients draw.

/** What the group is called when the agent gave it no title, or when Vecdo listed it itself. */
export const DELIVER_TITLE = 'Files and links'

/** At most this many things are handed over at the end of one answer. */
export const MOST_DELIVERED = 20

/** One thing that an agent names as handed over, as it wrote it. */
export type Named =
  /** A file or a folder, by its path as the agent wrote it. */
  | { kind: 'path'; path: string; title: string | null }
  /** An address of the web, like a pull request. */
  | { kind: 'link'; url: string; title: string | null }
  /** A page that the agent showed, by the name of its artifact. */
  | { kind: 'page'; name: string; title: string | null }

/** What a status names as handed over. */
export interface NamedGroup {
  /** In the user's language, as the agent wrote it. */
  title: string | null
  items: Named[]
}

const words = (value: unknown, most = 2000): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, most) : null

/** Whether words are an address of the web. */
const isAddress = (text: string) => /^https?:\/\//i.test(text)

/**
 * One thing as the agent wrote it: an object with `file`, `link` or `page`, or words alone, an address or a path. What
 * it calls a link is one, also without https:// in front: the engine says whether it is an address.
 */
function namedOf(item: unknown): Named | null {
  if (typeof item === 'string') {
    const text = words(item)
    if (!text) return null
    return isAddress(text) ? { kind: 'link', url: text, title: null } : { kind: 'path', path: text, title: null }
  }
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
  const { file, folder, path, link, url, page, artifact, title } = item as Record<string, unknown>
  const what = words(title, 200)
  const address = words(link) ?? words(url)
  if (address) return { kind: 'link', url: address, title: what }
  const where = words(file) ?? words(folder) ?? words(path)
  if (where) return { kind: 'path', path: where, title: what }
  const name = words(page, 80) ?? words(artifact, 80)
  return name ? { kind: 'page', name, title: what } : null
}

/**
 * What the JSON of a status block names as handed over, `null` when it has no such part or the block cannot be read. A
 * list alone is fine too, without a title.
 */
export function readNamed(json: string): NamedGroup | null {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const part = (data as Record<string, unknown>)[DELIVER]
  const given = Array.isArray(part) ? { items: part } : part
  if (typeof given !== 'object' || given === null) return null
  const { title, items } = given as { title?: unknown; items?: unknown }
  const named = (Array.isArray(items) ? items : []).map(namedOf).filter((item) => item !== null)
  return { title: words(title, 80), items: named.slice(0, MOST_DELIVERED) }
}

/**
 * The JSON of the last status block of an answer that is whole, `null` when the answer has none. An answer has one
 * status, at its end; when an agent wrote more, the last one counts.
 */
export function lastStatusJson(text: string): string | null {
  let rest = text
  let last: string | null = null
  for (;;) {
    const found = findStatus(rest)
    if (!found || found.end === null) return last
    const block = rest.slice(found.start, found.end)
    last = block.slice(block.indexOf('\n') + 1, block.lastIndexOf('```'))
    rest = rest.slice(found.end)
  }
}

/**
 * One thing that was handed over, in a line of plain words: what it is, and its whole path or its address, as the
 * terminal prints it and as a copy from the chat gives it, ready for any app. `quiet` paints what is no path and no
 * address.
 */
export function deliveredLine(item: Delivered, quiet: (text: string) => string = (text) => text): string {
  const named = (what: string | null, where: string) => (what ? `${what}: ${where}` : where)
  switch (item.kind) {
    case 'file':
      return named(item.title, item.from ?? item.file.name)
    case 'large':
    case 'folder':
      return named(item.title, item.from)
    case 'link':
      return named(item.title, item.url)
    case 'page':
      return `${item.title} ${quiet('(a page, in the app)')}`
    case 'missing':
      return quiet(`${named(item.title, item.named)} (${item.closed ? 'closed to agents' : 'not found'})`)
  }
}

/**
 * What the status of an answer names as handed over: its last whole one. `null` when the answer has no status, or its
 * status has no such part, like in a chat from before agents were told about it.
 */
export function namedIn(text: string): NamedGroup | null {
  const json = lastStatusJson(text)
  return json === null ? null : readNamed(json)
}
