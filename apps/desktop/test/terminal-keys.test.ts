// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { clipboardKey, isOfShell } from '../src/renderer/panel/terminal-keys.ts'

// The keys of a terminal on Windows, where the app took them: Ctrl+L wrote a message instead of clearing the terminal,
// Ctrl+U asked for a file, and Ctrl+C with words selected stopped the program instead of copying them.

const press = (key: string, more: Partial<KeyboardEventInit> = {}, target: Element = document.body) => {
  const event = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, ...more })
  Object.defineProperty(event, 'target', { value: target })
  return event
}

test('Ctrl with a letter goes to the shell while the terminal has the keys, and to the app elsewhere', () => {
  document.body.innerHTML = '<div class="xterm"><textarea></textarea></div><p></p>'
  const inside = document.querySelector('textarea') as Element
  const outside = document.querySelector('p') as Element
  for (const key of ['l', 'u', 'k', 'n', 'b', 'i']) {
    expect(isOfShell(press(key, {}, inside), false)).toBe(true)
    expect(isOfShell(press(key, {}, outside), false)).toBe(false)
    // A Mac has ⌘ for the app, and Ctrl is the shell's anyway.
    expect(isOfShell(press(key, { ctrlKey: false, metaKey: true }, inside), true)).toBe(false)
  }
  expect(isOfShell(press('ည', { code: 'KeyL' }, inside), false)).toBe(true)
  // Hiding the terminal again, and what no shell takes, stays with the app.
  expect(isOfShell(press('j', {}, inside), false)).toBe(false)
  expect(isOfShell(press('N', { shiftKey: true }, inside), false)).toBe(false)
  expect(isOfShell(press('1', { code: 'Digit1' }, inside), false)).toBe(false)
  expect(isOfShell(press(',', { code: 'Comma' }, inside), false)).toBe(false)
})

test('Ctrl+C copies what is selected in the terminal of Windows, and else stops the program', () => {
  expect(clipboardKey(press('c'), true, 'win32')).toBe('copy')
  expect(clipboardKey(press('c'), false, 'win32')).toBeNull()
  expect(clipboardKey(press('v'), false, 'win32')).toBe('paste')
  expect(clipboardKey(press('C', { shiftKey: true }), true, 'win32')).toBe('copy')
  // Terminals of Linux have these with Shift alone.
  expect(clipboardKey(press('c'), true, 'linux')).toBeNull()
  expect(clipboardKey(press('v'), true, 'linux')).toBeNull()
  expect(clipboardKey(press('V', { shiftKey: true }), true, 'linux')).toBe('paste')
  expect(clipboardKey(press('c'), true, 'darwin')).toBeNull()
  expect(clipboardKey(press('x'), true, 'win32')).toBeNull()
  // The letter counts and not its place, as on Dvorak, where K is on the key of V, but for keys without Latin letters.
  expect(clipboardKey(press('k', { code: 'KeyV' }), true, 'win32')).toBeNull()
  expect(clipboardKey(press('v', { code: 'Period' }), true, 'win32')).toBe('paste')
  expect(clipboardKey(press('ဗ', { code: 'KeyV' }), true, 'win32')).toBe('paste')
})
