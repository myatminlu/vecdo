import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  type Delivered,
  isWebPage,
  MOST_DELIVERED,
  type Named,
  namedIn,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import type { Seen } from './as-agent.ts'
import { type Attachments, SHOWN_BYTES } from './attachments.ts'
import { webAddress } from './browser.ts'
import type { Context } from './context.ts'
import { wholePath } from './locate.ts'
import { lastWords, type Store } from './store.ts'

/** At most this much of what one answer hands over is copied for the chat. What comes after only shows in Finder. */
export const HANDED_BYTES = 100 * 1024 * 1024

/** What the engine knows of the task while it looks at what an answer hands over. */
interface Known {
  projectId: string
  /** What the answer showed while it was made. */
  shown: Delivered[]
  /** The files that the chat keeps already, with the whole paths of their originals. */
  kept: ReturnType<Store['keptOf']>
  /** What is at each whole path now, as an agent could see it itself. */
  seen: Map<string, Seen>
  /** What the turn has already of the files and folders at whole paths: see `heldIn`. */
  held: Map<string, Held>
  /** How many bytes this answer has brought into the chat so far. */
  copied: number
}

/** A file or a folder by its whole path, with what the agent calls it. */
interface Path {
  disk: string
  title: string | null
}

/** Why a path is not listed: nothing is there, agents may not read it, or it could not be looked at. */
type NotThere = 'missing' | 'closed' | 'failed'

/** A file or a folder that the turn has listed, or a file that it showed, with the whole path of its original. */
type Held = Extract<Delivered, { kind: 'file' | 'large' | 'folder' }> & { from: string }

/**
 * What an agent hands over at the end of an answer, as the owner asked on 2026-12-10: the files it made for the user,
 * the addresses they will open and the pages it showed, in one place of the last message. The agent names them in its
 * status, so nothing reads its words to guess what is meant for the user. The engine believes none of it: it looks at
 * each, keeps a copy of a file like `show_file` does, so that every client can open it, and stores what it found. When
 * its status has no such part, or nothing that it named is there, the list is what the answer showed while it was made.
 *
 * A turn has one list, which its last answer ends with: the engine itself carries over what the answers before handed
 * over, as each is now, so that nothing is lost when an agent that fixed what a check found names only its fix.
 */
export class Delivery {
  readonly #store: Store
  readonly #attachments: Pick<Attachments, 'look' | 'copyOf'>
  readonly #context: Pick<Context, 'listArtifacts'>

  constructor(parts: {
    store: Store
    attachments: Pick<Attachments, 'look' | 'copyOf'>
    context: Pick<Context, 'listArtifacts'>
  }) {
    this.#store = parts.store
    this.#attachments = parts.attachments
    this.#context = parts.context
  }

