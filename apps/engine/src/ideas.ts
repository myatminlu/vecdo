import {
  type Attachment,
  type AttachmentUpload,
  type Idea,
  MESSAGE_ATTACHMENT_BYTES,
  MESSAGE_FILES,
  MESSAGE_PLACES,
  type Params,
  RequestError,
  type SharedFolder,
} from '@vecdo/protocol'
import { type Attachments, textChips } from './attachments.ts'
import {
  addedSince,
  type IdeaAddition,
  JOINT,
  joined,
  movedBy,
  partOf,
  type Said,
  stands,
  sumOf,
  without,
} from './idea-additions.ts'
import type { Store } from './store.ts'

// What the user keeps for later, as the owner chose on 2026-12-17: cards with words, files, pictures and folders, like a
// message that is not sent yet. No agent gets a tool for them, so they reach one only when the user sends them.
//
// The same idea may be open in the window, in the box over other apps and with Vecdo Bot at once. Nobody loses a word by
// that, as the owner asked on 2026-12-29: what is added goes to the end of the idea as it is in that moment (`append`),
// and who writes over it says which one they read (`since` of `save`).

/** As many letters as one request takes, or nobody could change the idea any more. */
const MOST_LETTERS = 100_000
/** Of so many additions it is known where they stand. What is taken out again is nearly always the last. */
const MOST_KNOWN = 50

const GONE = 'This idea is not there any more'
const CHANGED = 'This idea was changed somewhere else meanwhile, so nothing was written over it'

type Words = Pick<Params<'idea.append'>, 'text' | 'chips' | 'attachments' | 'folders'>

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
  save({ id, projectId, since, ...words }: Params<'idea.save'>): Idea {
    const before = this.#store.findIdea(id)
    const all = this.#store.additionsTo(id)
    let said = this.#read(words)
    let more: Attachment[] = []
    /** This request came before, and its answer was lost: the idea says just this already. */
    const isDone = () =>
      before !== undefined &&
      marksOf({ ...said, attachments: [...words.attachments, ...more], projectId }) === marksOf(before)
    // Who made it, and does not know that it is there, knows only what they made.
    const read = since === 0 ? before?.createdAt : since
    if (before && read !== undefined && read !== before.changedAt && !isDone()) {
      const added = addedSince(before, all, read)
      const first = added?.[0]
      if (!first) throw new RequestError('conflict', CHANGED)
      // Only added to since then, so that stays behind the words of now, with its files and folders in their places.
      const tail = partOf(before, first.from)
      const came = new Set([
        ...tail.chips.map(({ attachment, folder }) => attachment ?? folder),
        ...added.flatMap(({ files, folders }) => [...files, ...folders]),
      ])
      for (const { id } of words.attachments) came.delete(id)
      for (const { path } of said.folders) came.delete(path)
      more = before.attachments.filter((file) => came.has(file.id))
      const folders = [...said.folders, ...before.folders.filter(({ path }) => came.has(path))]
      said = { ...joined(said, tail), folders }
      if (tooMuch(said, [...words.attachments.map(sized), ...more])) throw new RequestError('conflict', CHANGED)
    }
    if (before && isDone()) return before
    const at = this.#next(before, all)
    // Who made it makes it anew while nothing else happened to it, and still knows it should this answer be lost too.
    const isAnew = since === 0 && before?.changedAt === before?.createdAt
    const { createdAt, usedAt } = before && !isAnew ? before : { createdAt: at, usedAt: before?.usedAt ?? null }
    const attachments = [...this.#keep(words.attachments), ...more]
    return this.#put(
      before,
      { id, ...said, attachments, projectId, createdAt, changedAt: at, usedAt },
      before ? movedBy(before.text, said.text, all) : [],
    )
  }

  /** Adds to the end of an idea as it is now. */
  append({ id, ideaId, ...words }: Params<'idea.append'>): Idea {
    const before = this.#store.findIdea(ideaId)
    // Heard first by a window that does not follow the ideas, like the box over the other apps.
    if (!before) throw new RequestError('not_found', `${GONE}. Choose another one, or keep this as a new one.`)
    let idea = before
    let all = this.#store.additionsTo(ideaId)
    const { folders: shared, ...said } = this.#read(words)
    const sum = sumOf(said)
    const known = all.find((one) => one.id === id)
    // This request came before, and its answer was lost. With other words by now, these take the place of the first. What
    // was taken out is added once more: its words are in the box again, and nowhere else.
    if (known && !known.gone && known.sum === sum) return idea
    if (known && stands(idea, known)) ({ idea, additions: all } = without(idea, all, known, this.#next(idea, all)))

    const files = words.attachments.filter((file) => !idea.attachments.some((has) => has.id === file.id))
    const folders = shared.filter(({ path }) => !idea.folders.some((has) => has.path === path))
    const whole = {
      ...joined(joined(idea, { text: JOINT, chips: [] }), said),
      folders: [...idea.folders, ...folders],
    }
    const why = tooMuch(whole, [...idea.attachments, ...files.map(sized)])
    if (why) throw new RequestError('invalid', why)
    const at = this.#next(idea, all)
    const added: IdeaAddition = {
      ...{ id, at, since: idea.changedAt, from: idea.text.length, to: whole.text.length, sum, usedAt: idea.usedAt },
      ...{ files: files.map((file) => file.id), folders: folders.map(({ path }) => path) },
    }
    const attachments = [...idea.attachments, ...this.#keep(files)]
    return this.#put(
      before,
      { ...idea, ...whole, attachments, changedAt: at, usedAt: null },
      [...all.filter((one) => one.id !== id), added].slice(-MOST_KNOWN),
    )
  }

  /** Takes out again what was added, while it stands there as it was. */
  undoAppend({ id, ideaId }: Params<'idea.undoAppend'>): Idea {
    const before = this.#store.findIdea(ideaId)
    if (!before) throw new RequestError('not_found', GONE)
    const all = this.#store.additionsTo(ideaId)
    const one = all.find((each) => each.id === id)
    if (!one) throw new RequestError('not_found', 'Nothing like that was added to this idea')
    if (one.gone) return before
    if (!stands(before, one))
      throw new RequestError('conflict', 'What you added was changed there meanwhile, so it stays')
    const { idea, additions } = without(before, all, one, this.#next(before, all))
    return this.#put(before, idea, additions)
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
    this.#forget(idea.attachments)
    return {}
  }

  /** What these words say, with the chips that hold and the folders as they are now. */
  #read({ text, chips, attachments, folders: given }: Words): Said & Pick<Idea, 'folders'> {
    const look = this.#look()
    const folders = given.map((path) => {
      try {
        return look(path)
      } catch (error) {
        // One that is gone meanwhile does not hold up the words: what an idea knew of it stays known, also in another
        // one, like the copy beside an idea that somebody else changed.
        const ideas = this.#store.listIdeas()
        const old = ideas.flatMap((idea) => idea.folders).find((folder) => folder.path === path)
        if (old) return old
        throw error
      }
    })
    const places = given.flatMap((path, index) => {
      const folder = folders[index]
      return folder ? [{ given: path, path: folder.path }] : []
    })
    const files = attachments.map((file) => file.id)
    return { text, chips: textChips(text, chips, files, places), folders }
  }

  #keep(uploads: AttachmentUpload[]): Attachment[] {
    return this.#attachments.keep(uploads).map(({ path: _, ...file }) => file)
  }

  /** The time of a change, later than each before it, so that it says which version somebody read. */
  #next(idea: Idea | undefined, all: readonly IdeaAddition[]): number {
    return Math.max(this.#now(), ...[idea?.changedAt ?? 0, ...all.map((one) => one.at)].map((at) => at + 1))
  }

  /** Puts an idea in the place of the one before, whose files go that it no longer has. */
  #put(before: Idea | undefined, idea: Idea, additions: IdeaAddition[]): Idea {
    const saved = this.#store.saveIdea(idea, additions)
    this.#forget(before?.attachments ?? [])
    return saved
  }

  /**
   * Removes the files that no idea has any more. Two have the same one when the same words went into both, like into a new
   * one, whose answer was lost, and then to the end of an older one.
   */
  #forget(files: Attachment[]): void {
    if (files.length === 0) return
    const kept = new Set(this.#store.listIdeas().flatMap(({ attachments }) => attachments.map(({ id }) => id)))
    this.#attachments.forget(files.map(({ id }) => id).filter((id) => !kept.has(id)))
  }
}

