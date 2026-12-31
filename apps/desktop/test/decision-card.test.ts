// @vitest-environment jsdom
import { type DeciderRun, type Decision, PERMISSION, trashOnly } from '@vecdo/protocol'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import conversation from '../src/renderer/task/Conversation.module.css'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { blocksOfElement, copiedOfBlocks } from '../src/renderer/task/copying.ts'
import cards from '../src/renderer/task/DecisionCard.module.css'
import { DecisionCard } from '../src/renderer/task/DecisionCard.tsx'
import left from '../src/renderer/task/LeftCard.module.css'
import markdown from '../src/renderer/task/Markdown.module.css'
import shownFiles from '../src/renderer/task/ShownFiles.module.css'
import statusCard from '../src/renderer/task/StatusCard.module.css'
import type { Block } from '../src/renderer/task/transcript.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { loadCss } from './css.ts'

beforeAll(() => {
  loadCss('task/Markdown.module.css', markdown as unknown as Record<string, string>)
  loadCss('task/Conversation.module.css', conversation as unknown as Record<string, string>)
  loadCss('task/DecisionCard.module.css', cards as unknown as Record<string, string>)
  loadCss('task/LeftCard.module.css', left as unknown as Record<string, string>)
  loadCss('task/StatusCard.module.css', statusCard as unknown as Record<string, string>)
  loadCss('task/ShownFiles.module.css', shownFiles as unknown as Record<string, string>)
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterAll(() => void vi.restoreAllMocks())

/**
 * The clock of the window, which goes on only when a test says so: none waits for the user to read, and on a slow computer
 * a quick press is quick all the same.
 */
let clock = performance.now()
const settle = () => {
  clock += MEANT_MS + 1
}
/** A press of the pointer, at once. `count`: which one of quick presses at one place it is, as the system counts them. */
const pointer = (on: Element, count = 1) =>
  act(async () => {
    on.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    on.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: count }))
  })

afterEach(() => {
  document.body.innerHTML = ''
})

const DECISION: Decision = {
  id: '00000000-0000-4000-8000-000000000010',
  chatId: '00000000-0000-4000-8000-000000000011',
  turnId: '00000000-0000-4000-8000-000000000012',
  accountId: 'a',
  category: 'question',
  title: 'Which colour should the button be?',
  detail: 'The design shows both.',
  about: null,
  options: [
    { label: 'Blue', description: 'like the links' },
    { label: 'Ember', description: null },
  ],
  multiple: false,
  status: 'waiting',
  answer: null,
  createdAt: 0,
  answeredAt: null,
  byVecdo: false,
  byDecider: false,
  deciding: false,
  trash: null,
  also: [],
  consequence: null,
}

const run = (fields: Partial<DeciderRun> = {}): DeciderRun => ({
  id: '00000000-0000-4000-8000-000000000020',
  chatId: DECISION.chatId,
  turnId: DECISION.turnId,
  kind: 'question',
  decisionId: DECISION.id,
  mode: 'on',
  status: 'advised',
  topic: 'taste',
  answer: 'Blue',
  confidence: 90,
  reason: 'Matches existing controls.',
  leftToUser: 'you asked to pick colours yourself.',
  trace: null,
  items: null,
  council: null,
  merge: null,
  rating: null,
  wanted: null,
  why: null,
  ratedAt: null,
  userAnswer: null,
  agreed: null,
  accountId: 'a',
  model: 'm',
  createdAt: 1_000,
  decidedAt: 2_000,
  ...fields,
})

function renderCard(decider: DeciderRun) {
  document.body.innerHTML = renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: DECISION,
      decider,
      account: 'Claude A',
      task: 'Buttons',
      position: 1,
      count: 1,
      onMove: () => {},
      onAnswer: async () => true,
    }),
  )
  return document.body
}

