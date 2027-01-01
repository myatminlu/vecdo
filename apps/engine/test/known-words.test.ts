import { expect, test } from 'vitest'
import { madeOf } from '../src/known-words.ts'
import { setOf } from '../src/letters.ts'

// A short text as the words of a list, or nothing at all (known-words.ts).

const known = new Set([...setOf('13 ကို ကိုလည်း merge merged လုပ်ပါ လိုက်ပါ . ,'), ' '])

test('a text is read from its first letter to its last by the words of the list, the longest first', () => {
  expect(madeOf('13 merge', known)).toEqual(['13', ' ', 'merge'])
  expect(madeOf('merge 13.', known)).toEqual(['merge', ' ', '13', '.'])
  // Burmese has no gaps between its words, and none before one of another alphabet.
  expect(madeOf('13ကိုလည်း mergeလုပ်ပါ', known)).toEqual(['13', 'ကိုလည်း', ' ', 'merge', 'လုပ်ပါ'])
  expect(madeOf('', known)).toEqual([])
})

test('the letters of a word may stand in either order that people type them in', () => {
  const puts = new Set([...setOf('main ထဲ ထည့် လိုက်ပါ'), ' '])
  const words = ['main', ' ', 'ထဲ', 'ထည့်', 'လိုက်ပါ']
  // Of the two marks of "့်" a keyboard for Burmese writes the other one first.
  const typed = 'main ထဲထည့်လိုက်ပါ'.replaceAll('\u1037\u103a', '\u103a\u1037')
  expect(typed).not.toBe('main ထဲထည့်လိုက်ပါ')
  for (const text of ['main ထဲထည့်လိုက်ပါ', typed]) expect(madeOf(text, puts)).toEqual(words)
})

test('with anything else in it, wherever that stands, nobody can tell what it says', () => {
  for (const text of [
    '13 merge?',
    '13 merge မလုပ်ပါ',
    'no 13 merge',
    '13 merge now',
    '13\nmerge',
    'x13 merge',
    '13x merge',
    '113 merge',
    '131 merge',
    'remerge 13',
    'merge13',
    '13 mergeလုပ်',
    '13 merge\u200b',
  ])
    expect(madeOf(text, known), text).toBeNull()
  expect(madeOf(`merge${' '.repeat(400)}`, known)).toBeNull()
  expect(madeOf('merge', new Set())).toBeNull()
})

test('one word is taken only where the rest can be read too', () => {
  const words = new Set(['ab', 'a', 'bc', 'c'])
  // By letters without gaps, as in Burmese: "ab" first leaves "c", which is known as well.
  expect(madeOf('က', words)).toBeNull()
  const burmese = new Set(['ကခ', 'က', 'ခဂ'])
  expect(madeOf('ကခဂ', burmese)).toEqual(['က', 'ခဂ'])
})
