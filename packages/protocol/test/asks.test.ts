import { expect, test } from 'vitest'
import { askingPart, asksIn, asksUser, isSettled, readStatus } from '../src/index.ts'

// What an answer asks the user, and what in it is only a note, as the owner asked on 2026-12-26: only a question waits for
// them in the Decision Box. What is worse than a note there is a question that nobody sees.

const answer = (...items: unknown[]) =>
  `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { title: 'သင် ဆုံးဖြတ်ရန်', items } })}\n\`\`\`\n`
const texts = (...items: unknown[]) => asksIn(answer(...items)).map(({ text }) => text)

test('what stood in the Decision Box on 2026-12-26 without a question is a note, and what has choices is a question', () => {
  // A thing to do when there is time, and one that was decided already.
  expect(texts('အလုပ်လုပ်နေတဲ့ task တွေ ပြီးသွားတဲ့အခါ Mac ကို restart ချပြီး 0.1.7 ကို update လုပ်ပေးပါ။')).toEqual([])
  expect(texts('ဒီ task ၈ ခုကို archive လုပ်ပါ (အဖြေမှာ စာရင်း ပါပါတယ်)')).toEqual([])
  expect(texts('Restart the Mac when you have time')).toEqual([])
  const card = { text: 'ကတ် အသစ်ကို ဘယ်နေရာမှာ ထားမလဲ', options: ['အပေါ်', 'အောက်'], recommended: 'အပေါ်' }
  const money = { text: 'Spend up to $10 and read production data', options: ['Yes', 'No'] }
  expect(asksIn(answer(card, 'Archive the old ones', money))).toEqual([
    { ...card, signIn: null },
    { ...money, recommended: null, signIn: null },
  ])
})

test('a question without choices is never taken for a note: by its mark, or as it reads', () => {
  // It really waits: the agent says so, whatever the words are.
  const dialog = { text: 'Allow the dialog of macOS', waits: true }
  expect(asksIn(answer(dialog))).toEqual([{ ...dialog, options: [], recommended: null, signIn: null }])
  expect(texts({ text: 'Sign in to Figma', signIn: 'Figma' })).toEqual(['Sign in to Figma'])
  expect(texts({ text: 'The API first', recommended: 'The API' })).toEqual(['The API first'])
  const asking = [
    ...[
      'Which colour?',
      'Merge PR #12 into dev? It is green.',
      'Is it "ready?"',
      '**Merge it?**',
      '本当に消しますか？',
    ],
    ...['هل ندمجها؟', 'PR #12 ကို merge လုပ်မလား', 'ဘယ်ဟာကို အရင်လုပ်ရမလဲ။ ပြီးမှ ဆက်ပါမယ်။'],
    ...['Merge လုပ်မလား: https://github.com/someone/shop/pull/1', 'ဝယ်မလား (တစ်လ $4)'],
  ]
  for (const text of asking) expect([text, asksUser(text, null)]).toEqual([text, true])
  // No question: a mark in an address or in code, and a syllable inside a word.
  const notes = ['See https://shop.test/list?page=2', 'Run `ls *.ts?` later', 'လားရာကို ပြင်ပြီးပါပြီ', '']
  for (const text of notes) expect([text, asksUser(text, null)]).toEqual([text, false])
})

test('no words of an agent make a note of a question, and a mark that is none marks nothing', () => {
  const calm = 'Just a note, nothing to decide, no question'
  expect(texts({ text: calm, options: ['Yes', 'No'] })).toEqual([calm])
  expect(texts({ text: calm, waits: true })).toEqual([calm])
  // Only the mark itself counts, not what looks like one.
  for (const waits of ['true', 1, false, null]) expect(texts({ text: calm, waits })).toEqual([])
  // Under any other kind it is as the agent sorted it: a point there is words alone.
  expect(asksIn('```vecdo-status\n{"left": [{"text": "Merge it?", "waits": true}, "Merge it?"]}\n```')).toEqual([])
  expect([asksIn(null), asksIn('Done.'), asksIn(answer())]).toEqual([[], [], []])
})

test('the last status of an answer counts, and a section parts into what asks and what is a note, with nothing lost', () => {
  expect(asksIn(`${answer('Which one?')}${answer('Allow it when you can')}`)).toEqual([])
  const runner = { text: 'Which runner', options: ['Vitest', 'Jest'] }
  const [section] = readStatus(JSON.stringify({ decide: ['Restart it later', runner, 'Merge it?'] })) ?? []
  if (!section) throw new Error('No section')
  const [asks, notes] = [askingPart(section, true), askingPart(section, false)]
  const point = { options: ['Vitest', 'Jest'], recommended: null, signIn: null }
  expect(asks).toEqual({
    kind: 'decide',
    title: 'Your decision',
    items: ['Which runner', 'Merge it?'],
    points: [point, null],
  })
  expect(notes).toEqual({ kind: 'decide', title: 'Your decision', items: ['Restart it later'] })
  expect([...(asks?.items ?? []), ...(notes?.items ?? [])].toSorted()).toEqual(section.items.toSorted())
  expect(askingPart({ kind: 'decide', title: 'x', items: ['A note'] }, true)).toBeNull()
})

test('what the engine wrote down as settled is known in a card by its letters: with its choices, and in either of its words', () => {
  const options = [{ label: 'ထည့်မယ်' }, { label: 'မထည့်သေးဘူး' }]
  const thing = { what: 'The fix of the sign-in', point: 'PR #12 ကို main ထဲ ထည့်မလား?', options }
  expect(isSettled(['PR #12 ကို main ထဲ ထည့်မလား? (ထည့်မယ် · မထည့်သေးဘူး)'], thing)).toBe(true)
  expect(isSettled(['pr #12 ကို  MAIN ထဲ ထည့်မလား'], thing)).toBe(true)
  expect(isSettled(['Another one?', 'The fix of the sign-in'], { ...thing, point: null })).toBe(true)
  // Another number, a part of it, and nothing at all.
  expect(isSettled(['PR #13 ကို main ထဲ ထည့်မလား?', 'PR #12', '', '?'], thing)).toBe(false)
  expect(isSettled([], thing)).toBe(false)
  expect(isSettled(['', '…'], { what: '?', options: [] })).toBe(false)
  // The engine writes a long one down cut.
  const long = `${'Merge it, because all is green. '.repeat(20)}And then?`
  expect(isSettled([long.slice(0, 560)], { what: long, options: [] })).toBe(true)
})