test('the card of a command outside the guard says how it ended in the guard', () => {
  const card = (tried?: Decision['tried']) => {
    const decision = {
      ...DECISION,
      ...{ category: 'guard' as const, title: 'Run outside the data guard', detail: 'git commit', options: [] },
      ...(tried ? { tried } : {}),
    }
    const props = { decision, account: 'Claude A', task: 'Buttons', position: 1, count: 1 }
    return renderToStaticMarkup(createElement(DecisionCard, { ...props, onMove: () => {}, onAnswer: async () => true }))
  }
  const blocked = card({ state: 'blocked', said: 'EPERM <img src=x>' })
  expect(blocked).toContain('Tried in the guard first, and the guard seems to have stopped it. It printed:')
  expect(blocked).toContain('EPERM &lt;img src=x&gt;</code>')
  expect(card({ state: 'untried', said: null })).toContain('Vecdo did not see it tried in the guard.')
  expect(card()).not.toContain('in the guard')
})

test('DecisionCard renders DeciderAdvice states, highlights recommended choice, and keeps copied options clean', () => {
  const thinking = renderCard(
    run({ status: 'thinking', answer: null, confidence: null, reason: null, leftToUser: null }),
  )
  expect(thinking.textContent).toContain('The Decider thinks about it')

  const advised = renderCard(run())
  expect(advised.textContent).toContain('The Decider would answer: Blue')
  expect(advised.textContent).toContain('Sure')
  expect(advised.textContent).toContain('Why it is yours: You asked to pick colours yourself.')
  expect(advised.textContent).toContain('Matches existing controls.')
  const buttons = [...advised.querySelectorAll('button')]
  const blue = buttons.find((b) => b.textContent?.includes('Blue'))
  const ember = buttons.find((b) => b.textContent?.includes('Ember'))
  expect(blue?.getAttribute('data-leaning')).toBe('true')
  expect(blue?.textContent).toContain('◆ Decider')
  expect(ember?.getAttribute('data-leaning')).toBeNull()

  // Copying skips the inline Decider badge on choice buttons
  const copied = copiedOfBlocks(blocksOfElement(advised.firstElementChild as Element)).plain
  expect(copied).toContain('- Blue\n- Ember')
  expect(copied).not.toContain('- Blue · ◆ Decider')

  // Renders cleanly even when answer === null as long as leftToUser / reason are present
  const noLeaning = renderCard(
    run({ answer: null, confidence: null, reason: 'Needs product call.', leftToUser: 'only you decide' }),
  )
  expect(noLeaning.textContent).toContain('Left to you by the Decider')
  expect(noLeaning.textContent).toContain('Why it is yours: Only you decide')
})

/** The card of a question, live, with the answers that went and what each send says back. */
function liveCard(fields: Partial<Decision> = {}, goes: () => Promise<boolean> = async () => true, more: object = {}) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const sent: string[] = []
  const pages: string[] = []
  act(() =>
    root.render(
      createElement(DecisionCard, {
        decision: { ...DECISION, id: crypto.randomUUID(), ...fields },
        ...{ account: 'Claude A', task: 'Buttons', position: 1, count: 1, onMove: () => {} },
        onAnswer: (answer: string) => {
          sent.push(answer)
          return goes()
        },
        page: { page: { name: 'a-21', title: 'Three buttons', kind: 'html' }, forThis: true },
        onPage: ({ name }) => pages.push(name),
        ...more,
      }),
    ),
  )
  const named = (name: string) => {
    const found = [...container.querySelectorAll('button')].find((one) => one.textContent?.startsWith(name))
    if (!found) throw new Error(`No button ${name}`)
    return found
  }
  const field = () => container.querySelector('textarea') as HTMLTextAreaElement
  /** What the user presses after they had the time to read it. */
  const click = (name: string) => {
    settle()
    return act(async () => named(name).click())
  }
  const write = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field(), words)
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  const press = (element: Element, key: string, more: KeyboardEventInit = {}) =>
    act(async () => void element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more })))
  return { container, sent, pages, named, click, write, press, field, done: () => act(() => root.unmount()) }
}

test('a card hands its task to Vecdo Bot, answers nothing by that, and has no such button without one', async () => {
  const handed: string[] = []
  const handOver = { key: 'bot', name: 'Hand to Vecdo Bot', title: 'It leads it.', onPick: () => handed.push('it') }
  for (const fields of [{}, { category: 'push', title: 'Push?', detail: 'git push', options: [] }] as const) {
    const card = liveCard({ ...fields, options: [...(fields.options ?? DECISION.options)] }, undefined, { handOver })
    await card.click('Hand to Vecdo Bot')
    expect(card.sent).toEqual([])
    card.done()
    const without = liveCard({ ...fields, options: [...(fields.options ?? DECISION.options)] })
    expect(without.container.textContent).not.toContain('Vecdo Bot')
    without.done()
  }
  expect(handed).toEqual(['it', 'it'])
})

