import type { Family, FoundPath, Reference, Skill } from '@vecdo/protocol'
import { type Part, PLACE } from './chips.ts'

// "/" and "@" in a message, like in Claude Code and Codex: "/" for Vecdo's own commands and the skills, "@" for the MCP
// servers and the files and folders of the task. In a message to Vecdo Bot they offer something else, see bot/mentions.ts.
// No React here, so that tests can check it.

export type Sign = '/' | '@'

/** The word at the cursor that starts with "/" or "@": where it is, and what is typed after the sign. */
export interface Typed {
  sign: Sign
  start: number
  end: number
  words: string
}

/** One row of the menu, and what it puts into the message after the sign. */
export interface Suggestion {
  kind: 'command' | 'skill' | 'tool' | 'file' | 'folder' | 'project' | 'login' | 'task'
  /** Like "review" or "src/app/page.tsx". */
  name: string
  /** Quiet, after the name, like what a skill is for. */
  detail: string
  /** Another name by which it is found too, like the one with which a task was made. */
  also?: string | undefined
  /** What goes into the message after the sign instead of the name, like the number of a task. */
  word?: string
  /** Its heading in the list, over the first row of each group. */
  group?: string
  /** What goes into the message as a chip with its id, instead of as words, and how the chip is called there. */
  ref?: Reference
  chip?: string
  /** The provider of an account, for its tile. */
  family?: Family
  /** Nothing new may start on it now. `detail` says why. */
  closed?: boolean
  /** All of it, under the pointer. */
  title?: string
}

/** What tells two rows apart: things of the same name by their ids. */
export const rowKey = ({ kind, name, ref }: Suggestion) =>
  ref ? `${kind}:${ref.id}:${ref.projectId ?? ''}` : `${kind}:${name}`

/** At most this many rows are shown. More words find the others. */
export const MOST_ROWS = 50

/** Commands that Vecdo does itself, not the agent. */
export const OWN_COMMANDS: Suggestion[] = [
  { kind: 'command', name: 'model', detail: 'Choose the account, the model and the effort' },
  { kind: 'command', name: 'mcp', detail: 'The MCP servers that agents can use' },
]

/** With names that have spaces, at most this many letters after "@" are looked at. */
const LONGEST_NAME = 80

/**
 * The word being typed at the cursor, when it starts with "/" or "@" at the start of the message or after a space. A
 * path like /Users/me is no command. `spaces`: what "@" offers can have spaces in its name, so the words after it on the
 * same line belong to it, up to the next chip.
 */
export function typedAt(text: string, cursor: number, spaces = false): Typed | null {
  const word = wordAt(text, cursor)
  if (word || !spaces) return word
  const before = text.slice(Math.max(0, cursor - LONGEST_NAME), cursor)
  const line = before.slice(Math.max(before.lastIndexOf('\n'), before.lastIndexOf(PLACE)) + 1)
  const at = [...line.matchAll(/(?<!\S)@(?=\S)/g)].at(-1)?.index
  if (at === undefined) return null
  const start = cursor - line.length + at
  // The line may be cut in the middle of a word.
  if (start > 0 && !/[\s\uFFFC]/.test(text.charAt(start - 1))) return null
  let end = cursor
  while (end < text.length && !/\s/.test(text.charAt(end)) && text.charAt(end) !== PLACE) end++
  return { sign: '@', start, end, words: text.slice(start + 1, cursor) }
}

function wordAt(text: string, cursor: number): Typed | null {
  let start = cursor
  while (start > 0 && !/\s/.test(text.charAt(start - 1))) start--
  const sign = text.charAt(start)
  if (sign !== '/' && sign !== '@') return null
  const words = text.slice(start + 1, cursor)
  if (sign === '/' && words.includes('/')) return null
  let end = cursor
  while (end < text.length && !/\s/.test(text.charAt(end))) end++
  return { sign, start, end, words }
}

