import { expect, test } from 'vitest'
import { namesAnyPull, namesPull, standsBesidePulls } from '../src/pull-numbers.ts'

// Which pull requests words name by their numbers (pull-numbers.ts). What is overlooked here is refused before anybody
// reads what the user meant, and what is taken for one that is none only lets somebody read it.

const ALL = [...Array(150).keys()]
const named = (text: string) => ALL.filter((number) => namesPull(text, number))
const beside = (text: string) => ALL.filter((number) => !namesPull(text, number) && standsBesidePulls(text, number))

test('however people write it, each number of a pull request is found', () => {
  // As a keyboard for Burmese writes the two marks of a word between two numbers, and as dictation does.
  const typed = 'PR 68 နှင့် 56 ကို merge'.replace('\u1037\u103a', '\u103a\u1037')
  const dictated = typed.replace('\u103a\u1037', '\u1037\u103a')
  const texts: [string, number[]][] = [
    ['#12', [12]],
    ['PR12 ကို merge', [12]],
    ['pr #12', [12]],
    ['PRs 12, 13 and 14', [12, 13, 14]],
    ['PR 12 နဲ့ 13 ကို', [12, 13]],
    [typed, [56, 68]],
    [dictated, [56, 68]],
    ['PR ၆၈၊ ၅၆', [56, 68]],
    ['pull requests #12 & #13', [12, 13]],
    ['https://github.com/me/shop/pull/12/files', [12]],
    ['[PR #13](https://github.com/me/shop/pull/13)', [13]],
    ['PR နံပါတ် ၃၇ ကို merge လိုက်', [37]],
    ['PR အမှတ် 12', [12]],
    ['PR တွေက 12, 13 နဲ့ 14', [12, 13, 14]],
    ['PR တွေထဲက 12 နဲ့ 13', [12, 13]],
    ['Pull Request No 12', [12]],
    ['pr no.12', [12]],
    ['PR-12', [12]],
    ['PR: 12, 13', [12, 13]],
    ['PR **12** နဲ့ **13**', [12, 13]],
    ['PR 12 ရော 13 ရော', [12, 13]],
    ['PR 12 ကိုရော 13 ကိုပါ merge', [12, 13]],
    ['PR 12 အပြင် 13 ပါ', [12, 13]],
    ['merge PR 12, then 13', [12, 13]],
    ['PR 12 နဲ့ 13 နှစ်ခုလုံး merge လိုက်', [12, 13]],
    ['ပီအာ 12 ကို', [12]],
    // "ခု" is "now" as well.
    ['PR 12 ခုနက ပြောတာ merge', [12]],
    // How many there are says which ones only with what follows.
    ['PR 3 ခုလုံး: 12, 13, 14', [12, 13, 14]],
    // A long one needs no word for it.
    ['100, 101 ကို merge', [100, 101]],
  ]
  for (const [text, numbers] of texts) expect(named(text), text).toEqual(numbers)
})

test('a number of something else is none', () => {
  for (const text of [
    'merge 12',
    '12 နဲ့ 13 ကို merge',
    'sprint 12',
    'april 12',
    'my_pr 12',
    'v0.1.12',
    '0.100',
    '1000',
    'PR 12.5',
    'PR 12:30',
    'PR 12%',
    'PR 3 ခုလုံး merge',
    'PR က 12 ရက်နေ့မှာ',
    'merged the PR 12 days ago',
    'PR ကို မနက် 9 နာရီမှာ merge',
    'https://github.com/me/shop/issues/12',
  ])
    expect([named(text), beside(text)], text).toEqual([[], []])
})

test('a number that stands beside those of pull requests may be one too, or not, and who reads it is told so', () => {
  const texts: [string, number[]][] = [
    ['PR 12 ကို merge ပြီးရင် 13 ကိုလည်း merge', [13]],
    ['PR 12 or 13', [13]],
    ['PR 12 13 14 merge', [13, 14]],
    ['merge PR 12, and look at order 13', [13]],
    // A day, a time, a version, a share or a part of a name is none.
    ['PR 12 ကို 13 ရက်နေ့မှာ 9 နာရီ 30 မိနစ်မှာ merge', []],
    ['PR 12 from 2026-12-31 at 10:30, v0.1.13, 13% of it, item_14, 15th', []],
    // And without a pull request beside it nobody knows what it is.
    ['13 ကို merge', []],
  ]
  for (const [text, numbers] of texts)
    expect([named(text), beside(text)], text).toEqual([
      numbers.length > 0 || text.startsWith('PR') ? [12] : [],
      numbers,
    ])
})

test('a text that is made to take long holds up nothing', () => {
  const before = performance.now()
  for (const text of ['pr '.repeat(50_000), '#'.repeat(200_000), 'pr 12, '.repeat(30_000), '100'.repeat(70_000)]) {
    namesPull(text, 100)
    standsBesidePulls(text, 13)
  }
  expect(performance.now() - before).toBeLessThan(10_000)
})

test('what the words before a number call something else is no pull request', () => {
  const texts = [
    'Merge both, and close issue #45?',
    'Merge both? They fix #45 and #46.',
    'Merge both (closes  #45, #46)?',
  ]
  for (const text of texts) expect(namesAnyPull(text), text).toBe(false)
  for (const text of ['Merge #45?', 'Close issue #3, then merge #45?', 'PR #45 fixes #46'])
    expect(namesAnyPull(text), text).toBe(true)
  // On GitHub nothing else has the number of a pull request, so whoever calls it an issue means that one.
  expect(namesPull('merge issue #45', 45)).toBe(true)
  expect(namesPull('the fix #45 can go in', 45)).toBe(true)
  for (const text of ["merge PR's 12 and 13", 'merge PRs 12 and 13'])
    expect([named(text), beside(text)], text).toEqual([[12, 13], []])
})