test('a click on a choice only picks it; Send sends it, with a note when there is one', async () => {
  const card = liveCard()
  expect(card.named('Send').disabled).toBe(true)
  await card.click('Blue')
  await card.click('Ember')
  expect(card.sent).toEqual([])
  expect(card.named('Blue').getAttribute('aria-checked')).toBe('false')
  expect(card.named('Ember').getAttribute('aria-checked')).toBe('true')
  expect(card.container.textContent).toContain('“Ember”. Not sent yet.')
  // Cleared, there is nothing to send again.
  await card.click('Clear')
  expect(card.named('Send').disabled).toBe(true)
  await card.click('Blue')
  await card.write('but darker')
  await card.click('Send')
  expect(card.sent).toEqual(['Blue — but darker'])
  card.done()
})

test('what was picked and written stays when it did not go, and a second Send meanwhile sends nothing', async () => {
  const waits: ((went: boolean) => void)[] = []
  const card = liveCard({}, () => new Promise((resolve) => waits.push(resolve)))
  await card.click('Blue')
  await card.write('but darker')
  await card.click('Send')
  // It takes no press, and keeps the keys for when the answer does not go.
  expect(card.named('Sending…').getAttribute('aria-disabled')).toBe('true')
  await card.click('Sending…')
  await card.press(card.field(), 'Enter')
  // What went is what the card shows until then.
  await card.click('Ember')
  await card.press(card.named('Blue'), 'ArrowDown')
  expect(card.field().readOnly).toBe(true)
  expect(card.sent).toHaveLength(1)
  await act(async () => waits[0]?.(false))
  expect(card.field().value).toBe('but darker')
  expect(card.field().readOnly).toBe(false)
  expect(card.named('Blue').getAttribute('aria-checked')).toBe('true')
  expect(card.named('Send').disabled).toBe(false)
  expect(card.named('Send').getAttribute('aria-disabled')).toBeNull()
  card.done()
})

const PUSH: Partial<Decision> = { category: 'push', title: 'Push to the server?', detail: 'git push', options: [] }
/** The buttons of a card that take no press now. */
const waitsAt = (container: HTMLElement) =>
  [...container.querySelectorAll('[aria-disabled="true"]')].map((one) => one.textContent)

test('a press on Allow shows at once that it is on its way, counts once, and gives the buttons back when it fails', async () => {
  const waits: ((went: boolean) => void)[] = []
  const card = liveCard(PUSH, () => new Promise((resolve) => waits.push(resolve)))
  const allow = card.named('Allow once')
  allow.focus()
  settle()
  // Two clicks before anything is drawn again are one press, and so is every other one while the first is on its way.
  await act(async () => {
    allow.click()
    allow.click()
  })
  expect(waitsAt(card.container)).toEqual(['Don’t allow', 'Allow once'])
  // The pressed one stands out, and has the keys all the while.
  expect([...card.container.querySelectorAll('[data-pressed]')]).toEqual([allow])
  await card.click('Don’t allow')
  await card.click('Allow once')
  expect(card.sent).toEqual([PERMISSION.once])
  expect(document.activeElement).toBe(allow)

  // An answer that takes long is told in words, where a screen reader hears it.
  const status = card.container.querySelector('[role="status"]')
  expect(status?.textContent).not.toContain('Sending')
  await vi.waitFor(() => expect(status?.textContent).toBe('Sending your answer…'))

  // The engine did not take it: all is there again, and the next press counts.
  await act(async () => waits[0]?.(false))
  expect(waitsAt(card.container)).toEqual([])
  expect(card.container.querySelector('[data-pressed]')).toBeNull()
  expect(card.container.textContent).not.toContain('Sending')
  expect(document.activeElement).toBe(allow)
  await card.click('Don’t allow')
  expect(card.sent).toEqual([PERMISSION.once, PERMISSION.no])

  // It went, and the card takes no other press in the moment before it goes.
  await act(async () => waits[1]?.(true))
  await card.click('Allow once')
  expect(card.sent).toHaveLength(2)
  card.done()
})

