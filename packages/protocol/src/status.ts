// Where a task stands, at the end of every final answer of an agent: a block that clients draw as a checklist with a
// colour for each kind, as the owner chose on 2026-12-09 (option 1 of the artifact "status-checklist"). The agent sorts
// each point itself, in the user's language, so nothing reads its words to guess which kind a point is.

/**
 * The part of the block in which the agent names what it hands over, like the files it made and the pull request: these
 * are no points, see delivered.ts.
 */
export const DELIVER = 'deliver'

/** The language of the fenced block that holds the status. */
export const STATUS_FENCE = 'vecdo-status'

/** The kinds of points, in the order they are shown. */
export const STATUS_KINDS = ['done', 'running', 'left', 'decide', 'know', 'other'] as const
export type StatusKind = (typeof STATUS_KINDS)[number]

/** What a kind is called when the agent gave it no title of its own. */
export const STATUS_TITLES: Record<StatusKind, string> = {
  done: 'Done',
  running: 'Still running',
  left: 'Left',
  decide: 'Your decision',
  know: 'Good to know',
  other: 'Other',
}

export interface StatusSection {
  kind: StatusKind
  /** In the user's language, as the agent wrote it. */
  title: string
  items: string[]
}

/**
 * The status of a block, in the order of the kinds, without the kinds that have nothing. `null` when it is no status,
 * like a block that is still being written.
 */
export function readStatus(json: string): StatusSection[] | null {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const all = data as Record<string, unknown>
  // A block that only names what is handed over is a status too, with no points.
  if (!STATUS_KINDS.some((kind) => kind in all) && !(DELIVER in all)) return null
  return STATUS_KINDS.flatMap((kind) => {
    const section = all[kind]
    // A list alone is fine too, with the title of the kind.
    const given = Array.isArray(section) ? { items: section } : section
    if (typeof given !== 'object' || given === null) return []
    const { title, items } = given as { title?: unknown; items?: unknown }
    const points = (Array.isArray(items) ? items : [])
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean)
    if (points.length === 0) return []
    return [
      { kind, title: typeof title === 'string' && title.trim() ? title.trim() : STATUS_TITLES[kind], items: points },
    ]
  })
}

/**
 * Where the status block of an answer is: from `start`, the beginning of its fence, to `end`, after its closing fence,
 * which is `null` while the block is still being written. `status` is what it says once it is whole, `null` when it
 * cannot be read. `null` for an answer without one.
 */
export function findStatus(text: string): { start: number; end: number | null; status: StatusSection[] | null } | null {
  const open = new RegExp(`(^|\\n)\`\`\`${STATUS_FENCE}[^\\n]*\\n`).exec(text)
  if (!open) return null
  const start = open.index + (open[1] ?? '').length
  const body = open.index + open[0].length
  const close = /(^|\n)```[ \t]*(\n|$)/.exec(text.slice(body))
  if (!close) return { start, end: null, status: null }
  const end = body + close.index + close[0].length
  return { start, end, status: readStatus(text.slice(body, body + close.index)) }
}

/**
 * How much of text that is still streaming can be shown now: not a status block before it is whole, nor a last line
 * that may still become its fence, like three backticks and "vec".
 */
export function shownSoFar(text: string): number {
  const found = findStatus(text)
  if (found) return found.start
  const lineStart = text.lastIndexOf('\n') + 1
  const last = text.slice(lineStart)
  return last.length > 0 && `\`\`\`${STATUS_FENCE}`.startsWith(last) ? lineStart : text.length
}
