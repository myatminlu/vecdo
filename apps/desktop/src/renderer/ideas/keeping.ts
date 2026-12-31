import { type Idea, RequestError } from '@vecdo/protocol'
import { keepFile, keptFile, partsOf, textOf } from '../composer/chips.ts'
import { changeDraft, type DraftIdea, flushDrafts, readDraft, readIdea } from '../composer/drafts.ts'
import { after, composerOf, type IdeaClient, wordsOfIdea } from './plan.ts'

// What becomes of the words of the box for an idea: a new one, one that is there already and changes, or the end of an
// older one, as the owner asked on 2026-12-29, from where Undo brings them back. Nobody loses words by any of it, also
// not those that somebody else wrote there meanwhile.

/** What went to the end of an older idea, by which it is taken out again. */
export interface AddedTo {
  /** Of what was added. */
  id: string
  /** The idea with it. */
  idea: Idea
  /** The words as the box had them. */
  text: string
  at: number
}

/** What became of the words of a box. */
export interface Kept {
  idea: Idea
  /** The words as the box had them. */
  text: string
  added: AddedTo | null
  /** Somebody else had changed the idea meanwhile, so these words stand beside it as an idea of their own. */
  beside: boolean
}

/** Keeps the text of a composer. `null` when there is nothing in it. */
export type Keep = (text: string, projectId: string | null) => Promise<Kept | null>

/** What the words of a box become when they are an idea of their own, and what is known of that from before. */
export interface Began {
  /** A new one, or the kept one that they change. */
  id: string
  /** Which version of it they are of, by its `changedAt`. 0: nobody has heard yet that it is there. */
  since: number
  /** What went there last, also from another box, like before a restart, and nobody heard what became of it. */
  unheard: { text: string; projectId: string | null } | null
  /** Of a kept one: its words as the box had them at first, and the id of what may have to stand beside it. */
  kept: { read: string; other: string } | null
}

/** Keeps for the words, wherever they are by now, as what they go: before they do, because nobody may hear of it. */
type Note = (known: DraftIdea) => void

/**
 * Keeps what a composer has, as `read` gives it, and what is written there while that is on its way, in the same place,
 * but not once somebody else does that (`isElsewhere`).
 */
export async function keepIdea(
  read: () => string,
  keep: (text: string) => Promise<Kept | null>,
  isElsewhere: () => boolean,
): Promise<Kept | null> {
  let text = read()
  let kept = await keep(text)
  while (kept && read() !== text && !isElsewhere()) {
    text = read()
    kept = (await keep(text)) ?? kept
  }
  return kept
}

/** At the end of an older one. What is sent again takes the place of what is there with its id. */
export const atTheEnd =
  (client: IdeaClient, id: string, ideaId: string, note: Note): Keep =>
  async (text) => {
    const words = wordsOfIdea(text)
    if (!words) return null
    note({ id, sent: text })
    const idea = await client.request('idea.append', { id, ideaId, ...words })
    return { idea, text, added: { id, idea, text, at: Date.now() }, beside: false }
  }

/**
 * As an idea of its own. Nobody writes over words that they did not read. The same one is for all that a box sends,
 * because it knows what went before.
 */
export function asItsOwn(client: IdeaClient, { id, since, unheard: before, kept }: Began, note: Note): Keep {
  let place = { id, since }
  let other = kept?.other ?? crypto.randomUUID()
  let beside = false
  let unheard = before
  const noted = (sent: string) => {
    if (!kept) return note({ ...place, sent })
    // Its draft stays that of the kept one: which version of it the words are of, and as what they stand beside it.
    note(beside ? { id: place.id, sent } : { id: other, since: place.since, sent })
  }

  const ask: Keep = async (text, projectId) => {
    let [to, says] = [place, text]
    for (;;) {
      const words = wordsOfIdea(beside ? withOwnFiles(says) : says)
      if (!words) return null
      unheard = { text, projectId }
      noted(text)
      try {
        const idea = await client.request('idea.save', { ...to, ...words, projectId })
        unheard = null
        // When somebody else wrote there too, it says more than the box, whose next words would take that out.
        if (says === text && idea.text === words.text) place = { ...to, since: idea.changedAt }
        return { idea, text, added: null, beside }
      } catch (error) {
        if (!(error instanceof RequestError) || error.code !== 'conflict') throw error
        // Only its project is another one here, so it keeps the words that somebody else gave it.
        const now = kept && !beside && text === kept.read ? await newestOf(client, id) : null
        if (now) {
          to = { ...place, since: now.changedAt }
          says = now.text
          continue
        }
        // Nobody loses words: what somebody else wrote stays there, and these stand beside it, with files of their own.
        place = { id: other, since: 0 }
        other = crypto.randomUUID()
        beside = true
        to = place
      }
    }
  }

  return async (text, projectId) => {
    // What went before without an answer goes once more: only so it is known which version of the idea these words are
    // of. It holds up nothing when it cannot be kept, like without these words of now.
    if (unheard && (unheard.text !== text || unheard.projectId !== projectId))
      await ask(unheard.text, unheard.projectId).catch((error) => {
        if (!(error instanceof RequestError)) throw error
      })
    return ask(text, projectId)
  }
}

/** What a kept idea says now, as a composer has it. */
async function newestOf(client: IdeaClient, id: string): Promise<{ text: string; changedAt: number } | null> {
  const idea = (await client.request('idea.list', {})).find((one) => one.id === id)
  if (!idea) return null
  const readSent = (file: string) => client.request('attachment.read', { id: file })
  return { text: await composerOf(idea, { readSent }, false), changedAt: idea.changedAt }
}

/** The text of a composer with copies of its files, for an idea beside the one that has them. */
const withOwnFiles = (text: string): string =>
  textOf(
    partsOf(text).map((part) => {
      const file = typeof part !== 'string' && part.k === 'file' ? keptFile(part.id) : null
      if (!file) return part
      const copy = { ...file, id: crypto.randomUUID() }
      keepFile(copy)
      return { k: 'file', id: copy.id, name: copy.name }
    }),
  )

/**
 * Takes out of an older idea again what was added to it, and puts the words back into the box of `key`, where they are
 * for that idea until the user chooses another. They are in the box first, so that nobody loses them on the way.
 */
export async function undoAdded(client: IdeaClient, key: string, { id, idea, text }: AddedTo): Promise<void> {
  const before = { text: readDraft(key), idea: readIdea(key) }
  const words = before.text.trim() ? after(text, before.text) : text
  changeDraft(key, { text: words, idea: { into: idea.id, id, sent: text } })
  flushDrafts()
  try {
    await client.request('idea.undoAppend', { id, ideaId: idea.id })
  } catch (error) {
    const refused = error instanceof RequestError ? error.code : null
    if (refused === 'conflict') {
      // They stay in the idea, so the box does not have them to be added twice.
      if (readDraft(key) === words) changeDraft(key, before)
      throw error
    }
    // The idea is gone, and has them no more: they are a new one now.
    if (refused === 'not_found') changeDraft(key, { idea: {} })
    // Else nobody knows whether they are out. In the box they are with their id, so that they stand in the idea once when
    // they go there again, whether they are out or not.
    throw new Error(`${messageOf(error)}. The words are in the box again.`)
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