/** One at a time in the same place, as the chat has them: the next one once the last has its answer. */
function InTurn({
  waiting,
  onSent,
}: {
  waiting: readonly Decision[]
  onSent: (decision: Decision, answer: string) => void
}) {
  const [at, setAt] = useState(0)
  const decision = waiting[at]
  return (
    decision &&
    createElement(DecisionCard, {
      ...{ key: decision.id, decision, account: 'Claude A', task: 'Shop', position: at + 1, count: waiting.length },
      onMove: () => {},
      onAnswer: async (answer: string) => {
        onSent(decision, answer)
        setAt(at + 1)
        return true
      },
    })
  )
}

test('a double click on Allow is for the decision that was there: the next one, which comes into its place, waits', async () => {
  const waiting = [1, 2, 3].map((n) => ({
    ...{ ...DECISION, ...PUSH, id: crypto.randomUUID() },
    ...{ title: `Publish part ${n}?`, detail: `npm publish part-${n}` },
  }))
  const sent: string[] = []
  const onSent = ({ detail }: Decision, answer: string) =>
    void sent.push(`${detail}${answer === PERMISSION.once ? '' : answer}`)
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () => root.render(createElement(InTurn, { waiting, onSent })))
  const allow = () => [...holder.querySelectorAll('button')].find((one) => one.textContent === 'Allow once') as Element
  settle()
  await pointer(allow())
  expect(holder.textContent).toContain('npm publish part-2')
  for (const count of [2, 3]) await pointer(allow(), count)
  // The system may count a double click for longer than the moment in which no press counts.
  settle()
  await pointer(allow(), 4)
  expect(sent).toEqual(['npm publish part-1'])
  // A press by itself, once the user could read what it is for.
  await pointer(allow())
  expect(sent).toEqual(['npm publish part-1', 'npm publish part-2'])
  // The keys go there as well, and no quicker.
  const byKeys = () => act(async () => (allow() as HTMLButtonElement).click())
  await byKeys()
  expect(sent).toHaveLength(2)
  settle()
  await byKeys()
  expect(sent.slice(2)).toEqual(['npm publish part-3'])
  act(() => root.unmount())
})

test('a press in the moment in which a card comes was for what stood there: it answers, hands over and picks nothing', async () => {
  const handed: string[] = []
  const handOver = { key: 'bot', name: 'Hand to Vecdo Bot', title: 'It leads it.', onPick: () => handed.push('it') }
  const permission = liveCard({ ...PUSH, about: 'Puts the shop on the server' }, undefined, { handOver })
  for (const name of ['Allow once', 'Don’t allow', 'Hand to Vecdo Bot']) await pointer(permission.named(name))
  expect([permission.sent, handed]).toEqual([[], []])
  // What only shows something is there for it at once.
  await pointer(permission.named('Command'))
  expect(permission.container.querySelector('pre')?.textContent).toBe('git push')
  settle()
  await pointer(permission.named('Allow once'))
  expect(permission.sent).toEqual([PERMISSION.once])
  permission.done()

  const question = liveCard({}, undefined, { handOver })
  await pointer(question.named('Blue'))
  // Nothing in it looks as if somebody had chosen it for the user.
  expect(question.named('Blue').getAttribute('aria-checked')).toBe('false')
  await pointer(question.named('Preview'))
  expect(question.pages).toEqual(['a-21'])
  settle()
  await pointer(question.named('Blue'))
  expect(question.named('Blue').getAttribute('aria-checked')).toBe('true')
  question.done()
})

test('the user looks at another card while an answer is on its way: it still is when they come back', async () => {
  const id = crypto.randomUUID()
  const waits: ((went: boolean) => void)[] = []
  const goes = () => new Promise<boolean>((resolve) => waits.push(resolve))
  const first = liveCard({ ...PUSH, id }, goes)
  await first.click('Allow once')
  first.done()
  // Another card takes its press.
  const other = liveCard(PUSH, goes)
  expect(waitsAt(other.container)).toEqual([])
  other.done()
  const again = liveCard({ ...PUSH, id }, goes)
  expect(waitsAt(again.container)).toEqual(['Don’t allow', 'Allow once'])
  await again.click('Allow once')
  expect(again.sent).toEqual([])
  expect(waits).toHaveLength(1)
  await act(async () => waits[0]?.(false))
  expect(waitsAt(again.container)).toEqual([])
  again.done()
})

