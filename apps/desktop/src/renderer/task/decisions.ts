import { type Decision, PERMISSION } from '@vecdo/protocol'
import { withoutFolder } from './transcript.ts'

// How a decision of the engine is drawn, without React, so that tests can check it.

/** How long an allowed command stays allowed: the scopes of the engine, as the design names them. */
export const SCOPES = [
  { label: 'Just once', answer: PERMISSION.once },
  { label: 'For this task', answer: PERMISSION.forTask },
  { label: 'Always in this project', answer: PERMISSION.always },
] as const

/** How much of a long command a permission shows at first. The rest opens with "Show all". */
const START_LINES = 6
const START_CHARS = 600

/**
 * The command of a permission, without the folder of the task. A long one, like a heredoc with the text of a pull
 * request, starts with its first lines.
 */
export function commandOf(detail: string, folder: string | null) {
  const text = withoutFolder(detail, folder)
  const lines = text.split('\n')
  const start = lines.slice(0, START_LINES).join('\n').slice(0, START_CHARS)
  return { text, lines: lines.length, start: `${start}…`, cut: start.length < text.length }
}

/** What the footer of a permission says, before anything has happened. */
export const NOTHING_YET: Partial<Record<Decision['category'], string>> = {
  push: 'Nothing has been pushed yet.',
  publish: 'Nothing has been published yet.',
  deploy: 'Nothing has been deployed yet.',
  secret: 'Nothing has been read yet.',
  tool: 'The tool has not been used yet.',
}

/**
 * How long it lasts at first: "Always in this project" when the engine suggests it, because the user has allowed the
 * same a few times, else once.
 */
export function startingScope(decision: Decision): string {
  const always = decision.options.find((option) => option.label === PERMISSION.always)
  return always?.recommended ? PERMISSION.always : PERMISSION.once
}

/** Answers besides how long it lasts, like "Trust notes" for a tool of an MCP server that says it only reads. */
export function otherAnswers(decision: Decision): Decision['options'] {
  const known = new Set<string>([...SCOPES.map(({ answer }) => answer), PERMISSION.no])
  return decision.options.filter((option) => !known.has(option.label))
}

/** What the footer says: what "Always in this project" will allow, while it is chosen. */
export function scopeNote(decision: Decision, scope: string): string | null {
  if (scope !== PERMISSION.always) return null
  return decision.options.find((option) => option.label === PERMISSION.always)?.description ?? null
}

/**
 * Which look of the design a decision has. A permission that may last longer has "How long it lasts". One that can lose
 * data is asked every time, so it never offers more than once, also when the engine would.
 */
export function lookOf(decision: Decision): 'question' | 'spend' | 'scoped' | 'once' {
  if (decision.category === 'question') return 'question'
  if (decision.category === 'spend') return 'spend'
  return decision.options.some((option) => option.label === PERMISSION.always) ? 'scoped' : 'once'
}
