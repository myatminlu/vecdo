// @vitest-environment jsdom
import { EMPTY_SCREEN, type PhoneItem, type PhoneLink, type PhoneNow } from '@vecdo/client'
import type { PhoneBot, PhoneCard, PhoneTask } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test } from 'vitest'
import { Phone } from '../src/Phone.tsx'

// What the pretended phone draws, and what a press on it does.

const BOT: PhoneBot = { on: true, working: false, stopped: null, stuck: false, readSeq: 0 }
const CARD: PhoneCard = {
  ...{ id: 'one', at: Date.now(), kind: 'push', task: 'Order page', project: 'shop', title: 'Push to the server?' },
  ...{ detail: 'git push origin main', cut: false, also: ['Merge the pull request'], about: 'Brings it in' },
  ...{ consequence: 'It goes live', backup: null, rest: 'Your computer says where.' },
  options: [
    { label: 'Allow once', description: '' },
    { label: 'Refuse', description: '' },
  ],
}
const answer = (text: string): PhoneItem => ({ kind: 'answer', id: '2', turnId: 't', at: 0, text })

function shows(now: Partial<PhoneNow>) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const said: string[] = []
  const link = {
    now: { ...{ state: 'open', problem: null, lostAt: null, name: 'Pixel', screen: EMPTY_SCREEN, outbox: [] }, ...now },
    ...{ subscribe: () => () => {}, read: () => {}, say: (text: string) => void said.push(text) },
    stop: async () => {
      throw new Error('Your computer cannot be reached, so Vecdo Bot was not stopped.')
    },
  }
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  onTestFinished(() => {
    act(() => root.unmount())
    holder.remove()
  })
  act(() => root.render(createElement(Phone, { link: link as unknown as PhoneLink })))
  const named = (name: string) => {
    const buttons = [...holder.querySelectorAll('button')]
    return buttons.find((one) => one.textContent === name) ?? buttons.find((one) => one.textContent?.startsWith(name))
  }
  return { holder, said, press: (name: string) => act(async () => named(name)?.click()), named }
}

test('a card has no button that answers it, and what the user wrote stays when they ask the bot about it', async () => {
  const { holder, press } = shows({ screen: { ...EMPTY_SCREEN, bot: BOT, cards: [CARD, { ...CARD, id: 'two' }] } })
  const buttons = [...holder.querySelectorAll('button')].map(({ textContent }) => textContent)
  expect(buttons).toEqual(['Vecdo Bot2 waiting', 'Stop', 'Your turn2', 'Chat', '1 / 2', 'Ask Vecdo Bot about this'])
  const said = [
    'Push to the server?',
    'git push origin main',
    'It goes live',
    'Your computer says where.',
    'Allow once',
  ]
  for (const each of said) expect(holder.textContent).toContain(each)
  expect(holder.textContent).toContain('Answer it on your computer.')
  await press('Ask Vecdo Bot about this')
  await press('Your turn')
  await press('Ask Vecdo Bot about this')
  const about = 'About “Push to the server?” in Order page:'
  expect(holder.querySelector('textarea')?.value).toBe(`${about}\n${about} `)
  expect(document.activeElement).toBe(holder.querySelector('textarea'))
})

test('nothing that the bot writes runs or loads something here', () => {
  const text =
    '<img src=x onerror=alert(1)><script>alert(1)</script>\n\n![A plan](https://a.test/p.png) [Go](javascript:alert(1)) [Read](https://a.test/)'
  const { holder } = shows({ screen: { ...EMPTY_SCREEN, bot: BOT, items: [answer(text)] } })
  expect(holder.querySelector('img, script, iframe')).toBeNull()
  expect(holder.textContent).toContain('A plan')
  const links = [...holder.querySelectorAll('a')].map((link) => [link.getAttribute('href'), link.rel])
  expect(links).toEqual([
    ['', 'noopener noreferrer'],
    ['https://a.test/', 'noopener noreferrer'],
  ])
})

test('one choice is sent at once, several together, and none after the user has written on', async () => {
  const block = (...items: object[]) =>
    answer(`Look.\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { title: 'Yours', items } })}\n\`\`\``)
  const [start, colour] = [
    { text: 'Start?', options: ['Yes', 'No'], recommended: 'Yes' },
    { text: 'Which colour?', options: ['Red', 'Blue'] },
  ]
  const one = shows({ screen: { ...EMPTY_SCREEN, bot: BOT, items: [block(start)] } })
  await one.press('Yes')
  expect(one.said).toEqual(['Start? — Yes'])

  const two = shows({ screen: { ...EMPTY_SCREEN, bot: BOT, items: [block(start, colour)] } })
  await two.press('No')
  await two.press('Blue')
  expect(two.said).toEqual([])
  await two.press('Send these 2 answers')
  expect(two.said).toEqual(['Start? — No\nWhich colour? — Blue'])

  const later = shows({
    screen: { ...EMPTY_SCREEN, bot: BOT, items: [block(start)] },
    outbox: [{ id: 'x', text: 'Something else', at: 0, problem: null }],
  })
  expect(later.named('Yes')).toBeUndefined()
})

test('a stop that did not reach the computer says so and can be pressed again', async () => {
  const { holder, press } = shows({ state: 'calling', lostAt: Date.now(), screen: { ...EMPTY_SCREEN, bot: BOT } })
  expect(holder.textContent).toContain('Your computer cannot be reached since')
  await press('Stop')
  await press('Stop everything')
  expect(holder.querySelector('[role=alert]')?.textContent).toContain('was not stopped')
  expect(holder.textContent).toContain('Try again')
})

test('after a stop it says which tasks still end their step', () => {
  const task = (id: string, status: string, led = true): PhoneTask => {
    return { id, name: `Task ${id}`, project: 'shop', status, led, at: 0 }
  }
  const stopped = (tasks: number) => ({ ...BOT, stopped: { at: Date.now(), tasks } })
  const words = (paused: number, ...tasks: PhoneTask[]) => {
    const { holder } = shows({ screen: { ...EMPTY_SCREEN, bot: stopped(paused), tasks } })
    const [head, banner] = [holder.querySelector('.name small'), holder.querySelector('.banner')]
    return [head?.textContent, banner?.textContent?.includes('ends its step first')]
  }
  // One that the user leads works on, and is no matter of this stop.
  expect(words(1, task('a', 'running'), task('b', 'paused'), task('c', 'running', false))).toEqual([
    'Stopped · 1 still working · 1 task paused',
    true,
  ])
  expect(words(2, task('a', 'paused'), task('b', 'paused'))).toEqual(['Stopped · 2 tasks paused', false])
  expect(words(0)).toEqual(['Stopped', false])
})
