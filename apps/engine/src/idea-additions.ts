import { createHash } from 'node:crypto'
import type { Idea, TextChip } from '@vecdo/protocol'

// What was added at the end of an idea, as the owner asked on 2026-12-29: each is added once, and can be taken out again
// alone, whatever was written around it meanwhile. Nothing here trusts where something stood. Words are taken out only
// where exactly those stand, because the ones beside them may be all that the user has of a thought.

/** Between the words that an idea has and those that are added to it. */
export const JOINT = '\n\n'

export interface IdeaAddition {
  /** Made by the client that added it. */
  id: string
  /** `changedAt` of the idea with it, and before it. */
  at: number
  since: number
  /** Where it stands in the words of the idea, with the joint before it. */
  from: number
  to: number
  /** Tells its words and chips from all others. */
  sum: string
  /** The files, by their ids, and the folders, by their paths, that came with it and that the idea did not have. */
  files: string[]
  folders: string[]
  /** `usedAt` of the idea before it. */
  usedAt: number | null
  /** It was taken out again. Still known, so that the same Undo once more finds that done. */
  gone?: true
}

/** What an idea says: its words, and which file or folder stands where in them. */
export type Said = Pick<Idea, 'text' | 'chips'>

export const sumOf = ({ text, chips }: Said): string =>
  createHash('sha256')
    .update(JSON.stringify([text, chips.map((chip) => [chip.at, chip.length, chip.attachment, chip.folder])]))
    .digest('hex')

/** A part of what an idea says, by itself. */
export const partOf = ({ text, chips }: Said, from: number, to = text.length): Said => ({
  text: text.slice(from, to),
  chips: chips.flatMap((chip) =>
    chip.at >= from && chip.at + chip.length <= to ? [{ ...chip, at: chip.at - from }] : [],
  ),
})

/** One after the other, as they are. */
export const joined = (first: Said, second: Said): Said => ({
  text: first.text + second.text,
  chips: [...first.chips, ...second.chips.map((chip): TextChip => ({ ...chip, at: chip.at + first.text.length }))],
})

/** Whether it still stands there as it was added, as a paragraph of its own: nobody wrote on in it or behind it. */
export function stands(idea: Said, { from, to, sum, gone }: IdeaAddition): boolean {
  const { text } = idea
  if (gone || to > text.length || !text.startsWith(JOINT, from)) return false
  return (to === text.length || text.startsWith(JOINT, to)) && sumOf(partOf(idea, from + JOINT.length, to)) === sum
}

/**
 * The idea without one that stands in it, and where the others stand then. When it was the last thing that happened to
 * the idea, that is again as it was before, also for whoever read it then and changes it now.
 */
export function without(
  idea: Idea,
  all: readonly IdeaAddition[],
  one: IdeaAddition,
  now: number,
): { idea: Idea; additions: IdeaAddition[] } {
  const said = joined(partOf(idea, 0, one.from), partOf(idea, one.to))
  // What came with it goes, but not what the words beside it name too, like the same folder: that goes with the last.
  const named = new Set(said.chips.map(({ attachment, folder }) => attachment ?? folder))
  const came = new Set(all.flatMap((each) => (each.gone || each.id === one.id ? [...each.files, ...each.folders] : [])))
  const stays = (what: string) => named.has(what) || !came.has(what)
  const isNewest = idea.changedAt === one.at
  return {
    idea: {
      ...{ ...idea, ...said, changedAt: isNewest ? one.since : now },
      usedAt: idea.usedAt ?? (isNewest ? one.usedAt : null),
      attachments: idea.attachments.filter(({ id }) => stays(id)),
      folders: idea.folders.filter(({ path }) => stays(path)),
    },
    additions: all.map((other) => {
      if (other.id === one.id) return { ...other, gone: true }
      const by = other.from >= one.to ? one.to - one.from : 0
      return { ...other, from: other.from - by, to: other.to - by }
    }),
  }
}

/** Where they stand once the words were changed from `old` to `text`. Whether they still do says only `stands`. */
export function movedBy(old: string, text: string, all: readonly IdeaAddition[]): IdeaAddition[] {
  const most = Math.min(old.length, text.length)
  let same = 0
  while (same < most && old.at(-1 - same) === text.at(-1 - same)) same++
  const by = text.length - old.length
  // What stands in the end that both have moved with it, and what stands before the first change stayed.
  return all.map((one) => (one.from >= old.length - same ? { ...one, from: one.from + by, to: one.to + by } : one))
}

/**
 * What was added at the end of an idea since somebody read it, the oldest first. `since`: its `changedAt` then. `null`
 * when anything else happened to it too.
 */
export function addedSince(idea: Idea, all: readonly IdeaAddition[], since: number): IdeaAddition[] | null {
  const found: IdeaAddition[] = []
  let [at, end] = [idea.changedAt, idea.text.length]
  while (at !== since) {
    const one = all.find((each) => each.at === at && each.to === end && stands(idea, each))
    if (!one) return null
    found.unshift(one)
    at = one.since
    end = one.from
  }
  return found
}
