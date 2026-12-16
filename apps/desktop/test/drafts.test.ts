import { beforeEach, expect, test } from 'vitest'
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
