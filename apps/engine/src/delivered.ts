import { statSync } from 'node:fs'
import { basename } from 'node:path'
import { type Delivered, MOST_DELIVERED, type Named, namedIn, RequestError, type Turn } from '@vecdo/protocol'
import type { Attachments } from './attachments.ts'
import type { Context } from './context.ts'
import { kindOf, wholePath } from './locate.ts'
import { lastWords, type Store } from './store.ts'
import type { Workspaces } from './workspaces.ts'

/**
 * What an agent hands over at the end of an answer, as the owner asked on 2026-12-10: the files it made for the user,
 * the addresses they will open and the pages it showed, in one place of the last message. The agent names them in its
 * status, so nothing reads its words to guess what is meant for the user. The engine believes none of it: it looks at
 * each, keeps a copy of a file like `show_file` does, so that every client can open it, and stores what it found. When
 * its status has no such part, or nothing that it named is there, the list is what the turn showed.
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
   * long. A turn never fails because of it.
   */
  async note(turn: Turn): Promise<void> {
    try {
      const events = this.#store.readTurn(turn.id)
      const { workspaceId } = this.#store.getChat(turn.chatId)
      const { projectId, path: folder } = this.#store.getWorkspace(workspaceId)
      const shown = shownIn(events)
      const named = namedIn(lastWords(events) ?? '')
      const kept = named && named.items.length > 0 ? this.#store.keptOf(turn.chatId) : []
      const looked = await Promise.all(
        (named?.items ?? []).map((item) => this.#lookAt(item, { workspaceId, projectId, folder, shown, kept })),
      )
      const found = looked.filter((item) => item.kind !== 'missing')
      // The agent decides what it hands over: a list that it left empty stays empty. Without the part, like in a chat
      // from before it, or when nothing that it named is there, the list is what the turn showed. What it named and is
      // not there stays in the list, so that the user sees it.
      const nothing = named !== null && named.items.length === 0
      const items = unique(found.length > 0 ? looked : nothing ? [] : [...shown, ...looked]).slice(0, MOST_DELIVERED)
      if (items.length === 0) return
      // The title of the agent belongs to its own list.
      this.#store.append(turn, { type: 'delivered', title: found.length > 0 ? (named?.title ?? null) : null, items })
    } catch (error) {
      console.error(`What the turn ${turn.id} handed over could not be stored`, error)
    }
  }

  /**
   * One thing that the agent named, as it is on this computer now. `shown`: what the turn showed, `kept`: the files that
   * the chat keeps already.
   */
  async #lookAt(
    named: Named,
    known: {
      workspaceId: string
      projectId: string
      /** The folder of the task, from where a path of the agent counts. */
      folder: string
      shown: Delivered[]
      kept: ReturnType<Store['keptOf']>
    },
  ): Promise<Delivered> {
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
    const located = found ?? elsewhere(named.path, known.folder)
    if (!located) return missing
    if (located.kind === 'folder') return { kind: 'folder', from: located.disk, title }
    // The copy that the chat has of this file, when it has not changed since: like one that the agent showed in this
    // turn, whose words about it count when it says nothing now, or handed over in a turn before.
    const before = known.kept.findLast(({ from }) => from === located.disk)
    if (before && this.#attachments.isSame(before.file, located.disk)) {
      const said = known.shown.find((item) => item.kind === 'file' && item.file.id === before.file.id)
      return { kind: 'file', file: before.file, from: located.disk, title: title ?? said?.title ?? null }
    }
    try {
      const { path: _copy, ...file } = this.#attachments.keepFile(located.disk)
      return { kind: 'file', file, from: located.disk, title }
    } catch (error) {
      // Too large for the chat to keep: it still shows in Finder. Anything else, like a key of Vecdo, is not handed over.
      const size = statSync(located.disk, { throwIfNoEntry: false })?.size
      const tooLarge = error instanceof RequestError && error.code === 'invalid' && /larger than/.test(error.message)
      return tooLarge && size !== undefined
        ? { kind: 'large', name: basename(located.disk), size, from: located.disk, title }
        : missing
    }
  }
}

/** A file or folder of this computer by its path as the agent wrote it, `null` when nothing is there. */
function elsewhere(written: string, folder: string): { kind: 'file' | 'folder'; disk: string } | null {
  const disk = wholePath(written, folder)
  const kind = disk ? kindOf(disk) : null
  return disk && kind ? { kind, disk } : null
}

/** What a turn showed the user so far: its files, and its pages as they were shown last. */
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

/** An address of the web as written, `null` for anything else, like one of another app. */
function addressOf(written: string): string | null {
  try {
    const url = new URL(written)
    return url.protocol === 'http:' || url.protocol === 'https:' ? written : null
  } catch {
    return null
  }
}
