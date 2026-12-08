import { beforeEach, expect, test } from 'vitest'
import { readDraft, saveDraft } from '../src/renderer/composer/drafts.ts'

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
