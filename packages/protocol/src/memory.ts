import { z } from 'zod'

/** Maximum UTF-8 byte budget for the active summary `memory.md` loaded on every turn. */
export const MEMORY_BYTES = 30_000
/** Maximum character length preserved for a single learned fact before clean clamping. */
export const MEMORY_FACT_LENGTH = 800
/** Maximum number of newest daily log entries indexed inside `memory.md` (`## Daily Notes`). */
export const MEMORY_DAILY_INDEX_MAX = 30
/** Default title line for a project's `memory.md`. */
export const MEMORY_TITLE = '# What tasks learned about this project'

/** Strict `YYYY-MM-DD` date pattern for daily memory filenames. */
export const DAILY_DAY_RE = /^\d{4}-\d{2}-\d{2}$/
/** Virtual context file name pattern for editing a daily memory log (`memory/YYYY-MM-DD.md`). */
export const DAILY_MEMORY_NAME_RE = /^memory\/(\d{4}-\d{2}-\d{2})\.md$/

/** Trailing `(workspace, YYYY-MM-DD)` attribution tags appended by Vecdo when archiving facts. */
const TRAILING_SOURCE_RE = /(?:\s+\([^()\n]+,\s*\d{4}-\d{2}-\d{2}\))+$/
/** Last `(workspace, YYYY-MM-DD)` attribution tag, capturing its date when archiving into daily logs. */
const LAST_SOURCE_DATE_RE = /\([^()\n]+,\s*(\d{4}-\d{2}-\d{2})\)\s*$/

/** Summary metadata for one daily project memory log (`memory/YYYY-MM-DD.md`). */
export const MemoryDay = z.object({
  day: z.string(),
  entries: z.int().nonnegative(),
  bytes: z.int().nonnegative(),
})
export type MemoryDay = z.infer<typeof MemoryDay>

/** A fact extracted from `.context/task/learned.md`. */
export interface LearnedFact {
  text: string
  pinned: boolean
}

/** Structured representation of a project's `.context/project/memory.md`. */
export interface ParsedMemory {
  preamble: string
  pinned: string[]
  pinnedNotes: string[]
  facts: string[]
  dailyNotes: string[]
  custom: { heading: string; body: string }[]
}

const encoder = new TextEncoder()

/** UTF-8 byte length using standard Web APIs. */
export const utf8Bytes = (text: string): number => encoder.encode(text).length

/** Validates a strict `YYYY-MM-DD` daily log name without path traversal characters. */
export const isMemoryDay = (day: string): boolean => DAILY_DAY_RE.test(day)

/** Extracts the `YYYY-MM-DD` date from a virtual context name `memory/YYYY-MM-DD.md`, or `null`. */
export const memoryDayOfName = (name: string): string | null => DAILY_MEMORY_NAME_RE.exec(name)?.[1] ?? null

/** Removes one or more trailing `(workspace, YYYY-MM-DD)` tags from a bullet line. */
export const stripSourceTags = (text: string): string => text.trim().replace(TRAILING_SOURCE_RE, '').trim()

/** Canonical deduplication key for a fact line regardless of bullet marker, `[pin]`, or `(workspace, day)` tag. */
export function factKey(line: string): string {
  const withoutBullet = line
    .trim()
    .replace(/^\s*[-*]\s+/, '')
    .trim()
  const withoutPin = withoutBullet.replace(/^\[pin\]\s*/i, '')
  const core = stripSourceTags(withoutPin)
  return core
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[.။!?;:]+$/, '')
}

/**
 * Clamps a fact at `max` characters, preferring the last sentence or word boundary in the upper half so facts are not
 * cut mid-word.
 */
export function clampFact(text: string, max = MEMORY_FACT_LENGTH): string {
  if (text.length <= max) return text
  const head = text.slice(0, max - 1)
  const minCut = Math.floor(max / 2)
  let sentenceCut = -1
  for (const mark of ['. ', '။ ', '! ', '? ']) {
    const idx = head.lastIndexOf(mark)
    if (idx >= minCut && idx + 1 > sentenceCut) sentenceCut = idx + 1
  }
  if (sentenceCut > 0) return `${head.slice(0, sentenceCut).trimEnd()}…`
  const burmeseEnd = head.lastIndexOf('။')
  if (burmeseEnd >= minCut) return `${head.slice(0, burmeseEnd + 1)}…`
  const spaceCut = head.lastIndexOf(' ')
  if (spaceCut >= minCut) return `${head.slice(0, spaceCut).trimEnd()}…`
  return `${head}…`
}

