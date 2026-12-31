import { z } from 'zod'
import { lastStatusJson } from './delivered.ts'
import { DOCS } from './status.ts'

// The documents of a project, like its README, its docs, a changelog or a log of decisions, as the owner asked on
// 2026-12-31: agents had asked by themselves whether finished work goes into them, until they were told to ask only what
// they cannot go on without. So the user is asked once now, where the work ends, and by Vecdo itself: the agent only names
// in its status which documents do not say yet what it changed, and what would go in. The engine looks at that
// (apps/engine/src/docs-offer.ts), and every client shows it as one line under the last answer. It is no point of `decide`:
// nothing waits for it, nobody is notified, and the task stands as it did.

/** At most this many documents are offered at once, and so long is what would go into them. */
const MOST_FILES = 5
const MOST_LETTERS = 300

/** What an agent names in its status, as it wrote it. */
export interface NamedDocs {
  files: string[]
  what: string
}

/** What the last whole status of an answer says of the documents, `null` when it says nothing of them. */
export function docsIn(answer: string | null): NamedDocs | null {
  const json = lastStatusJson(answer ?? '')
  if (json === null) return null
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  const part = typeof data === 'object' && data !== null ? (data as Record<string, unknown>)[DOCS] : null
  if (typeof part !== 'object' || part === null || Array.isArray(part)) return null
  const { files, what } = part as { files?: unknown; what?: unknown }
  const named = (Array.isArray(files) ? files : [files]).flatMap((file) =>
    typeof file === 'string' && file.trim() ? [file.trim()] : [],
  )
  if (named.length === 0) return null
  return { files: named.slice(0, MOST_FILES), what: typeof what === 'string' ? what.trim().slice(0, MOST_LETTERS) : '' }
}

/**
 * Whether the documents of a project are brought up to date with what its tasks change. `ask`: the user is asked once, at
 * the end of the work. `always`: it is part of the work. `never`: only when they or the rules of the project say so.
 */
export const DocsSetting = z.enum(['ask', 'always', 'never'])
export type DocsSetting = z.infer<typeof DocsSetting>

/** What the user says to an offer. `always`: yes, and from now on without asking in this project. */
export const DocsAnswer = z.enum(['yes', 'no', 'always'])
export type DocsAnswer = z.infer<typeof DocsAnswer>

/** The offer under the last answer of a chat, while nobody has answered it. */
export const DocsOffer = z.object({
  /** The documents, as paths from the folder of the task, or with the name of another repository in front. */
  files: z.array(z.string()).min(1),
  /** What would go in, in the words of the agent, as one line of plain text. Empty when it did not say. */
  what: z.string(),
  at: z.int(),
})
export type DocsOffer = z.infer<typeof DocsOffer>

/** Documents by their names, for a sentence: "README.md and docs/export.md". Of many the first two and how many more. */
export function docsNames(files: readonly string[]): string {
  const [first = '', second, ...more] = files
  if (second === undefined) return first
  return more.length === 0 ? `${first} and ${second}` : `${first}, ${second} and ${more.length} more`
}

/** The question itself, the same in every client. What would go in stands beside it. */
export const docsQuestion = ({ files }: Pick<DocsOffer, 'files'>): string => `Bring ${docsNames(files)} up to date?`

/** What the answers are called, and what each does. */
export const DOCS_ANSWERS: Record<DocsAnswer, { name: string; means: string }> = {
  no: { name: 'No', means: 'The documents stay as they are, and nobody asks again in this task' },
  always: {
    name: 'Always here',
    means: 'Yes, and from now on without asking in this project. Its settings change it',
  },
  yes: {
    name: 'Yes',
    means: 'Its agent writes it on the branch of this task. No checks and no review begin for text alone',
  },
}

/** What the setting of a project is called, and what it means. */
export const DOCS_SETTINGS: Record<DocsSetting, { name: string; means: string }> = {
  ask: {
    name: 'Ask once',
    means:
      'When finished work changed something that a document tells, like the README or a changelog, you are asked once, under the last answer.',
  },
  always: {
    name: 'Always',
    means: 'Agents bring the documents up to date as part of their work, on the branch of the task, without asking.',
  },
  never: {
    name: 'Never',
    means: 'Agents leave the documents alone, unless you or the rules of the project say otherwise.',
  },
}
