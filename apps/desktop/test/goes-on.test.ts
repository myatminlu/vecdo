// @vitest-environment jsdom
import {
  type ChatEvent,
  type GoesOn,
  STATUS_FENCE,
  type TurnEvent,
  type WaitsWhy,
  type WaitsYours,
  type WentOn,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { goesOnWords, unanswered } from '../src/renderer/task/goes-on.ts'
import { agentLeft, type CardLeft, type Carried } from '../src/renderer/task/left.ts'
import { quoteOfBlock } from '../src/renderer/task/replies.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// That a task goes on without the user when nobody answers what it asks at the end of its answer, as they see it: on its
// card before it does, and in one line of the chat after it did. When it does is in apps/engine/test/late-asks.test.ts.

const load = async () => ({
  ...(await import('../src/renderer/task/LeftCard.tsx')),
  ...(await import('../src/renderer/task/GoesOn.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

async function draw(what: ReactNode) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return { holder, again: (next: ReactNode) => act(async () => root.render(next)) }
}
const press = (element: Element | null | undefined) => act(async () => (element as HTMLElement).click())
const button = (holder: HTMLElement, words: string) => {
  const found = [...holder.querySelectorAll('button')].find((one) => one.textContent?.includes(words))
  if (!found) throw new Error(`No button "${words}" in: ${holder.textContent}`)
  return found
}
/** What the marks say to the pointer and to who hears the screen: they have no words. */
const marks = (holder: HTMLElement) =>
  [...holder.querySelectorAll('[role="img"][title]')].map((mark) => mark.getAttribute('aria-label'))

const at = new Date(2026, 11, 31, 15, 45).getTime()
const COLOUR = 'Which colour for the button?'
const RELEASE = 'Release version 2 now?'
const FONT = 'Which font?'
const points = [
  { options: ['Blue', 'Green'], recommended: 'Blue', signIn: null },
  { options: ['Yes', 'Not yet'], recommended: 'Yes', signIn: null },
  { options: ['Inter', 'Serif'], recommended: 'Serif', signIn: null },
]
const card = (...which: number[]): CardLeft =>
  agentLeft({
    ...{ kind: 'decide', title: 'Your decision' },
    items: which.map((n) => [COLOUR, RELEASE, FONT][n] ?? ''),
    points: which.map((n) => points[n] ?? null),
  } as Parameters<typeof agentLeft>[0])
const turnId = '0b6f0f39-0f0c-4d7e-9f0a-1f2b3c4d5e6f'
const goes = (...asks: number[]): GoesOn => ({ at, turnId, asks })
/** What waits all the same, by its number. */
const waits = (whys: Record<number, WaitsWhy>): WaitsYours => ({
  ...{ turnId, asks: Object.entries(whys).map(([ask, why]) => ({ ask: Number(ask), why })) },
})

type Props = Parameters<Awaited<ReturnType<typeof load>>['LeftCard']>[0]
let ids = 0
const props = (left: CardLeft, goesOn: GoesOn | null, more: Partial<Props> = {}): Props => ({
  ...{ id: `chat:${++ids}:agent`, left, text: '', open: true, answered: null, source: 'agent', goesOn },
  ...{ onAnswers: async () => {}, onHold: async () => {}, ...more },
})

test('says when and with how many of its things a task goes on', () => {
  const now = at - 12 * 60_000
  const says = (went: number, all: number, named: string | null = null) => goesOnWords({ at, went, all, named }, now)
  expect(says(1, 1)).toBe('Goes on at 3:45 pm with what the agent recommends')
  expect(says(3, 3)).toBe('Goes on at 3:45 pm with what the agent recommends')
  expect(says(1, 3)).toBe('1 of 3 goes on at 3:45 pm with what the agent recommends')
  expect(says(2, 3)).toBe('2 of 3 go on at 3:45 pm with what the agent recommends')
  // Its time has come, and it waits until the computer has room for it.
  const soon = goesOnWords({ at, went: 1, all: 1, named: null }, at)
  expect(soon).toBe('Goes on in a moment with what the agent recommends')
  // Where no option on the card is what it goes on with, that is said.
  expect(says(1, 1, 'Blue')).toBe('Goes on at 3:45 pm with what the agent recommends: Blue')
})

test('on a card of the Decider it is what the agent recommended, also where the Decider thought otherwise', () => {
  const own = card(0, 1, 2)
  const carry: Carried[] = [{ id: 'chat:1:agent', left: own, source: 'agent' }]
  const [colour, , font] = own.items
  // The Decider has them in another order, in words of its own, and is for green.
  const items = [
    { ...font, what: 'The font of the headings' },
    { ...colour, what: 'The colour of the button', leaning: 'Green' },
    { ...colour, what: 'Something new', point: null },
  ] as CardLeft['items']
  const found = unanswered({ goesOn: goes(1, 3), stays: waits({ 2: 'yours' }) }, items, 'decider', carry)
  expect([...found.goes]).toEqual([
    [0, 'Serif'],
    [1, 'Blue'],
  ])
  // What waits is not on this card, and what is new there nothing is known of.
  expect([...found.stays]).toEqual([])
  const mine = unanswered({ goesOn: goes(2), stays: waits({ 1: 'choose', 3: 'open' }) }, own.items, 'agent', [])
  expect([[...mine.goes], [...mine.stays]]).toEqual([
    [[1, 'Yes']],
    [
      [0, 'choose'],
      [2, 'open'],
    ],
  ])
  const nothing = unanswered({ goesOn: goes(1), stays: waits({ 2: 'yours' }) }, items, 'decider', [])
  expect([nothing.goes.size, nothing.stays.size]).toEqual([0, 0])
})

test('a card shows with which choice its task goes on and what waits for the user', async () => {
  const stays = waits({ 2: 'yours' })
  const { holder } = await draw(createElement(app.LeftCard, props(card(0, 1), goes(1), { stays })))
  // It opens at the one that is the user's: they came for that.
  expect(holder.textContent).toContain(RELEASE)
  expect(holder.textContent).toContain('1 of 2 goes on')
  expect(marks(holder)).toEqual([expect.stringMatching(/^Waits for you, like all about money/)])
  const dots = [...holder.querySelectorAll('[data-dot]')].map((dot) => dot.getAttribute('aria-label'))
  expect(dots).toEqual([`1. ${COLOUR}. Goes on with Blue`, `2. ${RELEASE}. Shown now`])
  await press(holder.querySelector('[aria-label="Previous"]'))
  expect(holder.textContent).toContain(COLOUR)
  expect(marks(holder)).toEqual([expect.stringMatching(/^Goes on with this /)])
  expect(button(holder, 'Blue').querySelector('[role="img"]')).toBeTruthy()

  // Without both, nothing of this is there: a card in a task that asks first is as before.
  const { holder: plain } = await draw(createElement(app.LeftCard, props(card(0, 1), null)))
  expect([marks(plain), plain.textContent?.includes('Goes on')]).toEqual([[], false])
  expect(() => button(plain, 'Wait for me')).toThrow()
})

test('where the Decider is for something else, its card says with what the task goes on', async () => {
  const carry: Carried[] = [{ id: 'chat:1:agent', left: card(0, 2), source: 'agent' }]
  const [colour, font] = card(0, 2).items
  if (!colour || !font) throw new Error('It has two things')
  // As the Decider writes them, with only its own answer.
  const takes = (label: string, sure: number) => ({
    ...{ options: [{ label, means: '', leaning: true }], leaning: label, sure },
  })
  const items = [
    { ...colour, ...takes('Green', 55) },
    { ...font, ...takes('Serif', 60) },
  ]
  const given = props({ ...card(0, 2), items }, goes(1, 2), { source: 'decider', carry })
  const { holder } = await draw(createElement(app.LeftCard, given))
  const says = () => holder.querySelector('[role="status"]')?.textContent
  expect(button(holder, 'Green').textContent).toContain('Recommended · 55% sure')
  expect(says()).toMatch(/with what the agent recommends: Blue$/)
  expect(marks(holder)).toEqual([])
  // Where they are for the same, the mark at the option says it.
  await press(holder.querySelector('[aria-label="Next"]'))
  expect(says()).toMatch(/with what the agent recommends$/)
  expect(marks(holder)).toEqual([expect.stringMatching(/^Goes on with this /)])
})

test('where nothing goes on without the user, the card says why, of each thing', async () => {
  const stays = waits({ 1: 'open', 2: 'yours', 3: 'hands' })
  const { holder } = await draw(createElement(app.LeftCard, props(card(0, 1, 2), null, { stays })))
  const says = () => holder.querySelector('[role="status"]')?.textContent
  expect(says()).toBe('Waits for you, because the agent does not say which it would take')
  // Once, under it, and not beside its words too.
  expect(marks(holder)).toEqual([])
  expect(() => button(holder, 'Go on now')).toThrow()
  await press(holder.querySelector('[aria-label="Next"]'))
  expect(says()).toBe('Waits for you, like all about money, merging, releases, deleting and sending')
  // What only they can do has a button for it, which says that already.
  await press(holder.querySelector('[aria-label="Next"]'))
  expect(says()).toBeUndefined()
})

test('"Wait for me" holds it and says so, and "Go on now" does not wait for the time', async () => {
  const onHold = vi.fn(async () => {})
  const given = props(card(0), goes(1), { onHold })
  const before = performance.now()
  const { holder, again } = await draw(createElement(app.LeftCard, given))
  // Nobody can take back what goes on then: a press of the first half second was meant for what stood there before. A
  // computer that is busy may have needed longer until here.
  if (performance.now() - before < MEANT_MS / 2) await press(button(holder, 'Go on now'))
  expect(onHold).not.toHaveBeenCalled()
  await act(() => new Promise((resolve) => setTimeout(resolve, MEANT_MS + 60)))
  await press(button(holder, 'Go on now'))
  expect(onHold.mock.calls).toEqual([['goOn', goes(1).turnId]])
  await press(button(holder, 'Wait for me'))
  expect(onHold.mock.calls.at(-1)).toEqual(['wait', goes(1).turnId])
  const now = () => [holder.querySelector('[role="status"]')?.textContent, marks(holder)]
  const says = ['Waits for you until you have answered', []]
  expect(now()).toEqual(says)
  // The engine says the same a moment later, and it stays so, also on another device.
  const stays = waits({ 1: 'said' })
  await again(createElement(app.LeftCard, { ...given, goesOn: null, stays }))
  expect(now()).toEqual(says)
  expect(() => button(holder, 'Go on now')).toThrow()
  const { holder: other } = await draw(createElement(app.LeftCard, props(card(0), null, { stays })))
  expect(other.querySelector('[role="status"]')?.textContent).toBe(says[0])
})

test('who begins to answer is not overtaken, by a choice or by words, and it is said once', async () => {
  for (const begins of ['picks', 'writes'] as const) {
    const onHold = vi.fn(async () => {})
    const { holder } = await draw(createElement(app.LeftCard, props(card(0, 2), goes(1, 2), { onHold })))
    // To look at all of them holds nothing.
    await press(holder.querySelector('[aria-label="Next"]'))
    await press(holder.querySelector('[aria-label="Previous"]'))
    expect(onHold).not.toHaveBeenCalled()
    if (begins === 'picks') await press(button(holder, 'Green'))
    else {
      const field = holder.querySelector('textarea') as HTMLTextAreaElement
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      for (const words of ['a', 'a red one'])
        await act(async () => {
          set?.call(field, words)
          field.dispatchEvent(new Event('input', { bubbles: true }))
        })
    }
    expect(onHold.mock.calls).toEqual([['wait', goes(1).turnId]])
    expect(holder.textContent).toContain('Waits for you')
  }
})

test('what could not be held still goes on, and the card says why', async () => {
  const onHold = vi.fn(async () => {
    throw new Error('The engine is not there')
  })
  const { holder } = await draw(createElement(app.LeftCard, props(card(0), goes(1), { onHold })))
  await press(button(holder, 'Wait for me'))
  expect(holder.querySelector('[role="alert"]')?.textContent).toBe('The engine is not there')
  expect(holder.querySelector('[role="status"]')?.textContent).toContain('Goes on')
  // Picking still picks.
  await press(button(holder, 'Green'))
  expect(holder.textContent).toContain('Not sent yet')
})

const went: WentOn = {
  ...{ asks: [{ text: COLOUR, answer: 'Blue' }], stays: [], minutes: 15 },
}

test('with what it went on is one line of Vecdo, which opens to change each choice', async () => {
  const onReply = vi.fn()
  const line = (went: WentOn) => createElement(app.WentOnLine, { went, at, onReply })
  const { holder } = await draw(line(went))
  expect(holder.textContent).toContain(`Went on without you · ${COLOUR} → Blue`)
  await press(holder.querySelector('button'))
  await press(button(holder, 'Change'))
  expect(onReply.mock.calls).toEqual([[COLOUR]])

  const two = {
    ...went,
    asks: [...went.asks, { text: FONT, answer: 'Serif' }],
    stays: [RELEASE],
    pressed: true as const,
  }
  const { holder: more } = await draw(line(two))
  expect(more.textContent).toContain('You let it go on · 2 questions, as recommended · 1 left to you')
  expect(more.textContent).not.toContain(FONT)
  await press(more.querySelector('button'))
  const rows = [...more.querySelectorAll('li')].map((row) => row.textContent)
  expect(rows).toEqual([`${COLOUR}→ BlueChange`, `${FONT}→ SerifChange`, `${RELEASE}Answer`])
  await press(button(more, 'Answer'))
  expect(onReply.mock.calls.at(-1)).toEqual([RELEASE])

  // Where nothing else asks what was left to them, it is open until they fold it.
  const { holder: alone } = await draw(createElement(app.WentOnLine, { went: two, at, onReply, shows: true }))
  expect(alone.querySelectorAll('li')).toHaveLength(3)
  await press(alone.querySelector('button'))
  expect(alone.querySelectorAll('li')).toHaveLength(0)
})

test('in the chat it is no message of the user, and the card before it is gone', () => {
  const status = JSON.stringify({ decide: { title: 'Your decision', items: [{ text: COLOUR, ...points[0] }] } })
  const events = (
    [
      { type: 'turn.started', accountId: 'a', model: 'opus', effort: null, text: 'Build it' },
      { type: 'text.delta', text: `Built.\n\n\`\`\`${STATUS_FENCE}\n${status}\n\`\`\`` },
      { type: 'turn.finished' },
      {
        ...{ type: 'turn.started', accountId: 'a', model: 'opus', effort: null, text: 'This is from Vecdo' },
        ...{ byVecdo: true, wentOn: went },
      },
    ] as TurnEvent[]
  ).map((event, n): ChatEvent => ({ chatId: 'chat', turnId: n < 3 ? 'one' : 'two', seq: n + 1, at: n, event }))
  const before = transcript(events.slice(0, 3))
  expect(before.find((block) => block.type === 'left')).toMatchObject({ open: true, turnId: 'one' })
  const blocks = transcript(events)
  expect(blocks.find((block) => block.type === 'left')).toMatchObject({ open: false })
  // Nor does its answer say any more that it is the user's to decide: that line has it.
  const said = blocks.find((block) => block.type === 'text')
  expect(said?.type === 'text' && said.card?.apart).toBe(true)
  const last = blocks.findLast((block) => block.type === 'user')
  expect(last).toMatchObject({ byVecdo: true, wentOn: went })
  expect(last && quoteOfBlock(last, 'chat')).toBeNull()
})

test('its line is open where no answer asks again what it left to the user', () => {
  const start = { type: 'turn.started' as const, accountId: 'a', model: 'opus', effort: null }
  const asks = (...items: string[]) =>
    `Done.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify({ decide: { title: 'Yours', items: items.map((text) => ({ text, options: ['Yes', 'Not yet'] })) } })}\n\`\`\``
  const goOn = (stays: string[]): TurnEvent =>
    ({ ...start, text: 'From Vecdo', byVecdo: true, wentOn: { ...went, stays } }) as TurnEvent
  const says = (text: string) => [{ type: 'text.delta', text } as TurnEvent, { type: 'turn.finished' } as TurnEvent]
  /** Which of its lines are open, after what happens. */
  const open = (...events: TurnEvent[]) => {
    let turn = 0
    const all = events.map((event, n): ChatEvent => {
      if (event.type === 'turn.started') turn++
      return { chatId: 'chat', turnId: `turn ${turn}`, seq: n + 1, at: n, event }
    })
    return transcript(all).flatMap((block) => (block.type === 'user' && block.wentOn ? [block.onlyHere ?? false] : []))
  }
  const first = [{ ...start, text: 'Build it' } as TurnEvent, ...says(asks(COLOUR, RELEASE))]
  // Not while the agent works: it asks again at its end.
  expect(open(...first, goOn([RELEASE]))).toEqual([false])
  expect(open(...first, goOn([RELEASE]), ...says(asks(RELEASE)))).toEqual([false])
  expect(open(...first, goOn([RELEASE]), ...says('All done.'))).toEqual([true])
  expect(open(...first, goOn([RELEASE]), ...says(asks(FONT)))).toEqual([true])
  expect(open(...first, goOn([]), ...says('All done.'))).toEqual([false])
  // The newest that has it is enough.
  expect(open(...first, goOn([RELEASE]), ...says(asks(FONT)), goOn([RELEASE]), ...says('Done.'))).toEqual([false, true])
  expect(open(...first, goOn([RELEASE]), ...says(asks(FONT)), goOn([]), ...says('Done.'))).toEqual([true, false])
  // Once the user wrote there, nothing of it waits for them any more.
  const answer = { ...start, text: 'Not yet, please.' } as TurnEvent
  expect(open(...first, goOn([RELEASE]), ...says('Done.'), answer, ...says('Right.'))).toEqual([false])
})