  /**
   * Stores what the turn hands over, now that an answer of it ended, before the checks and the review of the turn,
   * which may take long. A turn has several answers when its agent goes on, like after a check that failed: `since` is
   * how many events of the turn the answers before account for, so that what this answer names and showed is its own.
   * What they handed over stays in the list, where it was, as it is now: a file that changed since is copied anew.
   * Gives the number of events for the next answer. A turn never fails because of it.
   */
  async note(turn: Turn, since = 0): Promise<number> {
    try {
      const events = this.#store.readTurn(turn.id)
      const answer = events.slice(since)
      const { workspaceId } = this.#store.getChat(turn.chatId)
      const { projectId, path: folder } = this.#store.getWorkspace(workspaceId)
      const shown = shownIn(answer)
      const named = namedIn(lastWords(answer) ?? '')
      const asked = named?.items ?? []
      // The list of the answer before has what all answers before it handed over.
      const before = events.findLast((event) => event.type === 'delivered')
      const last = before?.type === 'delivered' ? before : null
      const earlier = last?.items.filter((item) => item.kind !== 'missing') ?? []
      const kept = asked.length > 0 || earlier.length > 0 ? this.#store.keptOf(turn.chatId) : []
      // Every path is looked at once, all of them in one go, where an agent could look itself: in the data guard.
      const disks = asked.map((one) => (one.kind === 'path' ? wholePath(one.path, folder) : null))
      const compared = new Set([...disks, ...earlier.map(fromOf)].filter((path) => path !== null))
      const paths = [...new Set([...compared, ...shown.map(fromOf).filter((path) => path !== null)])]
      const looks = paths.map((path) => ({
        path,
        like: compared.has(path) ? (kept.findLast(({ from }) => from === path)?.file ?? null) : null,
      }))
      const seen = paths.length > 0 ? await this.#attachments.look(looks) : []
      const seenAt = new Map(paths.map((path, n): [string, Seen] => [path, seen[n] ?? { kind: 'failed' }]))
      const known: Known = { projectId, shown, kept, seen: seenAt, held: heldIn(events, last), copied: 0 }
      // A path that is not there is the row of that path, so that it never stands beside what the turn has of it.
      const notThere = new Map<Delivered, string>()
      /** One thing has one row, also when it is named by two paths, like by a link to it. */
      const idOf = (item: Delivered): string => {
        const from = fromOf(item)
        return from ? idOfPath(from, known) : (notThere.get(item) ?? keyOf(item))
      }

      // What this answer names, each thing once, before a second copy of it is made.
      const looked: Delivered[] = []
      const ids = new Set<string>()
      for (const [n, one] of asked.entries()) {
        const disk = disks[n] ?? null
        const other = one.kind === 'path' ? null : this.#other(one, known)
        const id = other ? keyOf(other) : disk ? idOfPath(disk, known) : `missing:${n}`
        if (ids.has(id)) continue
        ids.add(id)
        if (other) looked.push(other)
        else if (one.kind === 'path') {
          const listed = disk ? await this.#listed({ disk, title: one.title }, known) : 'missing'
          if (typeof listed !== 'string') {
            looked.push(listed)
            continue
          }
          // What is there and closed to agents is not "not found": the user is told why it is not handed over.
          const missing: Delivered = {
            kind: 'missing',
            named: one.path,
            title: one.title,
            ...(listed === 'closed' ? { closed: true } : {}),
          }
          if (disk) notThere.set(missing, id)
          looked.push(missing)
        }
      }
      const found = looked.filter((item) => item.kind !== 'missing')
      // The agent decides what it hands over: a list that it left empty adds nothing. Without the part, like in a chat
      // from before it, or when nothing that it named is there, its list is what the answer showed. What it named and
      // is not there stays in the list, so that the user sees it, also when the answer showed much.
      const nothing = named !== null && asked.length === 0
      const room = Math.max(0, MOST_DELIVERED - looked.length)
      const fallback = () => [...(room > 0 ? shown.slice(-room) : []), ...looked]
      const own = unique(found.length > 0 ? looked : nothing ? [] : fallback(), idOf).slice(0, MOST_DELIVERED)

      // What the answers before handed over keeps its place, and what comes new follows. What this answer names again
      // is as it says now. Its own always fits; of the rest, as much as there is room for.
      const ownById = new Map(own.map((item) => [idOf(item), item]))
      const items: Delivered[] = []
      const listed = new Set<string>()
      let carried = 0
      for (const item of earlier) {
        const id = idOf(item)
        if (listed.has(id)) continue
        const now =
          ownById.get(id) ?? (items.length + ownById.size < MOST_DELIVERED ? await this.#still(item, known) : null)
        if (!now) continue
        ownById.delete(id)
        listed.add(id)
        items.push(now)
        carried += 1
      }
      items.push(...ownById.values())
      // The title of the agent belongs to its own list, and stays with it.
      const title = (found.length > 0 ? named?.title : null) ?? (carried > 0 ? (last?.title ?? null) : null)
      const list = { title: title ?? null, items }
      // The same list again says nothing new, unless the agent said something since: its last words end with the list.
      const again = last !== null && isDeepStrictEqual({ title: last.title, items: last.items }, list)
      const said = () => events.slice(events.lastIndexOf(last as TurnEvent) + 1).some(saysSomething)
      if (items.length > 0 && (!again || said())) this.#store.append(turn, { type: 'delivered', ...list })
      return events.length
    } catch (error) {
      console.error(`What the turn ${turn.id} handed over could not be stored`, error)
      return since
    }
  }

  /** An address or a page that the agent named, as the engine finds it. */
  #other(named: Exclude<Named, { kind: 'path' }>, known: Known): Delivered {
    const title = named.title
    if (named.kind === 'link') {
      const url = addressOf(named.url)
      return url ? { kind: 'link', url, title } : { kind: 'missing', named: named.url, title }
    }
    return this.#page(named.name, known) ?? { kind: 'missing', named: named.name, title }
  }