test('an answer in own words to a permission stays in its field until it went', async () => {
  const waits: ((went: boolean) => void)[] = []
  const card = liveCard(PUSH, () => new Promise((resolve) => waits.push(resolve)))
  await card.write('မလုပ်ပါနဲ့ဦး၊ test အရင် run ပါ')
  await card.press(card.field(), 'Enter')
  await card.press(card.field(), 'Enter')
  expect(card.sent).toEqual(['မလုပ်ပါနဲ့ဦး၊ test အရင် run ပါ'])
  expect(card.field().value).toBe('မလုပ်ပါနဲ့ဦး၊ test အရင် run ပါ')
  expect(card.field().readOnly).toBe(true)
  expect(waitsAt(card.container)).toEqual(['Don’t allow', 'Allow once'])
  await act(async () => waits[0]?.(false))
  expect(card.field().value).toBe('မလုပ်ပါနဲ့ဦး၊ test အရင် run ပါ')
  expect(card.field().readOnly).toBe(false)
  card.done()
})

test('what goes to the Trash is what was ticked at the press', async () => {
  const waits: ((went: boolean) => void)[] = []
  const trash = [
    { path: '/tmp/old', bytes: 10 },
    { path: '/tmp/keep', bytes: 20 },
  ] as unknown as Decision['trash']
  const goes = () => new Promise<boolean>((resolve) => waits.push(resolve))
  const card = liveCard({ category: 'data', title: 'Move to the Trash?', trash, options: [] }, goes)
  const boxes = () => [...card.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  settle()
  await act(async () => boxes()[1]?.click())
  await card.click('Move')
  expect(card.sent).toEqual([trashOnly(['/tmp/old'])])
  expect(boxes().map(({ disabled }) => disabled)).toEqual([true, true])
  await act(async () => boxes()[1]?.click())
  await card.click('Move')
  expect(card.sent).toHaveLength(1)
  await act(async () => waits[0]?.(false))
  expect(boxes().map(({ checked, disabled }) => [checked, disabled])).toEqual([
    [true, false],
    [false, false],
  ])
  card.done()
})

test('the keys: arrows pick, Return in the words and ⌘Return anywhere send, several go in the order asked', async () => {
  const one = liveCard()
  one.named('Blue').focus()
  await one.press(one.named('Blue'), 'ArrowDown')
  expect(document.activeElement).toBe(one.named('Ember'))
  expect(one.named('Ember').getAttribute('aria-checked')).toBe('true')
  expect(one.sent).toEqual([])
  await one.press(one.named('Ember'), 'Enter', { metaKey: true })
  expect(one.sent).toEqual(['Ember'])
  one.done()

  const several = liveCard({ multiple: true })
  await several.click('Ember')
  await several.click('Blue')
  expect(several.container.textContent).toContain('2 picked. Not sent yet.')
  await several.press(several.field(), 'Enter')
  expect(several.sent).toEqual(['Blue, Ember'])
  several.done()
})

test('the page shown for a question is previewed from its card; a permission still goes with one click', async () => {
  const question = liveCard()
  expect(question.container.textContent).toContain('Three buttons')
  await question.click('Preview')
  expect(question.pages).toEqual(['a-21'])
  expect(question.sent).toEqual([])
  question.done()
  const permission = liveCard({ category: 'push', title: 'Push to the server?', detail: 'git push', options: [] })
  expect(permission.container.textContent).not.toContain('Three buttons')
  await permission.click('Allow once')
  expect(permission.sent).toEqual([PERMISSION.once])
  permission.done()
})

test('the note of the footer takes a line of its own when the pill and the buttons leave it too little room', async () => {
  const option = (label: string, description: string | null = null) => ({ label, description })
  const always = 'You allowed this 2 times. Also later in this project: cat /Users/me/Library/Logs/engine.log'
  const permission: Partial<Decision> = {
    ...{ category: 'secret', title: 'Read a password or key?', detail: 'cat /Users/me/Library/Logs/engine.log' },
    options: [
      option(PERMISSION.once),
      option(PERMISSION.forTask),
      { ...option(PERMISSION.always, always), recommended: true },
      option(PERMISSION.everything),
      option(PERMISSION.no),
    ],
  }
  const footerOf = (container: HTMLElement) =>
    [...container.querySelectorAll('p')].find((one) => one.textContent === always)?.parentElement as HTMLElement

  // Where nothing can be measured, like here without a layout, it is the row it was.
  const unmeasured = liveCard(permission)
  expect(footerOf(unmeasured.container).dataset.note).toBeUndefined()
  expect(unmeasured.container.textContent).toContain('Bypass all permissions')
  unmeasured.done()

  // A layout that only pretends: the words in one line are 620 wide, the pill 170, each button 110.
  let room = 380
  const resized: (() => void)[] = []
  const before = {
    rects: Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects'),
    offset: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'),
    client: Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth'),
    observer: globalThis.ResizeObserver,
  }
  Range.prototype.getClientRects = () => [{ width: 400 }, { width: 220 }] as unknown as DOMRectList
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.tagName === 'BUTTON' ? 110 : 170
    },
  })
  Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get: () => room })
  globalThis.ResizeObserver = class {
    constructor(onResize: () => void) {
      resized.push(onResize)
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  try {
    const card = liveCard(permission)
    // 170 + 3 × 110 and the least room of the words do not fit in 380: the words go over them, in a line of their own.
    expect(footerOf(card.container).dataset.note).toBe('line')
    // In a panel that is wide enough for all of it, they stand in one row again, as before.
    room = 1200
    await act(async () => resized.forEach((onResize) => void onResize()))
    expect(footerOf(card.container).dataset.note).toBeUndefined()
    room = 380
    await act(async () => resized.forEach((onResize) => void onResize()))
    expect(footerOf(card.container).dataset.note).toBe('line')
    card.done()
  } finally {
    if (before.rects) Object.defineProperty(Range.prototype, 'getClientRects', before.rects)
    else delete (Range.prototype as Partial<Range>).getClientRects
    if (before.offset) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', before.offset)
    if (before.client) Object.defineProperty(Element.prototype, 'clientWidth', before.client)
    globalThis.ResizeObserver = before.observer
  }
})

