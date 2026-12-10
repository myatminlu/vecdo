import type { LeftToYou } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  AGENT_NEXT,
  agentLeft,
  answeredCount,
  answersMessage,
  cardState,
  choicesOf,
  dotsOf,
  footOf,
  linkLabel,
  MOST_DOTS,
  messageIdOf,
  nextOpen,
  quietWords,
  SKIPPED,
  skippedCount,
  urlIn,
  withoutUrl,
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

test("the agent's points become things of the card, with a button for a link and a sign-in Vecdo can start", () => {
  const section = {
    kind: 'decide' as const,
    title: 'ဆုံးဖြတ်ပေးရန်',
    items: [
      'PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ: https://github.com/someone/shop/pull/1',
      'Figma ကို Vecdo ကနေ sign in လုပ်ပေးပါ',
      'Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ',
    ],
    points: [
      null,
      { options: [], recommended: null, signIn: 'Figma' },
      { options: ['Unit price × qty', 'Total ပဲ'], recommended: 'Unit price × qty', signIn: null },
    ],
  }
  const left = agentLeft(section)
  expect(left).toMatchObject({ next: AGENT_NEXT, decisionId: null })
  expect(left.items.map(({ what, url, signIn }) => [what, url, signIn])).toEqual([
    ['PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ', 'https://github.com/someone/shop/pull/1', null],
    ['Figma ကို Vecdo ကနေ sign in လုပ်ပေးပါ', null, 'Figma'],
    ['Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ', null, null],
  ])
  // The agent's recommended option is the one marked, and the answers name the point in the agent's own words.
  expect(left.items[2]?.options).toEqual([
    { label: 'Unit price × qty', means: '', leaning: true },
    { label: 'Total ပဲ', means: '' },
  ])
  expect(answersMessage(left, ['merge လုပ်ပါ', SKIPPED, 'Unit price × qty'])).toBe(
    [
      'PR #1 ကို ကြည့်ပြီး merge လုပ်ဖို့ ဆုံးဖြတ်ပေးပါ: https://github.com/someone/shop/pull/1 — merge လုပ်ပါ',
      'Unit price ပေါင်းနည်းကို client ဆီ မေးပေးပါ — Unit price × qty',
    ].join('\n'),
  )
  expect(linkLabel('https://github.com/someone/shop/pull/1')).toBe('Open PR #1')
  expect(linkLabel('https://github.com/someone/shop/issues/7')).toBe('Open issue #7')
  expect(linkLabel('https://example.com/report')).toBe('Open link')
  expect(urlIn('See https://example.com/a), then decide.')).toBe('https://example.com/a')
  expect(withoutUrl('Deploy it?', null)).toBe('Deploy it?')
})

test('a skipped point counts as dealt with, is not sent, and the quiet line says so', () => {
  expect(nextOpen([SKIPPED, null, 'b'], 3, 0)).toBe(1)
  expect(nextOpen([SKIPPED, 'a', 'b'], 3, 0)).toBeNull()
  expect([answeredCount([SKIPPED, 'a', null], 3), skippedCount([SKIPPED, 'a', null], 3)]).toEqual([1, 1])
  expect(quietWords(3, 2, null, { skipped: 1 })).toBe('2 of 3 answered, 1 skipped')
  expect(quietWords(3, 0, null, { skipped: 3 })).toBe('All 3 skipped')
  expect(quietWords(3, 0, null, { byDecider: true })).toBe('The Decider answered')
  expect(footOf(agentLeft({ kind: 'decide', title: 'x', items: ['a', 'b'] }))).toBe(
    `${AGENT_NEXT} Your answers go together, once all 2 are answered or skipped.`,
  )
})

test('13 things still make one short row: 12 dots around the one shown, and how many more', () => {
  expect(dotsOf(1, 0)).toEqual({ start: 0, end: 1 })
  expect(dotsOf(13, 0)).toEqual({ start: 0, end: 12 })
  expect(dotsOf(13, 12)).toEqual({ start: 1, end: 13 })
  expect(dotsOf(13, 6)).toEqual({ start: 1, end: 13 })
})

test('when every point is skipped, nothing is sent', () => {
  const left = agentLeft({ kind: 'decide', title: 'x', items: ['a', 'b'] })
  expect(answersMessage(left, [SKIPPED, SKIPPED])).toBe('')
  expect(nextOpen([SKIPPED, SKIPPED], 2, 0)).toBeNull()
  expect(answeredCount([SKIPPED, SKIPPED], 2)).toBe(0)
})

test('a card whose answers are all given but did not go is ready, and goes with a button', () => {
  expect(cardState([null, 'b'], 2, false)).toBe('answering')
  expect(cardState(['a', SKIPPED], 2, false)).toBe('ready')
  expect(cardState(['a', 'b'], 2, true)).toBe('sent')
  expect(quietWords(1, 0, null, { dropped: true })).toBe('No longer asked: its turn ended')
})

test('the same words go with the same id, so that the engine keeps them once; other words are another message', () => {
  const fresh = () => 'new-id'
  expect(messageIdOf(null, 'A — yes', fresh)).toBe('new-id')
  expect(messageIdOf({ message: 'first-id', words: 'A — yes' }, 'A — yes', fresh)).toBe('first-id')
  // Changed after a send that failed: if the first one did arrive, the change must not hide behind its id.
  expect(messageIdOf({ message: 'first-id', words: 'A — yes' }, 'A — no', fresh)).toBe('new-id')
  expect(messageIdOf({ message: 'first-id' }, 'A — yes', fresh)).toBe('new-id')
})
