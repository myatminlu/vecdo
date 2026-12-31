import { expect, test } from 'vitest'
import {
  GoesOn,
  goesOnPart,
  goesOnWithAll,
  WaitsWhy,
  WaitsYours,
  WentOn,
  waitsWhyWords,
  wentOnLine,
  wentOnText,
  wentOnWords,
} from '../src/index.ts'

// With what a task went on because nobody had answered it in time: the same words in every client.

const COLOUR = { text: 'Which colour for the button?', answer: 'Blue' }
const FONT = { text: 'Which font?', answer: 'Serif' }
const RELEASE = 'Release version 2 now?'

test('one line says with what a task went on, and that the rest is still the user’s', () => {
  const says = (asks: WentOn['asks'], stays: string[] = []) => wentOnWords({ asks, stays })
  expect(says([COLOUR])).toBe('Which colour for the button? → Blue')
  expect(says([COLOUR], [RELEASE])).toBe('Which colour for the button? → Blue · 1 left to you')
  expect(says([COLOUR, FONT])).toBe('2 questions, as recommended')
  expect(says([COLOUR, FONT], [RELEASE, 'Buy it?'])).toBe('2 questions, as recommended · 2 left to you')

  // Who let it go on is told apart: nobody was there, or they pressed "Go on now".
  const went: WentOn = { asks: [COLOUR], stays: [], minutes: 15 }
  expect(wentOnLine(went)).toBe('Went on without you · Which colour for the button? → Blue')
  expect(wentOnLine({ ...went, pressed: true })).toBe('You let it go on · Which colour for the button? → Blue')
})

test('a task needs nobody only where it goes on with all that it asks', () => {
  const goesOn = { at: 1, turnId: 't', asks: [1, 3] }
  const all = (count: number) => goesOnWithAll({ goesOn, asks: { count, at: 1 } })
  expect([all(2), all(3)]).toEqual([true, false])
  expect(goesOnWithAll({ asks: { count: 1, at: 1 } })).toBe(false)
  expect([goesOnPart(1, 3), goesOnPart(2, 3)]).toEqual(['1 of 3 goes on', '2 of 3 go on'])
})

test('where nothing opens, like in a terminal, all of it stands there', () => {
  const went: WentOn = { asks: [COLOUR, FONT], stays: [RELEASE], minutes: 15 }
  expect(wentOnText(went).split('\n')).toEqual([
    'Went on without you:',
    '  Which colour for the button? → Blue',
    '  Which font? → Serif',
    'Left to you:',
    '  Release version 2 now?',
  ])
  expect(wentOnText({ ...went, stays: [], pressed: true })).not.toContain('Left to you')
})

test('each reason why something waits has words of its own, and one from a newer engine is read as theirs', () => {
  const words = [null, ...WaitsWhy.options].map(waitsWhyWords)
  expect(new Set(words).size).toBe(words.length)
  for (const text of words) expect(text).toMatch(/^Waits for you/)
  const turnId = crypto.randomUUID()
  const read = WaitsYours.parse({
    turnId,
    asks: [
      { ask: 1, why: 'a new one' },
      { ask: 2, why: 'open' },
    ],
  })
  expect(read.asks.map(({ why }) => why)).toEqual(['yours', 'open'])
  expect(WaitsYours.safeParse({ turnId, asks: [] }).success).toBe(false)
})

test('what a newer engine adds is read past, and nothing that goes on is empty', () => {
  const went = { asks: [COLOUR], stays: [], minutes: 15 }
  expect(WentOn.parse({ ...went, pressed: 'by the phone' })).toEqual(went)
  expect(WentOn.safeParse({ ...went, asks: [] }).success).toBe(false)
  const goes = { at: 1, turnId: crypto.randomUUID(), asks: [2] }
  expect(GoesOn.parse(goes)).toEqual(goes)
  expect(GoesOn.safeParse({ ...goes, asks: [] }).success).toBe(false)
  expect(GoesOn.safeParse({ ...goes, asks: [0] }).success).toBe(false)
})
