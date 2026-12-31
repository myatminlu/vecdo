import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readDraft, readPick, saveDraft, savePick } from '../src/renderer/composer/drafts.ts'

beforeEach(() => {
  const kept = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  } as Storage
})

test('the unsent words of each chat are kept until they are sent, the oldest go after a hundred', () => {
  saveDraft('chat:a', 'Fix the login', 1)
  saveDraft('chat:b', 'And the signup', 2)
  expect(readDraft('chat:a')).toBe('Fix the login')
  expect(readDraft('chat:b')).toBe('And the signup')
  saveDraft('chat:a', '') // sent
  expect(readDraft('chat:a')).toBe('')
  for (let n = 0; n < 100; n++) saveDraft(`chat:${n}`, `Draft ${n}`, 10 + n)
  expect(readDraft('chat:b')).toBe('') // the oldest
  expect(readDraft('chat:99')).toBe('Draft 99')
})

test('a very long draft is whole in this window, and only its beginning is in the storage', () => {
  const long = 'ဈေးနှုန်း '.repeat(20_000)
  saveDraft('chat:a', long)
  expect(readDraft('chat:a')).toBe(long)
  expect(JSON.parse(localStorage.getItem('vecdo.drafts') ?? '{}')['chat:a'].text).toBe(long.slice(0, 100_000))
})

test('a choice survives navigation and editing even without words and stays local to the draft', () => {
  const pick = { accountId: 'a', model: 'model', effort: 'high' as const }
  savePick('chat:a', pick)
  savePick('new', { ...pick, accountId: 'b' })
  saveDraft('chat:a', 'unsent')
  expect(readPick('chat:a')).toEqual(pick)
  expect(readPick('chat:b')).toBeNull()
  saveDraft('chat:a', '')
  expect(readPick('chat:a')).toEqual(pick)
  savePick('chat:a', null)
  expect(readPick('chat:a')).toBeNull()
  expect(readPick('new')?.accountId).toBe('b')
})

/** The drafts as a window that just started has them, with a storage that counts how often it is written. */
async function started(before: Record<string, unknown> = {}) {
  vi.resetModules()
  const kept = new Map<string, string>([['vecdo.drafts', JSON.stringify(before)]])
  const counted = { writes: 0, reads: 0, full: false }
  globalThis.localStorage = {
    getItem: (key: string) => {
      counted.reads += 1
      return kept.get(key) ?? null
    },
    setItem: (key: string, value: string) => {
      if (counted.full) throw new Error('QuotaExceededError')
      counted.writes += 1
      kept.set(key, value)
    },
  } as Storage
  const page = { window: new EventTarget(), document: Object.assign(new EventTarget(), { visibilityState: 'visible' }) }
  vi.stubGlobal('window', page.window)
  vi.stubGlobal('document', page.document)
  const drafts = await import('../src/renderer/composer/drafts.ts')
  const inStorage = (key: string): string | undefined => JSON.parse(kept.get('vecdo.drafts') ?? '{}')[key]?.text
  return { ...drafts, ...page, counted, kept, inStorage }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('typing changes the copy in the window at once and writes all drafts only after a pause, not on every key', async () => {
  vi.useFakeTimers()
  const { keepTyped, readDraft, readPick, savePick, counted, inStorage, PAUSE_MS, LONGEST_WAIT_MS } = await started({
    'chat:old': { text: 'An older draft', at: 1 },
  })
  const pick = { accountId: 'a', model: 'model', effort: 'high' as const }
  savePick('new', pick)
  counted.writes = 0
  counted.reads = 0
  let words = ''
  // 30 keys, one every 100 ms: the keys never pause.
  for (const letter of 'Fix the login of the new users') {
    words += letter
    keepTyped('new', words)
    vi.advanceTimersByTime(100)
  }
  // The storage is not read for a key either: all drafts would be copied out of it each time.
  expect(counted.reads).toBe(0)
  // Not thirty times: once a second while the keys go on, the last time with all of it.
  expect(counted.writes).toBe((30 * 100) / LONGEST_WAIT_MS)
  expect(inStorage('new')).toBe('Fix the login of the new users')
  expect(inStorage('chat:old')).toBe('An older draft')
  // The choice of the draft is kept, and nothing is written again when nothing changed.
  expect(readPick('new')).toEqual(pick)
  vi.advanceTimersByTime(60_000)
  expect(counted.writes).toBe(3)
  // One key, then a pause: written after the pause. A composer that opens before, like after another tab, has it.
  keepTyped('new', 'Fix')
  expect(readDraft('new')).toBe('Fix')
  vi.advanceTimersByTime(PAUSE_MS - 1)
  expect(inStorage('new')).toBe('Fix the login of the new users')
  vi.advanceTimersByTime(1)
  expect(inStorage('new')).toBe('Fix')
})

test('nothing typed is lost when the window loses the keys, is hidden or closes right after a key', async () => {
  vi.useFakeTimers()
  const { keepTyped, window, document, inStorage, counted } = await started()
  keepTyped('new', 'a')
  expect(inStorage('new')).toBeUndefined()
  window.dispatchEvent(new Event('blur'))
  expect(inStorage('new')).toBe('a')
  keepTyped('new', 'ab')
  document.visibilityState = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  expect(inStorage('new')).toBe('ab')
  keepTyped('new', 'abc')
  window.dispatchEvent(new Event('pagehide'))
  expect(inStorage('new')).toBe('abc')
  keepTyped('new', 'abcd')
  window.dispatchEvent(new Event('beforeunload'))
  expect(inStorage('new')).toBe('abcd')
  // Becoming visible writes nothing, and neither does losing the keys with nothing new.
  const writes = counted.writes
  document.visibilityState = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('blur'))
  vi.advanceTimersByTime(60_000)
  expect(counted.writes).toBe(writes)
})

