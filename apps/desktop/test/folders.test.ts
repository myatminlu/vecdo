import { expect, test } from 'vitest'
import { folderSummary } from '../src/renderer/composer/attachments.ts'

test('a folder of a message says how many files it holds and how big they are', () => {
  expect(folderSummary({ files: 14, bytes: 3_355_443, more: false })).toBe('14 files · 3.2 MB')
  expect(folderSummary({ files: 1, bytes: 300, more: false })).toBe('1 file · 1 KB')
  expect(folderSummary({ files: 20_000, bytes: 900 * 1024, more: true })).toBe('20000+ files · 900 KB')
  expect(folderSummary({ files: 9, bytes: 2 * 1024 ** 3, more: false })).toBe('9 files · 2.0 GB')
  // A file that stays where it is, like a folder, has only its size to say.
  expect(folderSummary({ file: true, files: 1, bytes: 300, more: false })).toBe('300 B')
})
