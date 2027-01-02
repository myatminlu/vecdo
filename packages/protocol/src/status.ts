// Where a task stands, at the end of every final answer of an agent: a block that clients draw as a checklist with a
// colour for each kind, as the owner chose on 2026-12-09 (option 1 of the artifact "status-checklist"). The agent sorts
// each point itself, in the user's language, so nothing reads its words to guess which kind a point is. Which points of
// `decide` really ask the user something is in asks.ts.

/**
 * The part of the block in which the agent names what it hands over, like the files it made and the pull request: these
 * are no points, see delivered.ts.
 */
export const DELIVER = 'deliver'

/** The part in which it names the documents that its work left behind, which are no points either: see docs.ts. */
export const DOCS = 'docs'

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
  /**
   * For what the user decides: what each point offers besides its words, by its place among `items`, when the agent
   * wrote a point as an object. `null` for a point of words alone.
   */
  points?: (StatusPoint | null)[]
}

/**
 * What a point that the user decides offers: the choices, the one the agent recommends, and an MCP server that the user
 * only needs to sign in to, which Vecdo can start itself. `waits`: the agent cannot go on before the user has done it
 * outside Vecdo, like allowed a dialog of the system, so there are no choices. `theirs`: the user said that they want to
 * see or choose this themselves, so nothing goes on with what the agent recommends, however long it takes. An agent can
 * only make a question wait with it. `pull`: all that it asks is whether this pull request goes in, like "#12" or
 * "me/shop#12", so that it waits for nobody any more once GitHub says that this one was merged or closed.
 */
export interface StatusPoint {
  options: string[]
  recommended: string | null
  signIn: string | null
  waits?: true
  theirs?: true
  pull?: string
}

/** A pull request as an agent names it in a field of its own: its number, also behind its repository. `null`: none. */
function pullOf(value: unknown): string | null {
  const said = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  const sign = said.lastIndexOf('#')
  const digits = said.slice(sign + 1)
  const number = Number(digits)
  const isNumber = Number.isSafeInteger(number) && number > 0 && String(number) === digits
  return isNumber ? `${said.slice(0, Math.max(sign, 0))}#${digits}` : null
}

/** A point as the agent wrote it: words, or an object with them and what it offers. */
function pointOf(item: unknown): { text: string; point: StatusPoint | null } | null {
  if (typeof item === 'string') return item.trim() ? { text: item.trim(), point: null } : null
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
  const { text, options, recommended, signIn, waits, theirs, pull } = item as Record<string, unknown>
  if (typeof text !== 'string' || !text.trim()) return null
  const words = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
  const choices = (Array.isArray(options) ? options : []).map(words).filter((option) => option !== null)
  const point: StatusPoint = {
    ...{ options: choices.slice(0, 6), recommended: words(recommended), signIn: words(signIn) },
    ...(waits === true ? { waits } : {}),
    ...(theirs === true ? { theirs } : {}),
  }
  const which = pullOf(pull)
  if (which !== null) point.pull = which
  const { options: some, ...others } = point
  const offers = some.length > 0 || Object.values(others).some(Boolean)
  return { text: text.trim(), point: offers ? point : null }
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
  if (![...STATUS_KINDS, DELIVER, DOCS].some((part) => part in all)) return null
  return STATUS_KINDS.flatMap((kind) => {
    const section = all[kind]
    // A list alone is fine too, with the title of the kind.
    const given = Array.isArray(section) ? { items: section } : section
    if (typeof given !== 'object' || given === null) return []
    const { title, items } = given as { title?: unknown; items?: unknown }
    // Only what the user decides may have points as objects; elsewhere a point is words.
    const read = (Array.isArray(items) ? items : [])
      .map((item) => (kind === 'decide' || typeof item === 'string' ? pointOf(item) : null))
      .filter((point) => point !== null)
    if (read.length === 0) return []
    const offers = read.some(({ point }) => point !== null)
    return [
      {
        ...{ kind, title: typeof title === 'string' && title.trim() ? title.trim() : STATUS_TITLES[kind] },
        items: read.map(({ text }) => text),
        ...(offers ? { points: read.map(({ point }) => point) } : {}),
      },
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
