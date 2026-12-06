import { expect, test } from 'vitest'
import type { KeyPress } from '../src/renderer/panel/tools.ts'
import { repositoryName } from '../src/renderer/shell/plan.ts'
import { keysOf, shortcutOf } from '../src/renderer/shell/shortcuts.ts'

const press = (key: string, code: string, fields: Partial<KeyPress> = {}): KeyPress => ({
  ...{ key, code, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
  ...fields,
})

test('the keys of the app, with ⌘ on a Mac and Ctrl elsewhere, also with a Burmese keyboard', () => {
  expect(shortcutOf(press('n', 'KeyN'), true)).toBe('new')
  expect(shortcutOf(press('n', 'KeyN'), false)).toBeNull()
  expect(shortcutOf(press('n', 'KeyN', { metaKey: false, ctrlKey: true }), false)).toBe('new')
  expect(shortcutOf(press('ည', 'KeyN'), true)).toBe('new') // by the place of the key
  expect(shortcutOf(press('k', 'KeyK'), true)).toBe('search')
  expect(shortcutOf(press('i', 'KeyI'), true)).toBe('decisions')
  expect(shortcutOf(press(',', 'Comma'), true)).toBe('settings')
  expect(shortcutOf(press('b', 'KeyB'), true)).toBe('sidebar')
  expect(shortcutOf(press('l', 'KeyL'), true)).toBe('focus')
  expect(shortcutOf(press('.', 'Period'), true)).toBe('stop')
  expect(shortcutOf(press('3', 'Digit3'), true)).toEqual({ tab: 3 })
  expect(shortcutOf(press('{', 'BracketLeft', { shiftKey: true }), true)).toBe('previousTab')
  expect(shortcutOf(press('}', 'BracketRight', { shiftKey: true }), true)).toBe('nextTab')
  // The panel has ⇧⌘D, and Option is not ours.
  expect(shortcutOf(press('d', 'KeyD', { shiftKey: true }), true)).toBeNull()
  expect(shortcutOf(press('n', 'KeyN', { altKey: true }), true)).toBeNull()
  expect(shortcutOf(press('n', 'KeyN', { metaKey: false }), true)).toBeNull()
  expect(keysOf('⇧⌘[ and ⇧⌘]', false)).toBe('Ctrl+Shift+[ and Ctrl+Shift+]')
  expect(keysOf('⌘K', true)).toBe('⌘K')
})

test('the folder of a clone is named after the repository', () => {
  expect(repositoryName('https://github.com/me/shop.git')).toBe('shop')
  expect(repositoryName('git@github.com:me/shop.git')).toBe('shop')
  expect(repositoryName('https://github.com/me/shop/')).toBe('shop')
  expect(repositoryName('')).toBe('')
})