test('words written from outside are in the storage at once, with what was typed elsewhere just before', async () => {
  vi.useFakeTimers()
  const { keepTyped, saveDraft, readDraft, inStorage } = await started()
  keepTyped('chat:a', 'typed and not written yet')
  saveDraft('new', 'put back from a task that never started')
  expect(inStorage('new')).toBe('put back from a task that never started')
  expect(inStorage('chat:a')).toBe('typed and not written yet')
  // Sent: the draft is gone at once, also from the storage, and a late timer does not bring it back.
  keepTyped('chat:a', 'typed and not written yet!')
  saveDraft('chat:a', '')
  vi.advanceTimersByTime(60_000)
  expect(readDraft('chat:a')).toBe('')
  expect(inStorage('chat:a')).toBeUndefined()
})

test('what something else wrote to the storage is taken over, but not over what was typed here since', async () => {
  vi.useFakeTimers()
  const { keepTyped, readDraft, kept, inStorage, window, PAUSE_MS } = await started({
    'chat:a': { text: 'old', at: 1 },
  })
  keepTyped('chat:a', 'typed here')
  kept.set(
    'vecdo.drafts',
    JSON.stringify({ 'chat:a': { text: 'theirs', at: 2 }, 'chat:b': { text: 'new there', at: 3 } }),
  )
  expect(readDraft('chat:a')).toBe('typed here')
  expect(readDraft('chat:b')).toBe('new there')
  vi.advanceTimersByTime(PAUSE_MS)
  expect(inStorage('chat:a')).toBe('typed here')
  expect(inStorage('chat:b')).toBe('new there')
  // Written by another window while the keys go on here, with no composer that reads in between: the browser says it,
  // and the next write here keeps theirs.
  keepTyped('chat:a', 'typed here, more')
  const theirs = { 'chat:a': { text: 'theirs', at: 5 }, 'chat:c': { text: 'from the other window', at: 6 } }
  kept.set('vecdo.drafts', JSON.stringify(theirs))
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'vecdo.drafts' }))
  keepTyped('chat:a', 'typed here, more and more')
  vi.advanceTimersByTime(PAUSE_MS)
  expect(inStorage('chat:a')).toBe('typed here, more and more')
  expect(inStorage('chat:c')).toBe('from the other window')
  // With nothing typed here since, theirs counts.
  kept.set('vecdo.drafts', JSON.stringify({ 'chat:a': { text: 'theirs again', at: 4 } }))
  expect(readDraft('chat:a')).toBe('theirs again')
  expect(readDraft('chat:b')).toBe('')
})

test('a full storage loses no words in the window, and the next change writes them', async () => {
  vi.useFakeTimers()
  const { keepTyped, readDraft, inStorage, counted, PAUSE_MS } = await started()
  counted.full = true
  keepTyped('new', 'words')
  vi.advanceTimersByTime(PAUSE_MS)
  expect(readDraft('new')).toBe('words')
  expect(inStorage('new')).toBeUndefined()
  counted.full = false
  keepTyped('chat:a', 'more')
  vi.advanceTimersByTime(PAUSE_MS)
  expect(inStorage('new')).toBe('words')
  expect(inStorage('chat:a')).toBe('more')
})

test('which idea the words are of is kept with them, also when the app ends, and goes with the last of them', async () => {
  const first = await started({
    odd: { text: 'x', at: 1, idea: { into: 5, since: 'then' } },
    'idea:i2': { text: 'From before this was kept', at: 1 },
  })
  for (const key of ['odd', 'idea:i2', 'nothing']) expect(first.readIdea(key)).toEqual({})
  first.changeDraft('idea:new', { text: 'Round', idea: { into: 'i1' } })
  first.changeDraft('idea:i2', { idea: { since: 7 } })
  first.keepTyped('idea:new', 'Round and blue')
  first.flushDrafts()
  const { readDraft, readIdea, saveDraft } = await started(JSON.parse(first.kept.get('vecdo.drafts') ?? '{}'))
  expect([readDraft('idea:new'), readIdea('idea:new')]).toEqual(['Round and blue', { into: 'i1' }])
  expect(readIdea('idea:i2')).toEqual({ since: 7 })
  saveDraft('idea:new', '')
  saveDraft('idea:new', 'Something new')
  expect(readIdea('idea:new')).toEqual({})
})
