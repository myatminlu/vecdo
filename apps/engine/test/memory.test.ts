import {
  clampFact,
  extractLearnedFacts,
  formatDailyLog,
  formatMemory,
  MEMORY_DAILY_INDEX_MAX,
  MEMORY_TITLE,
  memoryDayOfName,
  mergeMemory,
  parseMemory,
  pinMemoryFact,
  removePinnedFact,
  stripSourceTags,
  unpinMemoryFact,
  utf8Bytes,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'

test('extractLearnedFacts handles [pin], ## Pinned, dedupe tags, sentence clamping, and pinning upgrades', () => {
  const longA = `${'A'.repeat(420)}. ${'B'.repeat(420)}.`
  const longB = 'word '.repeat(220).trim()
  const raw = [
    '# Learned',
    '- Normal fact about Docker. (one, 2026-12-10)',
    '  Continuation line.',
    '- [pin] Critical rule about migrations (two, 2026-12-11) (one, 2026-12-10)',
    '- Normal fact about Docker. Continuation line.',
    '## Pinned',
    '- Never drop production volume.',
    '- [pin] Normal fact about Docker. Continuation line.',
    '## Other',
    `- ${longA}`,
    `- ${longB}`,
  ].join('\n')

  const facts = extractLearnedFacts(raw)
  expect(facts.map(({ text, pinned }) => [text.slice(0, 45).trimEnd(), pinned])).toEqual([
    ['Normal fact about Docker. Continuation line.', true], // upgraded to pinned when repeated under ## Pinned
    ['Critical rule about migrations', true],
    ['Never drop production volume.', true],
    ['A'.repeat(45), false],
    ['word word word word word word word word word', false],
  ])
  expect(stripSourceTags('Hello (foo, 2026-12-01) (bar, 2026-12-02)')).toBe('Hello')
  // Sentence boundary preferred over mid-sentence chop when punctuation sits in upper half
  const clampedSentence = clampFact(longA, 800)
  expect(clampedSentence).toBe(`${'A'.repeat(420)}.…`)
  // Word boundary fallback when no sentence boundary
  const clampedWords = clampFact(longB, 800)
  expect(clampedWords.length).toBeLessThanOrEqual(800)
  expect(clampedWords.endsWith(' word…')).toBe(true)
  expect(memoryDayOfName('memory/2026-12-15.md')).toBe('2026-12-15')
  expect(memoryDayOfName('memory/../rules.md')).toBeNull()
})

test('parseMemory and formatMemory preserve legacy bullets, custom sections, continuations, and daily notes', () => {
  const legacy = `${MEMORY_TITLE}\n\n- Old fact one\n  with second line\n- [pin] Keep postgres port 5432\n`
  const parsedLegacy = parseMemory(legacy)
  expect(parsedLegacy.pinned).toEqual(['Keep postgres port 5432'])
  expect(parsedLegacy.facts).toEqual(['Old fact one\n  with second line'])

  const structured = [
    MEMORY_TITLE,
    '',
    '## Pinned',
    'Core note prose',
    '- Critical rule',
    '',
    '## Key Facts',
    '- Normal fact',
    '',
    '## Architecture',
    'Custom backend diagram notes.',
    '',
    '## Daily Notes',
    '- `memory/2026-12-14.md` (3 entries)',
  ].join('\n')
  const parsed = parseMemory(structured)
  expect(parsed.pinnedNotes).toEqual(['Core note prose'])
  expect(parsed.pinned).toEqual(['Critical rule'])
  expect(parsed.facts).toEqual(['Normal fact'])
  expect(parsed.custom).toEqual([{ heading: 'Architecture', body: 'Custom backend diagram notes.' }])
  expect(parsed.dailyNotes).toEqual(['- `memory/2026-12-14.md` (3 entries)'])

  // Omitting dailyIndex preserves ## Daily Notes verbatim (used by UI Pin/Unpin edits)
  const formattedPreserved = formatMemory(parsed)
  expect(formattedPreserved).toContain('## Architecture\nCustom backend diagram notes.')
  expect(formattedPreserved).toContain('## Daily Notes\n- `memory/2026-12-14.md` (3 entries)')

  // pin/unpin/remove helpers mutate ## Pinned without corrupting other sections
  const withPin = pinMemoryFact(formattedPreserved, 'Normal fact')
  expect(parseMemory(withPin).pinned).toEqual(['Critical rule', 'Normal fact'])
  expect(parseMemory(withPin).facts).toEqual([])
  const unpinned = unpinMemoryFact(withPin, 0)
  expect(parseMemory(unpinned).pinned).toEqual(['Normal fact'])
  expect(parseMemory(unpinned).facts).toEqual(['Critical rule'])
  const removed = removePinnedFact(unpinned, 0)
  expect(parseMemory(removed).pinned).toEqual([])
})

test('mergeMemory archives oldest unpinned Key Facts into their dated daily logs and caps Daily Notes at 30', () => {
  const existingFacts = Array.from(
    { length: 12 },
    (_, n) => `- Old fact ${n} ${'y'.repeat(180)} (old-ws, 2026-12-0${(n % 8) + 1})`,
  )
  const raw = [
    MEMORY_TITLE,
    '',
    '## Pinned',
    '- Never touch prod DB (init, 2026-12-01)',
    '',
    '## Key Facts',
    ...existingFacts,
  ].join('\n')

  const merged = mergeMemory({
    raw,
    learned: [
      { text: 'New critical constraint', pinned: true },
      { text: 'New normal fact about vite build', pinned: false },
    ],
    workspace: 'feat',
    day: '2026-12-15',
    dailySummaries: [],
    maxBytes: 1_500,
  })

  expect(merged.isFull).toBe(false)
  expect(merged.memoryChanged).toBe(true)
  expect(merged.archivedCount).toBeGreaterThan(0)
  expect(utf8Bytes(merged.memoryText)).toBeLessThanOrEqual(1_500)
  const after = parseMemory(merged.memoryText)
  expect(after.pinned).toEqual(['Never touch prod DB (init, 2026-12-01)', 'New critical constraint (feat, 2026-12-15)'])
  // Archived oldest facts go to their original dates
  expect(merged.dailyAppends.get('2026-12-01')?.some((line) => line.includes('Old fact 0'))).toBe(true)
  expect(merged.dailyAppends.get('2026-12-15')).toEqual([
    '- [pin] New critical constraint (feat, 2026-12-15)',
    '- New normal fact about vite build (feat, 2026-12-15)',
  ])

  // Daily Notes cap at MEMORY_DAILY_INDEX_MAX
  const manyDays = Array.from({ length: 35 }, (_, i) => ({
    day: `2026-11-${String(i + 1).padStart(2, '0')}`,
    entries: 2,
  }))
  const indexed = formatMemory(after, manyDays)
  expect(indexed).toContain(`and ${35 - MEMORY_DAILY_INDEX_MAX} older daily logs in \`memory/\``)
})

test('mergeMemory preserves oversized pinned/custom prose and still writes new facts to daily logs when full', () => {
  const bigRaw = `${'x'.repeat(29_990)}\n`
  const merged = mergeMemory({
    raw: bigRaw,
    learned: [{ text: 'Fresh fact saved to daily log', pinned: false }],
    workspace: 'task',
    day: '2026-12-15',
    dailySummaries: [],
  })
  expect(merged.isFull).toBe(true)
  expect(merged.memoryChanged).toBe(false)
  expect(merged.memoryText).toBe(bigRaw)
  expect(merged.facts).toEqual(['Fresh fact saved to daily log'])
  expect(merged.dailyAppends.get('2026-12-15')).toEqual(['- Fresh fact saved to daily log (task, 2026-12-15)'])

  const formatted = formatDailyLog('2026-12-15', '', merged.dailyAppends.get('2026-12-15') ?? [])
  expect(formatted.text).toBe('# Memory — 2026-12-15\n- Fresh fact saved to daily log (task, 2026-12-15)\n')
  const duplicate = formatDailyLog('2026-12-15', formatted.text, [
    '- Fresh fact saved to daily log (other, 2026-12-15)',
  ])
  expect(duplicate.added).toEqual([])
  expect(duplicate.text).toBe(formatted.text)
})
