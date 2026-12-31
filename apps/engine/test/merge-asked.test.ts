import { expect, test } from 'vitest'
import { agrees, mergesAgreed, mergesAsked, pullsIn, withPull } from '../src/merge-asked.ts'

// Which pull requests they surely agreed to merge, by what they were asked and what they answered (merge-asked.ts): both
// are read word by word to the end, and with anything else in one of them nobody can tell it here.

const ASKED = 'PR #12 ကို main ထဲ merge လုပ်မလား?'
/** What they agreed to with this answer to these questions, by the numbers. */
const agreedTo = (asked: string | string[], typed: string, picks: string[] = [], after?: string) =>
  mergesAgreed({ asked: [asked].flat(), typed, picks, after })?.pulls ?? null

test('a question that only asks whether pull requests are merged says which, in English and in Burmese', () => {
  for (const [text, pulls, branches = []] of [
    ['PR #366 ကို main ထဲ merge လုပ်မလား? CI အားလုံး အောင်ပါပြီ။', [366], ['main']],
    ['PR #367 ကို main ထဲ merge လုပ်မလား', [367], ['main']],
    ['PR #97 ကို dev ထဲ merge လုပ်ပါ', [97], ['dev']],
    ['PR ၁၂ ကို merge လုပ်ပေးရမလား', [12]],
    ['PR #12 ကို merge လုပ်ဖို့ ခွင့်ပြုပါသလား', [12]],
    ['PR #12 ကို main ထဲ ထည့်မလား?', [12], ['main']],
    ['Merge #12?', [12]],
    ['Shall I merge pull request #12 into main now?', [12], ['main']],
    // More than one, where the amount that stands there is theirs.
    ['PR #363 နဲ့ #368 ကို main ထဲ merge လုပ်မလား', [363, 368], ['main']],
    ['PR ၂ ခု (#363, #368) ကို merge လုပ်မလား', [363, 368]],
    ['Merge both PRs (#1 and #2)?', [1, 2]],
    ['Merge PRs #12, #13 and #14?', [12, 13, 14]],
    // A point that asks nothing says what waits for them, and how they would do it.
    ['PR #35 ကို main ထဲ merge လုပ်ဖို့ (GitHub မှာ ကိုယ်တိုင်နှိပ်ရန် ဒါမှမဟုတ် chat ထဲ ကိုယ်တိုင်ရိုက်ရန်)', [35], ['main']],
  ] as [string, number[], string[]?][])
    expect(mergesAsked(text), text).toEqual({ pulls, branches, isMerge: true })
  // A card may only name it, and the answer says the rest.
  expect(mergesAsked('PR #12')).toEqual({ pulls: [12], branches: [], isMerge: false })
})

test('with any other word in it nobody can tell here what a question asks', () => {
  for (const text of [
    // Which of them, or into which branch, is open, or one has no number.
    ...['Merge #12 or #13?', 'Merge #12 into main or dev?', 'Merge the PR and #35?', 'Merge #12-#14?', 'Merge #12–14?'],
    ...['Merge both (#1)?', 'PR ၁၂ ခု merge လုပ်မလား', 'Merge လုပ်မလား?', 'Merge 12?', 'Merge order #12?', '#12?', ''],
    // Something else is asked, or something besides.
    ...['Merge #12 and deploy it?', 'Merge #12? Or wait?', 'PR #12 ကို ပိတ်မလား?', 'PR #12 ကို merge လုပ်ပြီလား?'],
    ...['Has #12 been merged?', 'Merge #12 when it is green?', 'PR #12 ကို merge လုပ်ပြီး deploy လုပ်မလား?'],
    ...['PR #12 ကို merge မလုပ်သေးဘူးလား?', 'Do not merge #12?', 'ခလုတ်ကို အပြာရောင် လုပ်မလား?'],
    // The beginning was left out, and may have named more of them.
    ...['…#12 ကို merge လုပ်မလား?', '… Merge #12?', `${'So it is. '.repeat(500)}Merge #12?`],
    // Whether they do it themselves, or put it into something that is no branch.
    ...['PR #12 ကို ကိုယ်တိုင် merge လုပ်မလား?', 'PR #12 ကို ထည့်မလား?'],
  ])
    expect(mergesAsked(text)?.isMerge ?? false, text).toBe(false)
})

