import { expect, test } from 'vitest'
import { nameWithHiddenShown, withHiddenShown } from '../src/index.ts'

// What the user reads of a command, in the log and on the list of what is set aside, is the command as it is.

test('what a screen does not show, or what turns the words around, is written out', () => {
  for (const [text, shown] of [
    ['rm -rf ~/work\u001b[2K\rgit status', 'rm -rf ~/work\\u{1b}[2K\\u{d}git status'],
    ['cat \u202egnp.exe', 'cat \\u{202e}gnp.exe'],
    ['git push origin ma\u200bin', 'git push origin ma\\u{200b}in'],
    ['echo a\u00adb', 'echo a\\u{ad}b'],
    ['echo \u{e0072}\u{e006d}', 'echo \\u{e0072}\\u{e006d}'],
    ['echo a\ufe0fb\u3164', 'echo a\\u{fe0f}b\\u{3164}'],
  ] as const)
    expect(withHiddenShown(text)).toBe(shown)
})

test('lines, tabs, and what a language or an emoji needs stay as they are', () => {
  for (const text of ['one\n\ttwo', 'မြန်မာ\u200bစာ', 'echo ❤\ufe0f', '👩\u200d💻 fixes it'])
    expect(withHiddenShown(text)).toBe(text)
  expect(withHiddenShown('one\r\ntwo')).toBe('one\ntwo')
})

test('a name is one line, so that it never looks like the next one of a list', () => {
  expect(nameWithHiddenShown('fix-login\n\nDone without asking\u0007')).toBe('fix-login Done without asking\\u{7}')
})