/** Tells whether two ideas say the same, with the same files and folders and for the same project. */
const marksOf = ({
  text,
  chips,
  attachments,
  folders,
  projectId,
}: Pick<Idea, 'text' | 'chips' | 'folders' | 'projectId'> & { attachments: { id: string }[] }): string => {
  const [files, places] = [attachments.map(({ id }) => id), folders.map(({ path }) => path)]
  return JSON.stringify([sumOf({ text, chips }), files.toSorted(), places.toSorted(), projectId])
}

const sized = ({ data }: AttachmentUpload): { size: number } => ({ size: Buffer.byteLength(data, 'base64') })

/** Why an idea cannot have all of this: it has to fit into one message, and into the request that changes it. */
function tooMuch({ text, chips, folders }: Said & Pick<Idea, 'folders'>, files: { size: number }[]): string | null {
  const most = (what: string) => `An idea has at most ${what}. Keep this as a new idea.`
  if (text.length > MOST_LETTERS) return most('100,000 letters')
  if (files.length > MESSAGE_FILES) return most(`${MESSAGE_FILES} files`)
  if (folders.length > MESSAGE_PLACES) return most(`${MESSAGE_PLACES} folders and big files`)
  // The same one may stand in its words more than once.
  const places = MESSAGE_FILES + MESSAGE_PLACES
  if (chips.length > places) return most(`${places} places with a file or a folder`)
  const bytes = files.reduce((sum, { size }) => sum + size, 0)
  return bytes > MESSAGE_ATTACHMENT_BYTES ? most('25 MB of files') : null
}