/**
 * Parses `.context/task/learned.md` into cleaned, deduplicated facts, tracking both `## Pinned` headings and inline
 * `[pin]` prefixes.
 */
export function extractLearnedFacts(text: string): LearnedFact[] {
  const entries: { parts: string[]; pinned: boolean }[] = []
  let sectionPinned = false
  let current: { parts: string[]; pinned: boolean } | null = null

  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('#')) {
      if (/^##\s+pinned\b/i.test(trimmed)) sectionPinned = true
      else if (/^##\s+/.test(trimmed)) sectionPinned = false
      current = null
      continue
    }
    const isBullet = /^\s*[-*]\s+/.test(line)
    if (isBullet || current === null) {
      let body = isBullet ? line.replace(/^\s*[-*]\s+/, '').trim() : trimmed
      let inlinePinned = false
      if (/^\[pin\]\s*/i.test(body)) {
        inlinePinned = true
        body = body.replace(/^\[pin\]\s*/i, '').trim()
      }
      body = stripSourceTags(body)
      current = { parts: body ? [body] : [], pinned: sectionPinned || inlinePinned }
      entries.push(current)
    } else {
      const cleanedCont = stripSourceTags(trimmed)
      if (cleanedCont) current.parts.push(cleanedCont)
    }
  }

  const deduped = new Map<string, LearnedFact>()
  for (const entry of entries) {
    let combined = entry.parts.join(' ').replace(/\s+/g, ' ').trim()
    let pinned = entry.pinned
    if (/^\[pin\]\s*/i.test(combined)) {
      pinned = true
      combined = combined.replace(/^\[pin\]\s*/i, '').trim()
    }
    const cleaned = clampFact(stripSourceTags(combined))
    const key = factKey(cleaned)
    if (!cleaned || !key) continue
    const existing = deduped.get(key)
    if (existing) {
      if (pinned) existing.pinned = true
    } else {
      deduped.set(key, { text: cleaned, pinned })
    }
  }
  return [...deduped.values()]
}

type Section =
  | { kind: 'preamble' }
  | { kind: 'pinned' }
  | { kind: 'facts' }
  | { kind: 'daily' }
  | { kind: 'custom'; index: number }

