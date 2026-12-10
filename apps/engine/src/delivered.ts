import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { type Delivered, isWebPage, MOST_DELIVERED, type Named, namedIn, type Turn } from '@vecdo/protocol'
import { type Attachments, SHOWN_BYTES } from './attachments.ts'
import { webAddress } from './browser.ts'
import type { Context } from './context.ts'
import { wholePath } from './locate.ts'
import { lastWords, type Store } from './store.ts'
import type { Workspaces } from './workspaces.ts'

/** At most this much of what one answer hands over is copied for the chat. What comes after only shows in Finder. */
export const HANDED_BYTES = 100 * 1024 * 1024

/** How long a look at a file may take, like one on a disk of the network that no longer answers. */
const LOOK_MS = 2_000

/** What the engine knows of the task while it looks at what an answer hands over. */
interface Known {
  workspaceId: string
  projectId: string
  /** The folder of the task, from where a path of the agent counts. */
  folder: string
  /** What the answer showed while it was made. */
  shown: Delivered[]
  /** The files that the chat keeps already, with the whole paths of their originals. */
  kept: ReturnType<Store['keptOf']>
}

/** A file that is there, before the chat keeps a copy of it. */
interface There {
  kind: 'there'
  /** Its path as the agent wrote it, and its whole path. */
  written: string
  disk: string
  size: number
  title: string | null
}

/**
 * What an agent hands over at the end of an answer, as the owner asked on 2026-12-10: the files it made for the user,
 * the addresses they will open and the pages it showed, in one place of the last message. The agent names them in its
 * status, so nothing reads its words to guess what is meant for the user. The engine believes none of it: it looks at
 * each, keeps a copy of a file like `show_file` does, so that every client can open it, and stores what it found. When
 * its status has no such part, or nothing that it named is there, the list is what the answer showed while it was made.
 */
export class Delivery {
  readonly #store: Store
  readonly #attachments: Attachments
  readonly #workspaces: Pick<Workspaces, 'locate'>
  readonly #context: Pick<Context, 'listArtifacts'>

  constructor(parts: {
    store: Store
    attachments: Attachments
    workspaces: Pick<Workspaces, 'locate'>
    context: Pick<Context, 'listArtifacts'>
  }) {
    this.#store = parts.store
    this.#attachments = parts.attachments
    this.#workspaces = parts.workspaces
    this.#context = parts.context
  }

  /**
   * Stores what the answer that just ended hands over, before the checks and the review of the turn, which may take
   * long. A turn has several answers when its agent goes on, like after a check that failed: `since` is how many events
   * of the turn the answers before account for, so that each answer hands over its own. Gives that number for the next
   * one. A turn never fails because of it.
   */
  async note(turn: Turn, since = 0): Promise<number> {
    try {
      const events = this.#store.readTurn(turn.id)
      const answer = events.slice(since)
      const { workspaceId } = this.#store.getChat(turn.chatId)
      const { projectId, path: folder } = this.#store.getWorkspace(workspaceId)
      const shown = shownIn(answer)
      const named = namedIn(lastWords(answer) ?? '')
      const kept = named && named.items.length > 0 ? this.#store.keptOf(turn.chatId) : []
      const looked = await this.#lookAtAll(named?.items ?? [], { workspaceId, projectId, folder, shown, kept })
      const found = looked.filter((item) => item.kind !== 'missing')
      // The agent decides what it hands over: a list that it left empty stays empty. Without the part, like in a chat
      // from before it, or when nothing that it named is there, the list is what the answer showed. What it named and
      // is not there stays in the list, so that the user sees it.
      const nothing = named !== null && named.items.length === 0
      const items = unique(found.length > 0 ? looked : nothing ? [] : [...shown, ...looked]).slice(0, MOST_DELIVERED)
      // The title of the agent belongs to its own list.
      const title = found.length > 0 ? (named?.title ?? null) : null
      if (items.length > 0) this.#store.append(turn, { type: 'delivered', title, items })
      return events.length
    } catch (error) {
      console.error(`What the turn ${turn.id} handed over could not be stored`, error)
      return since
    }
  }

