import { amountIn, type Decision, DONT_SPEND, dollars, FULL_ACCESS, PERMISSION } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { byDay, dayLabel, resultOf } from '../src/renderer/decisions/plan.ts'

const decision = (fields: Partial<Decision>): Decision => ({
  ...{ id: crypto.randomUUID(), chatId: crypto.randomUUID(), turnId: crypto.randomUUID(), accountId: 'a' },
  ...{ category: 'push', title: 'Push login-copy to GitHub', detail: null, about: null, options: [], multiple: false },
  ...{ status: 'answered', answer: PERMISSION.once, createdAt: 0, answeredAt: 0, byVecdo: false },
  ...{ byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  ...fields,
})

test('a decided row says what the answer was, as the design does', () => {
  expect(resultOf(decision({ answer: PERMISSION.once }))).toBe('Allowed')
  expect(resultOf(decision({ answer: PERMISSION.forTask }))).toBe('Allowed for the task')
  expect(resultOf(decision({ category: 'guard', answer: FULL_ACCESS }))).toBe('Full access for the project')
  expect(resultOf(decision({ answer: PERMISSION.always }))).toBe('Always allowed')
  expect(resultOf(decision({ category: 'data', answer: PERMISSION.no }))).toBe('Not allowed')
  // Other words to a permission mean no, and the agent hears them.
  expect(resultOf(decision({ answer: 'push to staging instead' }))).toBe('Answered “push to staging instead”')
  expect(resultOf(decision({ category: 'question', answer: 'MMK' }))).toBe('Answered “MMK”')
  expect(resultOf(decision({ category: 'question', answer: `one\ntwo ${'x'.repeat(50)}` }))).toBe(
    `Answered “one two ${'x'.repeat(31)}…”`,
  )
  expect(resultOf(decision({ category: 'spend', answer: 'Spend up to $2' }))).toBe('Allowed up to $2')
  expect(resultOf(decision({ category: 'spend', answer: '၅ ဒေါ်လာအထိ' }))).toBe('Allowed up to $5')
  expect(resultOf(decision({ category: 'spend', answer: DONT_SPEND }))).toBe('Not allowed')
  expect(resultOf(decision({ status: 'dropped', answer: null, answeredAt: null }))).toBe('Not answered')
  // A sign-in in the browser, like to Figma: its first option signs in, its second goes on without.
  const options = ['Sign in to Figma', 'Go on without Figma'].map((label) => ({ label, description: null }))
  const signIn = (answer: string) => decision({ category: 'signIn', options, answer })
  expect(resultOf(signIn('Sign in to Figma'))).toBe('Signed in')
  expect(resultOf(signIn('Go on without Figma'))).toBe('Went on without it')
  expect(resultOf(signIn('later'))).toBe('Answered “later”')
})

test('the decided ones come by day, the newest first, without those that wait', () => {
  const now = new Date(2026, 11, 6, 15, 0).getTime()
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime()
  const days = byDay(
    [
      decision({ title: 'Deploy the docs preview', answeredAt: at(6, 11) }),
      decision({ title: 'Push login-copy to GitHub', answeredAt: at(6, 12) }),
      decision({ title: 'Force-push to fix-login', answeredAt: at(5, 11) }),
      decision({ title: 'Ended before an answer', status: 'dropped', answeredAt: null, createdAt: at(3, 9) }),
      decision({ title: 'Still waits', status: 'waiting', answer: null, answeredAt: null, createdAt: at(6, 14) }),
    ],
    now,
  )
  expect(days.map(({ day, decisions }) => [day, decisions.map(({ title }) => title)])).toEqual([
    ['Today', ['Push login-copy to GitHub', 'Deploy the docs preview']],
    ['Yesterday', ['Force-push to fix-login']],
    ['Dec 3', ['Ended before an answer']],
  ])
  expect(dayLabel(new Date(2025, 11, 31).getTime(), now)).toBe('Dec 31, 2025')
})

test('an answer about spending gives its amount, also in Burmese digits', () => {
  expect(amountIn('Spend up to $5')).toBe(5)
  expect(amountIn('4,50 dollars')).toBe(4.5)
  expect(amountIn('၁၀')).toBe(10)
  expect(amountIn(DONT_SPEND)).toBeNull()
  expect(amountIn('no')).toBeNull()
  expect(dollars(5)).toBe('$5')
  expect(dollars(4.5)).toBe('$4.50')
  expect([999, 1250, 2000.5, 10_000].map(dollars)).toEqual(['$999', '$1,250', '$2,000.50', '$10,000'])
})