/** Parses structured or legacy flat `memory.md` content without dropping user prose, custom sections, or continuations. */
export function parseMemory(raw: string): ParsedMemory {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.trim()) {
    return { preamble: MEMORY_TITLE, pinned: [], pinnedNotes: [], facts: [], dailyNotes: [], custom: [] }
  }

  const preambleLines: string[] = []
  const pinned: string[] = []
  const pinnedNotes: string[] = []
  const facts: string[] = []
  const dailyNotes: string[] = []
  const customLines: { heading: string; lines: string[] }[] = []

  let section: Section = { kind: 'preamble' }
  const active: { current: { list: string[]; index: number } | null } = { current: null }

  const pushBullet = (list: string[], rawBody: string) => {
    const body = rawBody.trimEnd()
    if (!body.trim()) {
      active.current = null
      return
    }
    list.push(body)
    active.current = { list, index: list.length - 1 }
  }

  for (const line of normalized.split('\n')) {
    const h2 = /^##\s+(.+?)\s*$/.exec(line)
    if (h2) {
      active.current = null
      const heading = h2[1] ?? ''
      if (/^pinned\b/i.test(heading)) section = { kind: 'pinned' }
      else if (/^key\s+facts\b/i.test(heading)) section = { kind: 'facts' }
      else if (/^daily\s+notes\b/i.test(heading)) section = { kind: 'daily' }
      else {
        customLines.push({ heading, lines: [] })
        section = { kind: 'custom', index: customLines.length - 1 }
      }
      continue
    }

    if (section.kind === 'custom') {
      customLines[section.index]?.lines.push(line)
      continue
    }

    if (section.kind === 'daily') {
      if (line.trim()) dailyNotes.push(line.trimEnd())
      continue
    }

    const isBullet = /^\s*[-*]\s+/.test(line)
    if (section.kind === 'preamble') {
      if (!line.trim()) {
        active.current = null
        if (preambleLines.length > 0 && preambleLines.at(-1) !== '') preambleLines.push('')
        continue
      }
      if (line.trimStart().startsWith('#')) {
        active.current = null
        preambleLines.push(line.trimEnd())
        continue
      }
      if (isBullet) {
        const rawItem = line.replace(/^\s*[-*]\s+/, '').trim()
        if (/^\[pin\]\s*/i.test(rawItem)) {
          pushBullet(pinned, rawItem.replace(/^\[pin\]\s*/i, ''))
        } else {
          pushBullet(facts, rawItem)
        }
        continue
      }
      if (active.current !== null) {
        active.current.list[active.current.index] += `\n${line.trimEnd()}`
      } else {
        preambleLines.push(line.trimEnd())
      }
      continue
    }

    if (section.kind === 'pinned') {
      if (!line.trim()) {
        active.current = null
        continue
      }
      if (isBullet) {
        const rawItem = line.replace(/^\s*[-*]\s+/, '').replace(/^\[pin\]\s*/i, '')
        pushBullet(pinned, rawItem)
      } else if (active.current !== null) {
        active.current.list[active.current.index] += `\n${line.trimEnd()}`
      } else {
        pinnedNotes.push(line.trimEnd())
      }
      continue
    }

    // section.kind === 'facts'
    if (!line.trim()) {
      active.current = null
      continue
    }
    if (isBullet) {
      const rawItem = line.replace(/^\s*[-*]\s+/, '')
      if (/^\[pin\]\s*/i.test(rawItem)) {
        pushBullet(pinned, rawItem.replace(/^\[pin\]\s*/i, ''))
      } else {
        pushBullet(facts, rawItem)
      }
    } else if (active.current !== null) {
      active.current.list[active.current.index] += `\n${line.trimEnd()}`
    } else {
      pushBullet(facts, line.trim())
    }
  }

  while (preambleLines.at(-1) === '') preambleLines.pop()
  return {
    preamble: preambleLines.join('\n') || MEMORY_TITLE,
    pinned,
    pinnedNotes,
    facts,
    dailyNotes,
    custom: customLines.map(({ heading, lines }) => ({ heading, body: lines.join('\n').trim() })),
  }
}

/**
 * Formats a `ParsedMemory` back to canonical Markdown. When `dailyIndex` is provided, regenerates `## Daily Notes`;
 * otherwise preserves existing `doc.dailyNotes`.
 */
export function formatMemory(doc: ParsedMemory, dailyIndex?: readonly { day: string; entries: number }[]): string {
  const sections: string[] = [doc.preamble.trimEnd() || MEMORY_TITLE]

  const pinnedLines = [
    ...doc.pinnedNotes.map((line) => line.trimEnd()).filter(Boolean),
    ...doc.pinned.map((item) => `- ${item}`),
  ]
  sections.push(pinnedLines.length > 0 ? `## Pinned\n${pinnedLines.join('\n')}` : '## Pinned')

  const factLines = doc.facts.map((item) => `- ${item}`)
  sections.push(factLines.length > 0 ? `## Key Facts\n${factLines.join('\n')}` : '## Key Facts')

  for (const { heading, body } of doc.custom) {
    const cleanHeading = heading.trim().startsWith('#') ? heading.trim() : `## ${heading.trim()}`
    sections.push(body.trim() ? `${cleanHeading}\n${body.trim()}` : cleanHeading)
  }

  if (dailyIndex !== undefined) {
    if (dailyIndex.length > 0) {
      const sorted = [...dailyIndex].sort((a, b) => b.day.localeCompare(a.day))
      const shown = sorted
        .slice(0, MEMORY_DAILY_INDEX_MAX)
        .map(({ day, entries }) => `- \`memory/${day}.md\` (${entries} ${entries === 1 ? 'entry' : 'entries'})`)
      const extra = sorted.length - shown.length
      if (extra > 0) {
        shown.push(`- … and ${extra} older daily ${extra === 1 ? 'log' : 'logs'} in \`memory/\``)
      }
      sections.push(`## Daily Notes\n${shown.join('\n')}`)
    }
  } else if (doc.dailyNotes.length > 0) {
    sections.push(`## Daily Notes\n${doc.dailyNotes.join('\n')}`)
  }

  return `${sections.join('\n\n')}\n`
}