  /**
   * What the agent named, as it is on this computer now, one after the other: the same thing named twice, like one file
   * by two paths, is looked at and kept once.
   */
  async #lookAtAll(named: Named[], known: Known): Promise<Delivered[]> {
    const looked: Delivered[] = []
    const seen = new Set<string>()
    let copied = 0
    for (const one of named) {
      const found = await this.#find(one, known)
      const key = found.kind === 'there' ? `file:${found.disk}` : keyOf(found)
      if (seen.has(key)) continue
      seen.add(key)
      if (found.kind !== 'there') {
        looked.push(found)
        continue
      }
      const file = await this.#keep(found, known, HANDED_BYTES - copied)
      if (file.kind === 'file' && !known.kept.some(({ file: before }) => before.id === file.file.id))
        copied += file.file.size
      looked.push(file)
    }
    return looked
  }

  /** Where one thing that the agent named is, without a copy of it yet. */
  async #find(named: Named, known: Known): Promise<Delivered | There> {
    const title = named.title
    if (named.kind === 'link') {
      const url = addressOf(named.url)
      return url ? { kind: 'link', url, title } : { kind: 'missing', named: named.url, title }
    }
    if (named.kind === 'page') {
      const page = this.#context.listArtifacts(known.projectId).find(({ name }) => name === named.name)
      return page
        ? { kind: 'page', name: page.name, title: page.title, artifactKind: page.kind }
        : { kind: 'missing', named: named.name, title }
    }
    const missing: Delivered = { kind: 'missing', named: named.path, title }
    const [found] = await this.#workspaces.locate(known.workspaceId, [named.path]).catch(() => [null])
    // Outside the folders whose files links show, like on another disk, it is still there, and the chat can keep it.
    const located = found ?? (await elsewhere(named.path, known.folder))
    if (!located) return missing
    if (located.kind === 'folder') return { kind: 'folder', from: located.disk, title }
    const size = (await soon(stat(located.disk)))?.size
    return size === undefined ? missing : { kind: 'there', written: named.path, disk: located.disk, size, title }
  }

  /**
   * A file for the chat: the copy that it has already, when the file has not changed since, like one that the agent
   * showed for this answer, whose words about it count when it says nothing now; else a new copy, as long as it and
   * what this answer already brought fit. What is too large only shows in Finder, and what may not be kept, like a
   * key of Vecdo, is not handed over.
   */
  async #keep({ written, disk, size, title }: There, known: Known, room: number): Promise<Delivered> {
    const before = known.kept.findLast(({ from }) => from === disk)
    if (before && (await this.#attachments.isSame(before.file, disk))) {
      const said = known.shown.find((item) => item.kind === 'file' && item.file.id === before.file.id)
      return { kind: 'file', file: before.file, from: disk, title: title ?? said?.title ?? null }
    }
    if (size > SHOWN_BYTES || size > room) return { kind: 'large', name: basename(disk), size, from: disk, title }
    try {
      const { path: _copy, ...file } = await this.#attachments.keepFileLater(disk)
      return { kind: 'file', file, from: disk, title }
    } catch {
      return { kind: 'missing', named: written, title }
    }
  }
}

/** What a promise gives, `null` when it fails or takes longer than a look may take. */
function soon<T>(work: Promise<T>): Promise<T | null> {
  return new Promise((done) => {
    const late = setTimeout(() => done(null), LOOK_MS)
    work.then(
      (value) => done(value),
      () => done(null),
    )
    void work.finally(() => clearTimeout(late)).catch(() => {})
  })
}

/** A file or folder of this computer by its path as the agent wrote it, `null` when nothing is there. */
async function elsewhere(written: string, folder: string): Promise<{ kind: 'file' | 'folder'; disk: string } | null> {
  const disk = wholePath(written, folder)
  const found = disk ? await soon(stat(disk)) : null
  if (!disk || !found) return null
  return found.isFile() ? { kind: 'file', disk } : found.isDirectory() ? { kind: 'folder', disk } : null
}

/** What an answer showed the user while it was made: its files, and its pages as they were shown last. */
function shownIn(events: ReturnType<Store['readTurn']>): Delivered[] {
  const shown: Delivered[] = []
  for (const event of events) {
    if (event.type === 'file.shown')
      shown.push({ kind: 'file', file: event.file, from: event.from ?? null, title: event.title })
    if (event.type === 'artifact')
      shown.push({ kind: 'page', name: event.name, title: event.title, artifactKind: event.kind })
  }
  return unique(shown.toReversed()).toReversed()
}

/** The same thing once, the first time it comes. */
function unique(items: Delivered[]): Delivered[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = keyOf(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const keyOf = (item: Delivered): string =>
  item.kind === 'file'
    ? `file:${item.from ?? item.file.id}`
    : item.kind === 'large' || item.kind === 'folder'
      ? `file:${item.from}`
      : item.kind === 'link'
        ? `link:${item.url}`
        : item.kind === 'page'
          ? `page:${item.name}`
          : `missing:${item.named}`

/**
 * An address of the web as the browser of the user opens it, like `http://localhost:3000/` for `localhost:3000`. `null`
 * for anything else, like an address of another app.
 */
function addressOf(written: string): string | null {
  const address = webAddress(written)
  if (!isWebPage(address) || address === 'about:blank') return null
  try {
    return new URL(address).href
  } catch {
    return null
  }
}
