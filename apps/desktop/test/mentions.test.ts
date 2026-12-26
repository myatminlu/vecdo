import { expect, test } from 'vitest'
import { atRows, inserted, OWN_COMMANDS, slashRows, typedAt } from '../src/renderer/composer/mentions.ts'

test('"/" and "@" count at the start of the message or after a space, a path or an address does not', () => {
  expect(typedAt('/rev', 4)).toEqual({ sign: '/', start: 0, end: 4, words: 'rev' })
  expect(typedAt('look at @src/ap please', 15)).toEqual({ sign: '@', start: 8, end: 15, words: 'src/ap' })
  // The word goes on after the cursor, so that all of it is replaced.
  expect(typedAt('fix @pag now', 7)).toEqual({ sign: '@', start: 4, end: 8, words: 'pa' })
  expect(typedAt('/', 1)).toEqual({ sign: '/', start: 0, end: 1, words: '' })
  expect(typedAt('in /Users/me', 12)).toBeNull()
  expect(typedAt('mail me@example.com', 19)).toBeNull()
  expect(typedAt('plain words', 5)).toBeNull()
  expect(typedAt('line one\n@rea', 13)).toEqual({ sign: '@', start: 9, end: 13, words: 'rea' })
})

test('a row takes the place of the typed word; a folder goes on with its files', () => {
  const typed = typedAt('fix @pag now', 7)
  if (!typed) throw new Error('A word was expected')
  expect(inserted('fix @pag now', typed, { kind: 'file', name: 'src/page.tsx', detail: '' })).toEqual({
    text: 'fix @src/page.tsx now',
    cursor: 17,
  })
  const at = typedAt('@sr', 3)
  if (!at) throw new Error('A word was expected')
  expect(inserted('@sr', at, { kind: 'folder', name: 'src', detail: '' })).toEqual({ text: '@src/', cursor: 5 })
  expect(inserted('@sr', at, { kind: 'tool', name: 'figma', detail: '' })).toEqual({ text: '@figma ', cursor: 7 })
})

test('"/" has the own commands, then the skills, those whose name starts with the words first', () => {
  const skills = [
    { name: 'code-review', description: 'Reviews a change' },
    { name: 'review', description: 'Reviews the code' },
    { name: 'deploy', description: 'Ships it' },
  ]
  expect(slashRows(skills, '').map(({ name }) => name)).toEqual([
    ...OWN_COMMANDS.map(({ name }) => name),
    'code-review',
    'review',
    'deploy',
  ])
  expect(slashRows(skills, 'rev').map(({ name }) => name)).toEqual(['review', 'code-review'])
  expect(slashRows(skills, 'ships').map(({ name }) => name)).toEqual(['deploy']) // by what it is for
  expect(slashRows(skills, 'mo').map(({ kind, name }) => [kind, name])).toEqual([['command', 'model']])
})

test('"@" has the MCP servers, then the files and folders, and only those once a path is typed', () => {
  const found = [
    { path: 'figma-export', kind: 'folder' as const },
    { path: 'src/figma.ts', kind: 'file' as const },
  ]
  expect(atRows(['figma', 'linear'], found, 'fig').map(({ kind, name }) => [kind, name])).toEqual([
    ['tool', 'figma'],
    ['folder', 'figma-export'],
    ['file', 'src/figma.ts'],
  ])
  expect(atRows(['figma'], found, 'src/fig').map(({ name }) => name)).toEqual(['figma-export', 'src/figma.ts'])
  expect(atRows(['src\\figma'], found, 'src\\fig').map(({ kind }) => kind)).not.toContain('tool')
})