/** Counts top-level bullet entries in a daily memory log (`memory/YYYY-MM-DD.md`). */
export function countDailyEntries(raw: string): number {
  let count = 0
  for (const line of raw.split('\n')) {
    if (/^\s*[-*]\s+\S/.test(line)) count++
  }
  return count
}

/**
 * Appends unique bullet `lines` into an existing daily memory file (`memory/YYYY-MM-DD.md`), adding `# Memory — <day>`
 * when starting a fresh file.
 */
export function formatDailyLog(
  day: string,
  existingRaw: string,
  lines: readonly string[],
): { text: string; added: string[] } {
  const existingKeys = new Set<string>()
  for (const line of existingRaw.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*[-*]\s+/.test(line)) {
      const key = factKey(line)
      if (key) existingKeys.add(key)
    }
  }

  const added: string[] = []
  for (const rawLine of lines) {
    const clean = rawLine.trim()
    if (!clean) continue
    const bullet = /^\s*[-*]\s+/.test(clean) ? clean : `- ${clean}`
    const key = factKey(bullet)
    if (!key || existingKeys.has(key)) continue
    existingKeys.add(key)
    added.push(bullet)
  }

  if (added.length === 0) return { text: existingRaw, added: [] }
  const base = existingRaw.trim() ? existingRaw.trimEnd() : `# Memory — ${day}`
  return { text: `${base}\n${added.join('\n')}\n`, added }
}

/**
 * Takes the facts that a task learned out of a memory file, for when the task goes to another project: the bullet lines
 * whose last attribution tag names it, with the day of each. `text`: the file without them.
 */
export function takeFactsOf(
  raw: string,
  workspace: string,
): { text: string; facts: (LearnedFact & { day: string })[] } {
  const facts: (LearnedFact & { day: string })[] = []
  let pinned = false
  const kept = raw.split('\n').filter((line) => {
    const heading = /^##\s+(.*)$/.exec(line.trim())
    if (heading) pinned = /^pinned\b/i.test(heading[1] ?? '')
    const tag = /^\s*[-*]\s+(.*\S)\s+\(([^()\n]+),\s*(\d{4}-\d{2}-\d{2})\)\s*$/.exec(line)
    if (!tag?.[1] || tag[2] !== workspace || !tag[3]) return true
    const text = stripSourceTags(tag[1].replace(/^\[pin\]\s*/i, ''))
    if (!text) return true
    facts.push({ text, pinned, day: tag[3] })
    return false
  })
  return { text: kept.join('\n'), facts }
}