  /** A page of the project by its name, as it is now. */
  #page(name: string, known: Known): Delivered | null {
    const page = this.#context.listArtifacts(known.projectId).find((one) => one.name === name)
    return page ? { kind: 'page', name: page.name, title: page.title, artifactKind: page.kind } : null
  }

  /**
   * A file or a folder for the list, as it was seen in the guard: what is closed to agents, like a key of Vecdo or the
   * login of another account, is not handed over, however large it is and whatever it is called. A file is the copy
   * that the chat has already, when it has not changed since, like one that the agent showed for this answer, whose
   * words about it count when it says nothing now; else a new copy, as long as it and what this answer already brought
   * fit. What is too large only shows in Finder.
   *
   * What is no longer there, or cannot be looked at, is handed over with the copy that the turn has of it, like a
   * picture that the agent showed and then removed: that is what the copy is for. It was the file of the agent when
   * it was copied, whatever is at its path now. A folder, or a file too large for a copy, has nothing left to show
   * then, and stays only while it could not be looked at.
   */
  async #listed({ disk, title }: Path, known: Known): Promise<Delivered | NotThere> {
    const seen = known.seen.get(disk) ?? { kind: 'failed' }
    if (seen.kind === 'folder') return { kind: 'folder', from: disk, title }
    if (seen.kind !== 'file') {
      const held = known.held.get(disk)
      const stays = held && (held.kind === 'file' || seen.kind === 'failed')
      return stays ? { ...held, title: title ?? held.title } : seen.kind
    }
    const before = known.kept.findLast(({ from }) => from === disk)
    if (before && seen.same) {
      const said = known.shown.find((item) => item.kind === 'file' && item.file.id === before.file.id)
      return { kind: 'file', file: before.file, from: disk, title: title ?? said?.title ?? null }
    }
    const large = (size: number): Delivered => ({ kind: 'large', name: basename(disk), size, from: disk, title })
    if (seen.size > SHOWN_BYTES || seen.size > HANDED_BYTES - known.copied) return large(seen.size)
    const copy = await this.#attachments.copyOf(disk)
    if (copy === 'large') {
      // It grew while it was copied: how large it is now.
      const [now] = await this.#attachments.look([{ path: disk }])
      return now?.kind === 'file' ? large(now.size) : 'missing'
    }
    // A file with passwords, keys or tokens is never kept for the chat: agents never read it, like what is closed.
    if (typeof copy === 'string') return copy === 'secret' ? 'closed' : copy
    const { path: _copy, ...file } = copy
    known.copied += file.size
    return { kind: 'file', file, from: disk, title }
  }

  /**
   * What an answer before handed over, as it is now (see `#listed`): a file whose original is gone stays with the copy
   * that the chat has of it, while a folder, or a file too large for a copy, that is no longer there is left out
   * (`null`), like what agents may no longer read.
   */
  async #still(item: Delivered, known: Known): Promise<Delivered | null> {
    if (item.kind === 'missing') return null
    if (item.kind === 'link') return item
    if (item.kind === 'page') return this.#page(item.name, known)
    // A file that the engine made itself, like a picture of the browser, has no original that could change.
    if (!item.from) return item
    const listed = await this.#listed({ disk: item.from, title: item.title }, known)
    return typeof listed === 'string' ? null : listed
  }
}

/** Words of the agent, not only an empty line. */
const saysSomething = (event: TurnEvent) => event.type === 'text.delta' && event.text.trim() !== ''

/** The whole path of the original of a file or a folder that was handed over, `null` for what has none. */
const fromOf = (item: Delivered): string | null =>
  item.kind === 'file' || item.kind === 'large' || item.kind === 'folder' ? item.from : null

/**
 * What the turn has already of the files and folders at whole paths, of each the last: the copies of the files that
 * its answers showed and handed over, and the folders and large files of the list of the answer before, `last`. Never
 * what an earlier turn kept: that is not what this one hands over.
 */
function heldIn(events: ReturnType<Store['readTurn']>, last: TurnEvent | null): Map<string, Held> {
  const held = new Map<string, Held>()
  for (const event of events) {
    if (event.type === 'file.shown' && event.from)
      held.set(event.from, { kind: 'file', file: event.file, from: event.from, title: event.title })
    if (event.type !== 'delivered') continue
    for (const item of event.items) {
      if (item.kind === 'file' && item.from) held.set(item.from, { ...item, from: item.from })
      else if (event === last && (item.kind === 'large' || item.kind === 'folder')) held.set(item.from, item)
    }
  }
  return held
}

/** What a path stands for in a list: the file or folder that it leads to, where that was seen. */
function idOfPath(disk: string, known: Known): string {
  const seen = known.seen.get(disk)
  return `file:${seen && 'real' in seen ? seen.real : disk}`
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
  return unique(shown.toReversed(), keyOf).toReversed()
}

/** The same thing once, the first time it comes. */
function unique(items: Delivered[], idOf: (item: Delivered) => string): Delivered[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const id = idOf(item)
    if (seen.has(id)) return false
    seen.add(id)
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
