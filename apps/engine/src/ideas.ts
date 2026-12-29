import { type Idea, type Params, RequestError, type SharedFolder } from '@vecdo/protocol'
import { type Attachments, textChips } from './attachments.ts'
import type { Store } from './store.ts'

// What the user keeps for later, as the owner chose on 2026-12-17: cards with words, files, pictures and folders, like a
// message that is not sent yet. No agent gets a tool for them, so they reach one only when the user sends them.

export class Ideas {
  readonly #store: Store
  readonly #attachments: Attachments
  readonly #look: () => (path: string) => SharedFolder
  readonly #now: () => number

  constructor(parts: {
    store: Store
    attachments: Attachments
    /** Looks at the folders and files of one idea at their places, which have to be there (shared-folders.ts). */
    look: () => (path: string) => SharedFolder
    now?: () => number
  }) {
    this.#store = parts.store
    this.#attachments = parts.attachments
    this.#look = parts.look
    this.#now = parts.now ?? Date.now
  }

  /** The files come whole each time, and those that the idea had before and no longer has go. */
  save({ id, text, chips, attachments, folders, projectId }: Params<'idea.save'>): Idea {
    const before = this.#store.findIdea(id)
    // A folder or a file that is gone meanwhile does not hold up the words: the idea keeps what was known of it.
    const known = new Map(before?.folders.map((folder) => [folder.path, folder]))
    const look = this.#look()
    const shared = folders.map((path) => {
      try {
        return look(path)
      } catch (error) {
        const old = known.get(path)
        if (old) return old
        throw error
      }
    })
    const files = this.#attachments.keep(attachments).map(({ path: _, ...file }) => file)
    const kept = new Set(files.map((file) => file.id))
    const now = this.#now()
    const held = textChips(
      text,
      chips,
      [...kept],
      folders.flatMap((given, index) => {
        const folder = shared[index]
        return folder ? [{ given, path: folder.path }] : []
      }),
    )
    const idea = this.#store.saveIdea({
      ...{ id, text, chips: held, attachments: files, folders: shared, projectId },
      ...{ createdAt: before?.createdAt ?? now, changedAt: now, usedAt: before?.usedAt ?? null },
    })
    this.#attachments.forget((before?.attachments ?? []).map((file) => file.id).filter((file) => !kept.has(file)))
    return idea
  }

  use({ id, used }: Params<'idea.use'>): Idea {
    const idea = this.#store.findIdea(id)
    if (!idea) throw new RequestError('not_found', `No idea ${id}`)
    if ((idea.usedAt !== null) === used) return idea
    return this.#store.saveIdea({ ...idea, usedAt: used ? this.#now() : null })
  }

  remove(id: string): Record<string, never> {
    const idea = this.#store.findIdea(id)
    if (!idea) return {}
    this.#store.removeIdea(id)
    this.#attachments.forget(idea.attachments.map((file) => file.id))
    return {}
  }
}
