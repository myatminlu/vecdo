import type { LeftToYou } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  answeredCount,
  answersMessage,
  choicesOf,
  dotsOf,
  footOf,
  MOST_DOTS,
  nextOpen,
  quietWords,
} from '../src/renderer/task/left.ts'

// What the card of what is left to the user does: one thing at a time, answered in it, and the answers go together.

const thing = (what: string, point: string | null, more = {}) => ({
  ...{ what, why: 'it is yours.', leaning: 'ခဏစောင့်ပါ', reason: 'Rate limit မရှိသေးလို့ပါ။', sure: 72, point },
  options: [
    { label: 'အခု merge လုပ်ပါ', means: 'dev ထဲ ဝင်ပါမယ်။' },
    { label: 'ခဏစောင့်ပါ', means: 'Rate limit အရင်ထည့်ပါမယ်။', leaning: true },
  ],
  ...more,
})
const left: LeftToYou = {
  items: [
    thing('Merge PR #12', 'PR #12 ကို dev ထဲ merge လုပ်မလား'),
    thing('Login ခလုတ်ရဲ့ အရောင်', null),
    thing('GitHub Pro', 'GitHub Pro ဝယ်မလား'),
  ],
  next: 'The task waits for your answers, and the agent goes on with them.',
  decisionId: null,
}

test('the answers go to the agent as one message, in the words the agent used for each thing', () => {
  expect(answersMessage(left, ['ခဏစောင့်ပါ', 'မီးခိုးရောင်', ' အခုမဝယ်ပါနဲ့ '])).toBe(
    ['PR #12 ကို dev ထဲ merge လုပ်မလား — ခဏစောင့်ပါ', 'Login ခလုတ်ရဲ့ အရောင် — မီးခိုးရောင်', 'GitHub Pro ဝယ်မလား — အခုမဝယ်ပါနဲ့'].join(
      '\n',
    ),
  )
  // What has no answer is left out.
  expect(answersMessage(left, [null, 'မီးခိုးရောင်'])).toBe('Login ခလုတ်ရဲ့ အရောင် — မီးခိုးရောင်')
})

test('after an answer the card goes on to the next thing without one, round to the first', () => {
  expect(nextOpen([], 3, -1)).toBe(0)
  expect(nextOpen(['a'], 3, 0)).toBe(1)
  expect(nextOpen(['a', null, 'c'], 3, 2)).toBe(1)
  expect(nextOpen([null, 'b', 'c'], 3, 1)).toBe(0)
  expect(nextOpen(['a', 'b', 'c'], 3, 2)).toBeNull()
  expect(answeredCount(['a', null, 'c'], 3)).toBe(2)
  expect(answeredCount(['a', 'b', 'c', 'd'], 3)).toBe(3)
})

test("the Decider's own answer can always be chosen with one click, and nothing is chosen for the user", () => {
  const [first] = left.items
  if (!first) throw new Error('no thing')
  expect(choicesOf(first)).toEqual(first.options)
  // Its answer is none of the options: one more button for it, marked.
  const own = {
    ...first,
    leaning: 'Merge after the review',
    options: first.options.map(({ label, means }) => ({ label, means })),
  }
  expect(choicesOf(own).at(-1)).toEqual({ label: 'Merge after the review', means: '', leaning: true })
  // Without an answer of its own, only the options.
  expect(choicesOf({ ...own, leaning: null })).toHaveLength(2)
})

test('once dealt with, one quiet line says what became of it', () => {
  expect(quietWords(3, 3, null)).toBe('All 3 answered')
  expect(quietWords(3, 2, null)).toBe('2 of 3 answered')
  expect(quietWords(3, 0, null)).toBe('3 things · you replied in the chat')
  expect(quietWords(1, 1, null)).toBe('Answered')
  expect(quietWords(1, 0, 'Vitest')).toBe('Answered: Vitest')
  expect(footOf(left)).toBe(`${left.next} Your answers go together, once all 3 are answered.`)
  expect(footOf({ ...left, items: left.items.slice(0, 1) })).toBe(left.next)
})

test('a dot for each thing up to 12, past that the 12 around the one shown', () => {
  expect(dotsOf(7, 3)).toEqual({ start: 0, end: 7 })
  expect(dotsOf(12, 11)).toEqual({ start: 0, end: 12 })
  // 30 things: the row stays 12 dots long, around the one shown, and never past the ends.
  expect(dotsOf(30, 0)).toEqual({ start: 0, end: 12 })
  expect(dotsOf(30, 14)).toEqual({ start: 9, end: 21 })
  expect(dotsOf(30, 29)).toEqual({ start: 18, end: 30 })
  for (let at = 0; at < 30; at++) {
    const { start, end } = dotsOf(30, at)
    expect(end - start).toBe(MOST_DOTS)
    expect(at >= start && at < end).toBe(true)
  }
})
