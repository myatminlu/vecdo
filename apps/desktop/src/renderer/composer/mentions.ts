import type { FoundPath, Skill } from '@vecdo/protocol'

// "/" and "@" in a message, like in Claude Code and Codex: "/" for Vecdo's own commands and the skills, "@" for the MCP
// servers and the files and folders of the task. No React here, so that tests can check it.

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
  kind: 'command' | 'skill' | 'tool' | 'file' | 'folder' | 'task'
  /** Like "review" or "src/app/page.tsx". */
  name: string
  /** Quiet, after the name, like what a skill is for. */
  detail: string
  /** What goes into the message after the sign instead of the name, like the number of a task. */
  word?: string
}

/** At most this many rows are shown. More words find the others. */
export const MOST_ROWS = 50

/** Commands that Vecdo does itself, not the agent. */
export const OWN_COMMANDS: Suggestion[] = [
  { kind: 'command', name: 'model', detail: 'Choose the account, the model and the effort' },
  { kind: 'command', name: 'mcp', detail: 'The MCP servers that agents can use' },
]

/**
 * The word being typed at the cursor, when it starts with "/" or "@" at the start of the message or after a space. A
 * path like /Users/me is no command.
 */
export function typedAt(text: string, cursor: number): Typed | null {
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
  return [...(wanted.includes('/') ? [] : best(tools, wanted)), ...paths].slice(0, MOST_ROWS)
}