/** The message with a row in the place of the typed word, and where the cursor goes. A folder goes on with its files. */
export function inserted(text: string, typed: Typed, row: Suggestion): { text: string; cursor: number } {
  const word = `${typed.sign}${row.word ?? row.name}${row.kind === 'folder' ? '/' : ''}`
  const after = text.slice(typed.end)
  const space = row.kind === 'folder' || after.startsWith(' ') ? '' : ' '
  return { text: text.slice(0, typed.start) + word + space + after, cursor: typed.start + word.length + space.length }
}

/** What a row that is picked puts in as a chip, with a space after it. `null`: it goes in as words. */
export function chipParts(text: string, typed: Typed, { ref, name, chip }: Suggestion): Part[] | null {
  if (!ref) return null
  return [{ k: 'ref', ref, name: chip ?? name }, ...(/^\s/.test(text.slice(typed.end)) ? [] : [' '])]
}

/** Letters to compare: those of Burmese can be written in more than one way. */
const plain = (text: string) => text.normalize('NFC').trim().toLowerCase()

/**
 * The rows that fit what is typed, whose names can have spaces: those that start with the words first, then those that
 * have them, then those of which every word starts one, also of the detail, like the provider of an account.
 */
export function fitting(rows: Suggestion[], typed: string): Suggestion[] {
  const wanted = plain(typed)
  if (!wanted) return rows
  const words = wanted.split(/\s+/)
  const score = ({ name, also = '', detail, chip }: Suggestion) => {
    const own = plain(chip ?? name)
    if (own.startsWith(wanted)) return 0
    if (own.includes(wanted)) return 1
    const all = plain(`${name} ${also} ${detail}`).split(/[\s()/\\·]+/)
    return words.every((word) => all.some((one) => one.startsWith(word))) ? 2 : null
  }
  return rows
    .flatMap((row) => {
      const at = score(row)
      return at === null ? [] : [{ row, at }]
    })
    .toSorted((a, b) => a.at - b.at)
    .map(({ row }) => row)
}

/** How well a name fits the words, lower is better, `null` when it does not. */
function fit(name: string, detail: string, words: string): number | null {
  const lower = name.toLowerCase()
  if (!words) return 0
  if (lower.startsWith(words)) return 0
  if (lower.includes(words)) return 1
  if (detail.toLowerCase().includes(words)) return 2
  return null
}

const best = (rows: Suggestion[], words: string) =>
  rows
    .flatMap((row) => {
      const score = fit(row.name, row.detail, words)
      return score === null ? [] : [{ row, score }]
    })
    .sort((a, b) => a.score - b.score)
    .map(({ row }) => row)

/** Vecdo's own commands that fit, of those that a composer has. */
export const commandRows = (words: string, names: string[]): Suggestion[] =>
  best(
    OWN_COMMANDS.filter(({ name }) => names.includes(name)),
    words.trim().toLowerCase(),
  )

/** The rows for "/": Vecdo's own commands, then the skills that are on, those whose name starts with the words first. */
export function slashRows(skills: Pick<Skill, 'name' | 'description'>[], words: string): Suggestion[] {
  const wanted = words.trim().toLowerCase()
  const fromSkills = skills.map(({ name, description }) => ({ kind: 'skill' as const, name, detail: description }))
  return [...best(OWN_COMMANDS, wanted), ...best(fromSkills, wanted)].slice(0, MOST_ROWS)
}

/** The rows for "@": the MCP servers, then the files and folders that the engine found. */
export function atRows(servers: string[], found: FoundPath[], words: string): Suggestion[] {
  const wanted = words.trim().toLowerCase()
  const tools = servers.map((name) => ({ kind: 'tool' as const, name, detail: 'Its tools' }))
  const paths = found.map(({ path, kind }) => ({ kind, name: path, detail: '' }))
  // A path is typed: only files and folders then.
  return [...(/[\\/]/.test(wanted) ? [] : best(tools, wanted)), ...paths].slice(0, MOST_ROWS)
}
