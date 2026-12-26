import { expect, test } from 'vitest'
import { sameWork, type Work } from '../src/same-work.ts'

// Whether two pieces of work look like the same one. The engine only says so: the bot looks there and may start all the same.

const TASKS: Work[] = [
  {
    name: 'Coupon total',
    text: 'Fix the checkout page: the total is wrong when a coupon is used twice. Add a test for it.',
  },
  { name: 'Menu', text: 'Build a menu with links to every page of the shop, also for a phone.' },
  { name: 'Speed', text: 'Make the start page of the shop faster: the pictures are too big.' },
  { name: 'လော့ဂ်အင်', text: 'Login စာမျက်နှာမှာ စကားဝှက် မှားရင် ဘာမှားလဲ ပြောတဲ့ စာ ထည့်ပါ။' },
]
const like = (name: string, text: string, others = TASKS) => sameWork({ name, text }, others).map((one) => one.name)

test('the same work in other words is found, the most alike first', () => {
  expect(
    like(
      'Checkout coupons',
      'Fix the total on the checkout page, which is wrong when a coupon is used twice, with a test.',
    ),
  ).toEqual(['Coupon total'])
  expect(like('Start page', 'The pictures of the start page are too big, make it faster.')).toEqual(['Speed'])
  expect(like('Login စာ', 'Login မှာ စကားဝှက် မှားရင် ဘာမှားလဲ ပြောတဲ့ စာ ထည့်ပေးပါ။')).toEqual(['လော့ဂ်အင်'])
})

test('other work of the same project is not, also where all of it begins in the same words', () => {
  expect(like('Search', 'Let people search for things in the shop by name and price.')).toEqual([])
  expect(like('Checkout address', 'Ask for the address on the checkout page before the payment.')).toEqual([])
  expect(sameWork({ name: 'First', text: 'Anything' }, [])).toEqual([])
  const same =
    'You work in the shop of the owner, a web app in TypeScript. Read AGENTS.md first. Run the tests with few workers and open a pull request at the end, without merging it. Do not touch the settings of the server.'
  const parts: [string, string][] = [
    [
      'The page of an order',
      'Show what was ordered, where it is now, and a button to send it back within thirty days.',
    ],
    ['The mails to people', 'Write one after an order, one when it left the house, and let them stop these letters.'],
    [
      'The numbers of the month',
      'Count sales by category with a chart, compared to the year before, and export a table.',
    ],
  ]
  // Parts that are only told apart by their number, a pull request or a version.
  const numbered = (name: string) => ({ name, text: `Look at ${name} and fix what the review found.` })
  expect(sameWork(numbered('Part 2'), [numbered('Part 1'), numbered('Part 3')])).toEqual([])
  expect(sameWork(numbered('PR #350'), [numbered('PR #341'), numbered('PR #350')])).toEqual([numbered('PR #350')])
  expect(sameWork(numbered('Shop 0.1.10'), [numbered('Shop 0.1.9')])).toEqual([])
  const [first, ...others] = parts.map(([name, part]) => ({ name, text: `${same}\n\n${part}` }))
  expect(first && sameWork(first, others)).toEqual([])
})
