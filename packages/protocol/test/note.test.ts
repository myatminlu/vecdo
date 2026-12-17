import { expect, test } from 'vitest'
import { noteOn, withNote } from '../src/index.ts'

test('a note on a choice is read again as it was written, and another answer is none', () => {
  for (const note of ['only the login test', 'first this\nthen that']) {
    expect(noteOn(withNote('Try again', note), 'Try again')).toBe(note)
  }
  expect(noteOn('Try again', 'Try again')).toBe('')
  expect(noteOn('Try again later', 'Try again')).toBeNull()
  expect(noteOn('Please try again — now', 'Try again')).toBeNull()
})
