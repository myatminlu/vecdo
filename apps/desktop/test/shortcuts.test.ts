import { expect, test } from 'vitest'
import type { KeyPress } from '../src/renderer/panel/tools.ts'
import { githubRows, movedTabs, repositoryName } from '../src/renderer/shell/plan.ts'
import { keysOf, shortcutOf, taskKeyOf } from '../src/renderer/shell/shortcuts.ts'

const press = (key: string, code: string, fields: Partial<KeyPress> = {}): KeyPress => ({
  ...{ key, code, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
  ...fields,
})

test('the keys of the app, with ⌘ on a Mac and Ctrl elsewhere, also with a Burmese keyboard', () => {
  expect(shortcutOf(press('n', 'KeyN'), true)).toBe('new')
  expect(shortcutOf(press('n', 'KeyN'), false)).toBeNull()
  expect(shortcutOf(press('n', 'KeyN', { metaKey: false, ctrlKey: true }), false)).toBe('new')
  expect(shortcutOf(press('ည', 'KeyN'), true)).toBe('new') // by the place of the key
  // In a chat ⌘N opens a tab beside it; ⇧⌘N always shows the screen New conversation.
  expect(shortcutOf(press('N', 'KeyN', { shiftKey: true }), true)).toBe('newScreen')
  expect(shortcutOf(press('ည', 'KeyN', { shiftKey: true }), true)).toBe('newScreen')
  expect(shortcutOf(press('N', 'KeyN', { shiftKey: true, metaKey: false, ctrlKey: true }), false)).toBe('newScreen')
  expect(shortcutOf(press('k', 'KeyK'), true)).toBe('search')
  expect(shortcutOf(press('i', 'KeyI'), true)).toBe('decisions')
  expect(shortcutOf(press(',', 'Comma'), true)).toBe('settings')
  expect(shortcutOf(press('b', 'KeyB'), true)).toBe('sidebar')
  expect(shortcutOf(press('l', 'KeyL'), true)).toBe('focus')
  expect(shortcutOf(press('.', 'Period'), true)).toBe('stop')
  expect(shortcutOf(press('ArrowDown', 'ArrowDown'), true)).toBe('latest')
  expect(shortcutOf(press('ArrowDown', 'ArrowDown', { metaKey: false, ctrlKey: true }), false)).toBe('latest')
  expect(shortcutOf(press('3', 'Digit3'), true)).toEqual({ tab: 3 })
  expect(shortcutOf(press('{', 'BracketLeft', { shiftKey: true }), true)).toBe('previousTab')
  expect(shortcutOf(press('}', 'BracketRight', { shiftKey: true }), true)).toBe('nextTab')
  // ⇧⌘Return puts the panel over the whole window and back, Ctrl+Shift+Enter elsewhere; Return alone is the composer's.
  expect(shortcutOf(press('Enter', 'Enter', { shiftKey: true }), true)).toBe('whole')
  expect(shortcutOf(press('Enter', 'NumpadEnter', { shiftKey: true }), true)).toBe('whole')
  expect(shortcutOf(press('Enter', 'Enter', { shiftKey: true, metaKey: false, ctrlKey: true }), false)).toBe('whole')
  expect(shortcutOf(press('Enter', 'Enter'), true)).toBeNull()
  expect(shortcutOf(press('Enter', 'Enter', { shiftKey: true, metaKey: false }), true)).toBeNull()
  // Files and pictures, and a folder, into the message.
  expect(shortcutOf(press('u', 'KeyU'), true)).toBe('files')
  expect(shortcutOf(press('U', 'KeyU', { shiftKey: true }), true)).toBe('folder')
  expect(shortcutOf(press('က', 'KeyU'), true)).toBe('files')
  expect(shortcutOf(press('u', 'KeyU', { metaKey: false, ctrlKey: true }), false)).toBe('files')
  // ⇧⌘M writes down what the user says and ⇧⌘L talks; ⌘M alone puts the window away, as the menu does.
  expect(shortcutOf(press('m', 'KeyM', { shiftKey: true }), true)).toBe('dictate')
  expect(shortcutOf(press('မ', 'KeyM', { shiftKey: true, metaKey: false, ctrlKey: true }), false)).toBe('dictate')
  expect(shortcutOf(press('l', 'KeyL', { shiftKey: true }), true)).toBe('talk')
  expect(shortcutOf(press('m', 'KeyM'), true)).toBeNull()
  // The panel has ⇧⌘D, and Option is not ours.
  expect(shortcutOf(press('d', 'KeyD', { shiftKey: true }), true)).toBeNull()
  expect(shortcutOf(press('n', 'KeyN', { altKey: true }), true)).toBeNull()
  expect(shortcutOf(press('n', 'KeyN', { metaKey: false }), true)).toBeNull()
  expect(keysOf('⇧⌘[ and ⇧⌘]', false)).toBe('Ctrl+Shift+[ and Ctrl+Shift+]')
  expect(keysOf('⌘K', true)).toBe('⌘K')
})

test('⌘L writes, also after opening a folded card; ⌘. only stops; ⌘↓ in words stays in the words', () => {
  const now = { running: false, folded: false, inWords: false }
  expect(taskKeyOf('focus', now)).toBe('write')
  expect(taskKeyOf('focus', { ...now, folded: true })).toBe('open and write')
  expect(taskKeyOf('stop', { ...now, running: true, folded: true })).toBe('stop')
  expect(taskKeyOf('stop', { ...now, folded: true })).toBeNull()
  expect(taskKeyOf('latest', now)).toBe('latest')
  expect(taskKeyOf('latest', { ...now, inWords: true })).toBeNull()
  expect(taskKeyOf('search', now)).toBeNull()
  expect(taskKeyOf(null, { ...now, folded: true })).toBeNull()
})

test('the folder of a clone is named after the repository', () => {
  expect(repositoryName('https://github.com/me/shop.git')).toBe('shop')
  expect(repositoryName('git@github.com:me/shop.git')).toBe('shop')
  expect(repositoryName('https://github.com/me/shop/')).toBe('shop')
  expect(repositoryName('')).toBe('')
})

test('the repositories of the GitHub account are found by any words of their name or description', () => {
  const now = Date.UTC(2026, 11, 8)
  const repo = (name: string, description: string | null, days: number, secret = false) => ({
    name,
    description,
    private: secret,
    pushedAt: now - days * 86_400_000,
    url: `https://github.com/${name}.git`,
  })
  const repos = [
    repo('me/shop', 'The web app of the shop', 1, true),
    repo('me/shop-api', null, 3),
    repo('team/docs', null, 20),
  ]
  expect(githubRows(repos, '', now).map((row) => [row.name, row.detail])).toEqual([
    ['me/shop', 'Private · 1d'],
    ['me/shop-api', '3d'],
    ['team/docs', '3w'],
  ])
  expect(githubRows(repos, 'SHOP', now).map((row) => row.name)).toEqual(['me/shop', 'me/shop-api'])
  expect(githubRows(repos, 'web shop', now).map((row) => row.name)).toEqual(['me/shop'])
  expect(githubRows(repos, 'nothing', now)).toEqual([])
})

test('dragging the tabs of one project keeps the tabs of the others where they are', () => {
  const tabs = ['a1', 'b1', 'a2', 'b2', 'a3']
  expect(movedTabs(tabs, ['a3', 'a1', 'a2'])).toEqual(['a3', 'b1', 'a1', 'b2', 'a2'])
  expect(movedTabs(tabs, ['b2', 'b1'])).toEqual(['a1', 'b2', 'a2', 'b1', 'a3'])
})

test('⌘/ opens all the keyboard shortcuts, and "Hold ⌘" is "Hold Ctrl" outside a Mac', () => {
  expect(shortcutOf(press('/', 'Slash'), true)).toBe('shortcuts')
  expect(keysOf('Hold ⌘', false)).toBe('Hold Ctrl')
  expect(keysOf('⇧⌘D', false)).toBe('Ctrl+Shift+D')
  expect(keysOf('⌘1', true)).toBe('⌘1')
  expect(keysOf('⌘Click or ⌘Return', false)).toBe('Ctrl+Click or Ctrl+Return')
  expect(keysOf('⇧Click, or ⇧↑ and ⇧↓', false)).toBe('Shift+Click, or Shift+↑ and Shift+↓')
})