test('a yes, an order to merge, or both agree to what was asked, and nothing else does', () => {
  for (const answer of [
    ...['yes', 'လုပ်ပါ', 'ok, do it', 'ဟုတ်ကဲ့', 'merge', 'Merge it', 'Yes, merge it now.', 'go ahead and merge'],
    ...['merge လုပ်ပါ', 'merge လိုက်ပါ', 'အခု merge လုပ်ပေးပါ။', 'PR ကို merge လုပ်ပါ', 'main ထဲ merge လုပ်ပါ'],
  ])
    expect([agrees(answer) !== null, agreedTo(ASKED, answer)], answer).toEqual([true, [12]])
  for (const answer of [
    ...['no', 'not yet', 'yes?', 'merge လုပ်ပါ?', 'wait', 'yes, but not today', 'merge it after the tests', 'later', ''],
    ...['merge မလုပ်နဲ့ဦး', 'merge မလုပ်ပါနဲ့', 'merge လုပ်မလား', 'merge လုပ်ပြီးပြီ', 'merge လုပ်ပြီး deploy', 'merge #13'],
  ])
    expect([agrees(answer), agreedTo(ASKED, answer)], answer).toEqual([null, null])
})

test('what they agreed to is what stood there, and nothing that it only looks like', () => {
  // What they pick says it itself, or agrees, and what they write beside it may be another thing.
  expect(agreedTo('ဘာလုပ်မလဲ?', '', ['PR #97 ကို dev ထဲ merge လုပ်ပါ'])).toEqual([97])
  expect(agreedTo('Merge #12 and #13?', '', ['Merge #13'])).toEqual([13])
  expect(agreedTo(ASKED, '', ['အခု merge လုပ်ပါ (အကြံပြု)'])).toEqual([12])
  expect(agreedTo(ASKED, 'but wait for me', ['Merge now'])).toBeNull()
  expect(agreedTo(ASKED, '')).toBeNull()
  // A card that only names it is one with an order to merge, and with a yes it may be anything.
  expect(agreedTo('PR #12', 'merge လုပ်ပါ')).toEqual([12])
  expect(agreedTo('PR #12', 'yes')).toBeNull()
  // Another branch than the one that was asked about is another thing.
  expect(agreedTo(ASKED, 'dev ထဲ merge လုပ်ပါ')).toBeNull()
  // Of several questions each has to be one, and "both" may be more than was asked.
  expect(agreedTo(['Merge #12?', 'Merge #13?'], 'yes')).toEqual([12, 13])
  expect(agreedTo(['Merge #12?', 'Restart the Mac.'], 'yes')).toBeNull()
  expect(mergesAgreed({ asked: ['Merge #12?'], typed: 'merge both', picks: [] })).toMatchObject({ isAll: true })
  // Nor where an agent wrote something after it, or where nobody asked.
  expect(agreedTo(ASKED, 'yes', [], 'Shall I go on with the page?')).toBeNull()
  expect(agreedTo([], 'yes')).toBeNull()
})

test('the numbers of pull requests in a text are those that something says to be one', () => {
  for (const [text, pulls] of [
    ['PR #35 is green, #36 too.', [35, 36]],
    ['PR 68, 57 and 56', [68, 57, 56]],
    ['PR ၆၈ နဲ့ ၅၆', [68, 56]],
    ['https://github.com/me/shop/pull/35', [35]],
    ['PR ၂ ခု ရှိတယ်', []],
    ['order 12, version 1.2.3, at 12:30 PM, 12% of #12px', []],
  ] as [string, number[]][])
    expect(pullsIn(text), text).toEqual(pulls)
})

test('a question about a merge that names none is about the only pull request of its answer', () => {
  const [green, asks] = ['PR #35 is green now.', 'Merge လုပ်မလား?']
  const of = (all: string[], own = 'yes', asked = [asks]) => withPull({ asked, all }, own)
  expect(of([green, asks])).toEqual([green, asks])
  // Their own words may say what it is about.
  expect(of([green, 'Shall I?'], 'merge it', ['Shall I?'])).toEqual([green, 'Shall I?'])
  // Not where nobody speaks of a merge, or where there are two of them, or the question names one itself.
  expect(of([green, 'Shall I?'], 'yes', ['Shall I?'])).toEqual(['Shall I?'])
  expect(of([green, 'PR #36 is not.', asks])).toEqual([asks])
  expect(of([green, 'Merge #36?'], 'yes', ['Merge #36?'])).toEqual(['Merge #36?'])
})