/** Pins a fact into `## Pinned` (removing any matching unpinned duplicate from `## Key Facts`). */
export function pinMemoryFact(raw: string, fact: string): string {
  const cleaned = clampFact(
    stripSourceTags(
      fact
        .replace(/^\[pin\]\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim(),
    ),
  )
  const key = factKey(cleaned)
  if (!cleaned || !key) return raw
  const doc = parseMemory(raw)
  doc.facts = doc.facts.filter((item) => factKey(item) !== key)
  if (!doc.pinned.some((item) => factKey(item) === key)) {
    doc.pinned.push(cleaned)
  }
  return formatMemory(doc)
}

/** Moves the pinned fact at `index` from `## Pinned` back down to `## Key Facts`. */
export function unpinMemoryFact(raw: string, index: number): string {
  const doc = parseMemory(raw)
  if (index < 0 || index >= doc.pinned.length) return raw
  const [moved] = doc.pinned.splice(index, 1)
  if (moved !== undefined) {
    const key = factKey(moved)
    if (key && !doc.facts.some((item) => factKey(item) === key)) doc.facts.push(moved)
  }
  return formatMemory(doc)
}

/** Deletes the pinned fact at `index` from `## Pinned`. */
export function removePinnedFact(raw: string, index: number): string {
  const doc = parseMemory(raw)
  if (index < 0 || index >= doc.pinned.length) return raw
  doc.pinned.splice(index, 1)
  return formatMemory(doc)
}

export interface MergeMemoryResult {
  facts: string[]
  memoryText: string
  memoryChanged: boolean
  dailyAppends: Map<string, string[]>
  archivedCount: number
  isFull: boolean
}

/**
 * Merges newly extracted facts from `.context/task/learned.md` into the 3-layer memory structure: always writing new
 * facts to today's unlimited daily log while keeping active `memory.md` under `maxBytes` by rolling oldest unpinned
 * Key Facts out into their respective daily logs without ever dropping `## Pinned` or user prose.
 */
export function mergeMemory({
  raw,
  learned,
  workspace,
  day,
  dailySummaries,
  maxBytes = MEMORY_BYTES,
}: {
  raw: string
  learned: readonly LearnedFact[]
  workspace: string
  day: string
  dailySummaries: readonly { day: string; entries: number }[]
  maxBytes?: number
}): MergeMemoryResult {
  const doc = parseMemory(raw)
  const knownPinned = new Set(doc.pinned.map(factKey).filter(Boolean))
  const dailyAppends = new Map<string, string[]>()
  const pushDaily = (targetDay: string, line: string) => {
    const bucket = dailyAppends.get(targetDay)
    if (bucket) bucket.push(line)
    else dailyAppends.set(targetDay, [line])
  }

  const reportedFacts: string[] = []
  const newlyAddedUnpinnedKeys = new Set<string>()
  let changed = false

  for (const item of learned) {
    const clean = clampFact(stripSourceTags(item.text.replace(/\s+/g, ' ').trim()))
    const key = factKey(clean)
    if (!clean || !key) continue
    if (knownPinned.has(key)) continue

    const existingIdx = doc.facts.findIndex((existing) => factKey(existing) === key)
    if (existingIdx !== -1) {
      if (item.pinned) {
        doc.facts.splice(existingIdx, 1)
        const entry = `${clean} (${workspace}, ${day})`
        doc.pinned.push(entry)
        knownPinned.add(key)
        pushDaily(day, `- [pin] ${entry}`)
        reportedFacts.push(clean)
        changed = true
      }
      continue
    }

    const entry = `${clean} (${workspace}, ${day})`
    if (item.pinned) {
      doc.pinned.push(entry)
      knownPinned.add(key)
      pushDaily(day, `- [pin] ${entry}`)
    } else {
      doc.facts.push(entry)
      newlyAddedUnpinnedKeys.add(key)
      pushDaily(day, `- ${entry}`)
    }
    reportedFacts.push(clean)
    changed = true
  }

  if (!changed) {
    return {
      facts: [],
      memoryText: raw,
      memoryChanged: false,
      dailyAppends,
      archivedCount: 0,
      isFull: false,
    }
  }

  const summaryMap = new Map<string, number>()
  for (const summary of dailySummaries) summaryMap.set(summary.day, summary.entries)
  for (const [d, lines] of dailyAppends) summaryMap.set(d, (summaryMap.get(d) ?? 0) + lines.length)
  const nextSummaries = () => [...summaryMap.entries()].map(([d, entries]) => ({ day: d, entries }))

  let archivedCount = 0
  while (utf8Bytes(formatMemory(doc, nextSummaries())) > maxBytes && doc.facts.length > 0) {
    const oldest = doc.facts.shift()
    if (!oldest) break
    const oldestKey = factKey(oldest)
    if (newlyAddedUnpinnedKeys.has(oldestKey)) continue
    const archiveDay = LAST_SOURCE_DATE_RE.exec(oldest)?.[1] ?? day
    pushDaily(archiveDay, `- ${oldest}`)
    summaryMap.set(archiveDay, (summaryMap.get(archiveDay) ?? 0) + 1)
    archivedCount++
  }

  const rendered = formatMemory(doc, nextSummaries())
  const noRoomForKeyFacts = newlyAddedUnpinnedKeys.size > 0 && doc.facts.length === 0
  if (utf8Bytes(rendered) > maxBytes) {
    return {
      facts: reportedFacts,
      memoryText: raw,
      memoryChanged: false,
      dailyAppends,
      archivedCount,
      isFull: true,
    }
  }

  return {
    facts: reportedFacts,
    memoryText: rendered,
    memoryChanged: true,
    dailyAppends,
    archivedCount,
    isFull: noRoomForKeyFacts,
  }
}
