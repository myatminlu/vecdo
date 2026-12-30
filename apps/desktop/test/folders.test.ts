import { expect, test } from 'vitest'
import { folderSummary, placeFacts } from '../src/renderer/composer/attachments.ts'

test('a folder of a message says how many files it holds and how big they are', () => {
  expect(folderSummary({ files: 14, bytes: 3_355_443, more: false })).toBe('14 files · 3.2 MB')
  expect(folderSummary({ files: 1, bytes: 300, more: false })).toBe('1 file · 1 KB')
  expect(folderSummary({ files: 20_000, bytes: 900 * 1024, more: true })).toBe('20000+ files · 900 KB')
  expect(folderSummary({ files: 9, bytes: 2 * 1024 ** 3, more: false })).toBe('9 files · 2.0 GB')
  // A file that stays where it is, like a folder, has only its size to say.
  expect(folderSummary({ file: true, files: 1, bytes: 300, more: false })).toBe('300 B')
})

test('the card of a folder says where it is, and that of a file its size first, which no long name hides', () => {
  const folder = { path: '/Users/me/Designs', name: 'Designs', files: 3, bytes: 4096, more: false, entries: [] }
  expect(placeFacts(folder, '~/Designs')).toBe('~/Designs · 3 files · 4 KB')
  const film = { ...folder, path: '/Users/me/Movies/cut.mov', name: 'cut.mov', files: 1, file: true as const }
  expect(placeFacts(film, '~/Movies/cut.mov')).toBe('4 KB · ~/Movies')
  expect(placeFacts(film, '~/cut.mov')).toBe('4 KB · ~')
  expect(placeFacts(film, '/cut.mov')).toBe('4 KB · /')
  expect(placeFacts(film, 'D:\\Film\\cut.mov')).toBe('4 KB · D:\\Film')
})
