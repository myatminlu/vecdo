import { expect, test } from 'vitest'
import { isNamed } from '../src/named-folders.ts'

// Whether the user named a folder themselves (named-folders.ts): as itself, and not as a part of a longer path, of an
// address or of a word. Nothing here looks at the disk, so all of it runs everywhere, for either kind of path.

const unix = (path: string, words: string, home = '/Users/me') =>
  isNamed(path, { words, folders: [] }, { home, windows: false })
const windows = (path: string, words: string) =>
  isNamed(path, { words, folders: [] }, { home: 'C:\\Users\\Me', windows: true })

test('a path is named where it stands as itself, in the ways that people write it', () => {
  for (const words of [
    '/work/shop',
    '/work/shop/',
    'add /work/shop.',
    'add /work/shop, please',
    'Is it /work/shop?',
    '/work/shop ကို ထည့်ပေး',
    '/work/shopကို ထည့်ပေး',
    '/work/shop။ ပြီးရင် ပြောပါ',
    'ဒီဟာ (/work/shop)ကို ထည့်',
    '"/work/shop/" ကို ထည့်',
    '"/work/shop"ကို ထည့်',
    'ဖိုင်တွဲ"/work/shop"ကို ထည့်',
    '“/work/shop”, please',
    '`/work/shop`',
    '**`/work/shop`**',
    '[/work/shop]',
    'both /work/shop,/work/api',
    '/work/a /work/shop /work/b',
    '/work/shop https://example.com/a',
    'first line\n/work/shop\nlast line',
    '\u202a/work/shop\u202c',
  ])
    expect(unix('/work/shop', words), words).toBe(true)
})

test('a part of a longer path, of an address or of a word is not named', () => {
  for (const words of [
    '/work/shop-old',
    '/work/shop_old',
    '/work/shop/src',
    '/work/shop.git',
    '/work/shop:old',
    '/work/shop@2',
    '/work/shop,old',
    '/work/shop~',
    '/old/work/shop',
    './work/shop',
    '../work/shop',
    '$HOME/work/shop',
    'https://example.com/work/shop',
    'file:///work/shop',
    'me@host:/work/shop',
    '--path=/work/shop',
    '~/work/shop',
    'work/shop',
    // What a terminal makes one path of.
    '"/work/shop"/src',
    '"/work/shop"-old',
    '"/work/shop".git',
    "'/work/shop''s'",
    '/old"/work/shop"',
    '"/work/shop"\\ old',
    '"/work/shop',
    '"/work/shop"old',
  ])
    expect(unix('/work/shop', words), words).toBe(false)
  // Which of two it is nobody can tell where the path itself ends with a word of Burmese.
  expect(unix('/work/ဆိုင်', '/work/ဆိုင်ကို ထည့်')).toBe(false)
  expect(unix('/work/ဆိုင်', '"/work/ဆိုင်"ကို ထည့်')).toBe(true)
  expect(unix('/work', '/work/ဆိုင် ကို')).toBe(false)
})

test('a space inside a longer path is no end of it: escaped, in quotes, or before a word that goes on', () => {
  for (const words of [
    '/Users/me/My\\ Projects/shop',
    '/Users/me/My\\ Projects',
    '"/Users/me/My Projects/shop"',
    "'/Users/me/My Projects'",
    '“/Users/me/My Projects”',
    '/Users/me/My Projects/shop',
    '/Users/me/My  Projects/shop',
    '~/My\\ Projects',
    '~/My Projects/shop',
  ])
    expect(unix('/Users/me/My', words), words).toBe(false)
  for (const words of [
    '"/Users/me/My Projects/shop/"',
    '~/My\\ Projects/shop',
    '/Users/me/My Projects/shop',
    "'~/My Projects/shop'",
  ])
    expect(unix('/Users/me/My Projects/shop', words), words).toBe(true)
  expect(unix('/work/a (1)', '/work/a\\ \\(1\\)')).toBe(true)
  expect(unix('/work/a', '/work/a\\(1\\)')).toBe(false)
  expect(unix("/work/it's", "'/work/it'\\''s'")).toBe(true)
  expect(unix('/work/it', "'/work/it'\\''s'")).toBe(false)
  expect(unix('/work/a&b#c', '/work/a\\&b\\#c')).toBe(true)
})

test('a long message is read at once, whatever stands in it', () => {
  const began = performance.now()
  for (const sign of ['.', ' ', '"', "'", '\\', '/', '~/', ',', 'a:', '/work/shop.', '/work/shop '])
    expect(unix('/work/shop', `/work/shop${sign.repeat(20_000)}x`), sign).toBe(sign === ' ' || sign === '/work/shop ')
  expect(performance.now() - began).toBeLessThan(5_000)
})

test('the home folder is ~, and no other one', () => {
  expect(unix('/Users/me/shop', '~/shop')).toBe(true)
  expect(unix('/Users/me/shop', '~me/shop')).toBe(false)
  expect(unix('/Users/me/shop', '\\~/shop')).toBe(false)
  expect(unix('/Users/meow/a', '~/ow/a and ~ow/a')).toBe(false)
  // A root is no folder of anyone, and neither is the home folder with this name alone.
  expect(unix('/', 'a / b')).toBe(false)
  expect(unix('/Users/me', '~ is my home')).toBe(false)
})

test('letters that are written in two ways are the same, and capitals only on Windows', () => {
  expect(unix('/work/caf\u00e9', '/work/cafe\u0301')).toBe(true)
  expect(unix('/work/cafe', '/work/cafe\u0301')).toBe(false)
  expect(unix('/work/Shop', '/work/shop')).toBe(false)
  for (const words of [
    'C:\\Work\\Shop',
    'c:/work/shop',
    '"C:\\Work\\Shop\\"',
    'C:\\Work\\Shop\\ please',
    'C:\\work\\shopကို',
  ])
    expect(windows('C:\\Work\\Shop', words), words).toBe(true)
  for (const words of [
    'C:\\Work\\Shop\\src',
    'C:\\Work\\Shop.old',
    'D:C:\\Work\\Shop',
    '\\\\server\\C:\\Work\\Shop',
    '\\Work\\Shop',
    '"C:\\Work\\Shop"\\src',
  ])
    expect(windows('C:\\Work\\Shop', words), words).toBe(false)
  expect(windows('C:\\Users\\Me\\Shop', '~\\shop')).toBe(true)
  expect(windows('C:\\Users\\Me\\Shop', '~/shop')).toBe(true)
  expect(windows('C:\\Work\\My', 'C:\\Work\\My Projects\\shop')).toBe(false)
  expect(windows('C:\\Work\\My', 'C:\\Work\\My D:\\Other\\shop')).toBe(true)
  expect(windows('C:\\', 'C:\\ is my disk')).toBe(false)
})

test('a folder that they added to the message is named, and nothing in it', () => {
  const added = { words: 'This one', folders: ['/work/shop/'] }
  expect(isNamed('/work/shop', added, { home: '/Users/me', windows: false })).toBe(true)
  expect(isNamed('/work/shop/src', added, { home: '/Users/me', windows: false })).toBe(false)
  expect(isNamed('/work', added, { home: '/Users/me', windows: false })).toBe(false)
})
