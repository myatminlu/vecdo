import { expect, test } from 'vitest'
import { AgentEvent, forUser, type LeftToYou, leaningText, leftText, OLD_LEFT } from '../src/index.ts'

// What only the user can decide or do: shown open at once, never folded, the same in the app and in the terminal.

const merge = {
  ...{ what: 'PR #12 ကို dev ထဲ merge လုပ်မလား', why: 'production, deleting, money and access are always yours.' },
  ...{ leaning: 'ဟုတ်ကဲ့။', reason: 'Check တွေ အားလုံး pass ဖြစ်ပါတယ်။', sure: 90, point: null },
  options: [
    { label: 'ဟုတ်ကဲ့', means: 'Agent က dev ထဲ merge လုပ်ပါမယ်။', leaning: true },
    { label: 'နောက်မှ', means: '' },
  ],
}

test('one thing alone says what, why, the answer of the Decider, the options and what comes next, without a number', () => {
  const left: LeftToYou = { items: [merge], next: 'The task waits for your reply in the chat.', decisionId: null }
  expect(leftText(left)).toBe(
    [
      'Left to you: PR #12 ကို dev ထဲ merge လုပ်မလား',
      'Why it is yours: production, deleting, money and access are always yours.',
      'The Decider would answer: ဟုတ်ကဲ့, 90% sure. Check တွေ အားလုံး pass ဖြစ်ပါတယ်။',
      'Options:',
      "- ဟုတ်ကဲ့ (the Decider's answer): Agent က dev ထဲ merge လုပ်ပါမယ်။",
      '- နောက်မှ',
      'Next: The task waits for your reply in the chat.',
    ].join('\n'),
  )
  // It is a notice that every client reads, also one that knows only its words.
  expect(AgentEvent.parse({ type: 'notice', text: leftText(left), left })).toMatchObject({ left })
})

test('several things are numbered, and one without an answer or options says only why', () => {
  const left: LeftToYou = {
    items: [
      merge,
      { ...{ what: 'Buy GitHub Pro', why: 'money is yours.', leaning: null, reason: '', sure: null }, options: [] },
    ].map((item) => ({ point: null, ...item })),
    next: 'The agent goes on now with what the Decider answered.',
    decisionId: null,
  }
  expect(leftText(left).split('\n')).toEqual([
    'Left to you:',
    '1. PR #12 ကို dev ထဲ merge လုပ်မလား',
    '   Why it is yours: production, deleting, money and access are always yours.',
    '   The Decider would answer: ဟုတ်ကဲ့, 90% sure. Check တွေ အားလုံး pass ဖြစ်ပါတယ်။',
    '   Options:',
    "   - ဟုတ်ကဲ့ (the Decider's answer): Agent က dev ထဲ merge လုပ်ပါမယ်။",
    '   - နောက်မှ',
    '2. Buy GitHub Pro',
    '   Why it is yours: money is yours.',
    'Next: The agent goes on now with what the Decider answered.',
  ])
  expect(leaningText({ leaning: 'not now.', sure: null })).toBe('not now')
  expect(leaningText({ leaning: null, sure: 80 })).toBe('')
})

test('what is for the user: what the Decider leaves, a note that asks to act, and the words of older engines', () => {
  const left: LeftToYou = { items: [merge], next: 'Reply.', decisionId: null }
  expect(forUser({ text: leftText(left), left })).toBe(true)
  expect(forUser({ text: 'The task waits for you now.', needsYou: true })).toBe(true)
  expect(forUser({ text: `${OLD_LEFT}- Merge PR #12: it would answer "yes", but merging is yours.` })).toBe(true)
  // A note that only informs stays one, also when it names the Decider.
  expect(forUser({ text: 'Remembered 11 things for this project:\n- …' })).toBe(false)
  expect(forUser({ text: 'The Decider leaves the rest to you until tomorrow.' })).toBe(false)
})

test('a notice whose left a client cannot read stays a notice of words', () => {
  const broken = { type: 'notice', text: 'Left to you: …', left: { items: 'not a list' }, needsYou: 'yes' }
  expect(AgentEvent.parse(broken)).toEqual({ type: 'notice', text: 'Left to you: …' })
  const left: LeftToYou = { items: [merge], next: 'Reply.', decisionId: null, multiple: true }
  expect(AgentEvent.parse({ type: 'notice', text: leftText(left), left })).toMatchObject({ left: { multiple: true } })
})