test('Conversation suppresses duplicate LeftCard for decisionId notices while keeping turn-end LeftCard and needsYou notices', async () => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const blocks: Block[] = [
    {
      type: 'left',
      key: 'l-question',
      id: 'c-question',
      turnId: 't1',
      left: {
        items: [
          {
            what: 'Waiting question card',
            why: 'yours.',
            leaning: 'Blue',
            reason: '',
            sure: 90,
            options: [],
            point: null,
          },
        ],
        next: 'Waiting',
        decisionId: DECISION.id,
      },
      text: '',
      open: true,
      answered: null,
      source: 'decider',
    },
    {
      type: 'left',
      key: 'l-turnend',
      id: 'c-turnend',
      turnId: 't1',
      left: {
        items: [
          {
            what: 'Merge PR #12 into main?',
            why: 'merging is yours.',
            leaning: 'yes',
            reason: '',
            sure: 85,
            options: [],
            point: null,
          },
        ],
        next: 'Optional',
        decisionId: null,
      },
      text: '',
      open: true,
      answered: null,
      source: 'decider',
    },
    {
      type: 'left',
      key: 'l-notice',
      id: 'c-notice',
      turnId: 't1',
      left: null,
      text: 'The memory of this project needs shortening.',
      open: true,
      answered: null,
      source: 'decider',
    },
  ]

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => {
      root.render(
        createElement(Conversation, {
          blocks,
          nameOf: () => ({ name: 'Claude A', account: null }),
          turn: null,
          folder: null,
          onContinue: null,
          skills: [],
          onOpenSkill: () => {},
        }),
      )
    })
    const text = container.textContent ?? ''
    expect(text).not.toContain('Waiting question card')
    expect(text).toContain('Merge PR #12 into main?')
    expect(text).toContain('The memory of this project needs shortening.')
  } finally {
    act(() => root.unmount())
  }
})
