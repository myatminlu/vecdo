// @vitest-environment jsdom
import {
  type Chat,
  type ChatEvent,
  CONTINUE,
  type Decision,
  type LeftStep,
  type TurnEvent,
  waitsWords,
} from '@vecdo/protocol'
import { act, createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { longChat, numbers } from '../../engine/test/long-chat.ts'
import { MESSAGES } from '../src/renderer/state/feed.ts'
import { KeepsPlace } from '../src/renderer/task/Earlier.tsx'
import { familyLines } from '../src/renderer/task/family.ts'
import { blocksAfter, knownOf, transcript } from '../src/renderer/task/transcript.ts'
import { account, botTask, engineOf, fillPage, openWindow, partOf, settle, taskOf } from './chat-window.ts'

// A long chat shows its last part, and what is before that when the user scrolls up: nothing of it is lost, doubled, out
// of order or shown otherwise than in the whole chat, and what waits for the user is there however far up it was asked.

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

afterEach(() => localStorage.clear())

/** All the parts of a chat, its newest first, as the window reads them one after the other. */
function partsOf(events: ChatEvent[], lines = false) {
  const parts = [partOf(events, events.length, { messages: MESSAGES, lines })]
  while ((parts.at(-1)?.start ?? 0) > 0)
    parts.push(partOf(events, parts.at(-1)?.start ?? 0, { messages: MESSAGES, lines }))
  return parts
}

test('each part of a chat shows exactly what the whole chat shows from there on', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    // Its last turn has reached a limit, for which the chat waits now.
    const events = longChat(`chat-${seed}`, 121, seed)
    const whole = transcript(events)
    expect(whole.findLast(({ type }) => type === 'note')).toMatchObject({ note: { kind: 'notice' } })
    expect(whole.some((block) => block.type === 'note' && block.note.kind === 'waits' && !block.note.over)).toBe(true)
    let read: ChatEvent[] = []
    const parts = partsOf(events)
    expect(parts.length).toBeGreaterThan(3)
    for (const { start, before, events: some } of parts) {
      read = [...some, ...read]
      const shown = blocksAfter(transcript(knownOf({ before, events: read })), start)
      expect(shown).toEqual(blocksAfter(whole, start))
    }
    expect(blocksAfter(transcript(read), 0)).toEqual(whole)
  }
})

/** The notes of a chat as what Vecdo tells of steps: what was left out, some of it again, and what went on since. */
function tellsOfSteps(events: ChatEvent[], seed: number): ChatEvent[] {
  const random = numbers(seed)
  const shown: LeftStep[] = []
  return events.map((one) => {
    if (one.event.type !== 'notice') return one
    const did = shown.filter(() => random(3) === 0)
    if (did.length > 0 && random(2) === 0)
      return { ...one, event: { ...one.event, did: did.map((step) => ({ ...step, ended: 'well', byWords: true })) } }
    const steps = Array.from(
      { length: 1 + random(3) },
      (): LeftStep => ({
        ...{
          id: crypto.randomUUID(),
          chatId: one.chatId,
          workspaceId: 'w',
          task: 'Task',
          project: 'shop',
          by: 'words',
        },
        ...{ title: 'Push?', detail: `step ${random(5)}`, why: 'Your words do not ask for it.' },
      }),
    )
    shown.push(...steps)
    const asks = steps.filter(() => random(3) > 0).map(({ id }) => id)
    return { ...one, event: { ...one.event, steps, asks } }
  })
}

test('what was left out, and what came of it, shows in each part of a chat as in the whole chat', () => {
  for (const seed of [1, 2, 3]) {
    const events = tellsOfSteps(longChat(`chat-${seed}`, 121, seed), seed)
    const whole = transcript(events)
    const cards = whole.flatMap((block) => (block.type === 'steps' ? [block] : []))
    // Cards of which something went on, came again or is not the newest any more, and lines of what was done.
    expect(cards.filter(({ did }) => Object.keys(did).length > 0).length).toBeGreaterThan(3)
    expect(cards.filter(({ again }) => again.length > 0).length).toBeGreaterThan(3)
    expect(cards.at(-1)?.again).toEqual([])
    expect(whole.filter(({ type }) => type === 'did').length).toBeGreaterThan(3)
    let read: ChatEvent[] = []
    for (const { start, before, events: some } of partsOf(events)) {
      read = [...some, ...read]
      expect(blocksAfter(transcript(knownOf({ before, events: read })), start)).toEqual(blocksAfter(whole, start))
    }
  }
})

test('each part of a task shows in its main chat exactly what all of the task shows there from then on', () => {
  const member = { number: 1, task: taskOf('task', 'Task', {}, 'main') } as Parameters<typeof familyLines>[0]
  for (const seed of [6, 7, 8]) {
    const events = longChat('task', 150, seed)
    const whole = familyLines(member, events, new Map())
    let read: ChatEvent[] = []
    const parts = partsOf(events, true)
    expect(parts.length).toBeGreaterThan(1)
    for (const { start, before, events: some } of parts) {
      read = [...some, ...read]
      const shown = familyLines(member, knownOf({ before, events: read }), new Map(), start)
      expect(shown).toEqual(whole.filter(({ seq }) => seq > start))
    }
  }
})

const EARLIER = 'Show earlier messages'

test('what is before the last part comes at a press, each message once and in order, until the chat begins', async () => {
  const events = longChat('long', 90)
  const engine = engineOf({ tasks: [taskOf('long', 'long')], events: { long: events } })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('long')
  const questions = () =>
    [...window.holder.querySelectorAll('[data-message]')].flatMap(
      (one) => one.textContent?.match(/Question \d+/)?.[0].slice(9) ?? [],
    )
  const has = (words: string) => [...window.holder.querySelectorAll('button')].some((one) => one.textContent === words)
  const last = questions()
  expect(last.at(-1)).toBe('90')
  expect(last.length).toBeLessThan(MESSAGES)
  expect(has(EARLIER)).toBe(true)
  for (let press = 0; press < 20 && has(EARLIER); press++) {
    const before = questions()
    window.button(EARLIER).focus()
    // What the agent says meanwhile comes in at the end.
    engine.comes('long', 'now', { type: 'text.delta', text: `while ${press} ` })
    await window.press(EARLIER)
    await settle()
    const now = questions()
    expect(now.length).toBeGreaterThanOrEqual(before.length)
    // What was there stays as it was.
    expect(now.slice(-before.length)).toEqual(before)
  }
  expect(questions()).toEqual(Array.from({ length: 90 }, (_, n) => String(n + 1)))
  expect(window.holder.textContent).toContain('while 0 while 1 ')
  // The keys and a screen reader are where the button was.
  expect(document.activeElement?.textContent).toBe('The chat begins here')
  expect(document.activeElement?.getAttribute('role')).toBe('status')
})

test('earlier messages that cannot be read say why, and come with another try', async () => {
  const engine = engineOf({ tasks: [taskOf('long', 'long')], events: { long: longChat('long', 90) } })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('long')
  const read = engine.client.part.bind(engine.client)
  engine.client.part = async () => {
    throw new Error('The connection to the engine closed')
  }
  await window.press(EARLIER)
  await settle()
  const alert = () => window.holder.querySelector('[role="alert"]')?.textContent
  expect(alert()).toBe('The earlier messages could not be read: The connection to the engine closed')
  const before = window.messages().length
  engine.client.part = read
  await window.press('Try again')
  await settle()
  expect(alert()).toBeUndefined()
  expect(window.messages().length).toBeGreaterThan(before)
})

test('a question that was asked far above the last part waits for the user in its card', async () => {
  const events = longChat('long', 90)
  const asked: Decision = {
    ...{ id: 'far-up', chatId: 'long', turnId: events[0]?.turnId ?? '', accountId: account.id, category: 'question' },
    ...{ title: 'Which prices count?', about: null, detail: 'Asked at the beginning', multiple: false, answer: null },
    ...{ options: [{ label: 'With tax', description: null }], status: 'waiting', createdAt: 1, answeredAt: null },
    ...{ byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  }
  const early = events.find(({ event }) => event.type === 'tool.started')
  if (early) early.event = { type: 'decision.asked', decisionId: asked.id, title: asked.title }
  const engine = engineOf({
    ...{ tasks: [taskOf('long', 'long', { status: 'waiting' })], events: { long: events } },
    answers: { 'decision.list': ({ status }) => (status === 'answered' ? [] : [asked]) },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('long')
  const card = window.holder.querySelector('section[aria-label="Which prices count?"]')
  expect(card?.textContent).toContain('Asked at the beginning')
  await window.press('With tax')
  await window.press('Send')
  expect(engine.asked.filter(({ method }) => method === 'decision.answer').map(({ params }) => params)).toEqual([
    { id: 'far-up', answer: 'With tax' },
  ])
})

test('a long chat that a limit stopped says for what it waits, also while its beginning is not read', async () => {
  const events = longChat('long', 90)
  const adds = (event: TurnEvent) =>
    events.push({ chatId: 'long', seq: events.length + 1, turnId: 'limited', at: Date.now(), event })
  const failure = { reason: 'limit', message: 'You have hit your limit' } as const
  const waits = { type: 'turn.waits', accountId: account.id, until: Date.now() + 3 * 3_600_000 } as const
  adds({ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'Round them' })
  adds({ type: 'text.delta', text: 'Half of them are' })
  adds({ type: 'turn.failed', ...failure })
  adds(waits)
  const lastTurn = { id: 'limited', accountId: account.id, model: 'opus', effort: null, createdAt: 1 }
  const limited = { ...lastTurn, status: 'failed', failure } as unknown as Chat['lastTurn']
  const engine = engineOf({
    tasks: [taskOf('long', 'long', { status: 'failed', lastTurn: limited })],
    events: { long: events },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('long')
  /** How often these words stand in the chat. */
  const count = (words: string) => (window.holder.textContent?.split(words).length ?? 0) - 1
  const buttons = () => [...window.holder.querySelectorAll('button')].map((one) => one.textContent)
  expect(buttons()).toContain(EARLIER)
  expect(count(waitsWords(waits, account.label))).toBe(1)
  // It goes on by itself, so there is nothing to press.
  expect(buttons()).not.toContain('Continue')

  // The line changes where it stands, and only what is kept for the user goes on with their own press.
  const kept = { ...waits, waitsFor: 'kept' } as const
  engine.comes('long', 'limited', kept)
  await settle()
  expect([count(waitsWords(waits, account.label)), count(waitsWords(kept, account.label))]).toEqual([0, 1])
  await window.press(EARLIER)
  await settle()
  expect(count(waitsWords(kept, account.label))).toBe(1)
  await window.press('Continue')
  expect(engine.turns()).toMatchObject([{ chatId: 'long', text: CONTINUE }])

  // Once it has gone on, it waits for nothing any more.
  const goesOn = { type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: CONTINUE } as const
  engine.comes('long', 'next', goesOn)
  await settle()
  expect([count(waitsWords(kept, account.label)), count(`${account.label} reached its limit at`)]).toEqual([0, 1])
  expect(buttons()).not.toContain('Continue')
})

test('a main chat does not wait for a task of which nothing comes', async () => {
  const tasks = [taskOf('main', 'main'), taskOf('one', 'one', {}, 'main'), taskOf('two', 'two', {}, 'main')]
  const events = Object.fromEntries(['main', 'one', 'two'].map((id) => [id, longChat(id, 20)]))
  const engine = engineOf({ tasks, events })
  const read = engine.client.part.bind(engine.client)
  engine.client.part = (chatId, ...rest) => (chatId === 'two' ? new Promise(() => {}) : read(chatId, ...rest))
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('main')
  await vi.waitFor(() => expect(window.holder.textContent).toContain('Question 20'))
  expect(window.messages().length).toBeGreaterThan(20)
})

test('the words of the user that Vecdo Bot passed on open its chat where they wrote them, also far above its last part', async () => {
  const bot = longChat('bot', 90)
  const passes = [{ chatId: 'bot', seq: 1, at: bot[0]?.at ?? 0, text: 'Question 1' }]
  const told = { type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'Go on' } as const
  const engine = engineOf({
    tasks: [taskOf('prices', 'Prices', {}, 'bot'), botTask()],
    events: {
      bot,
      prices: [
        { chatId: 'prices', seq: 1, turnId: 'told', at: 2, event: { ...told, byTask: true, byBot: true, passes } },
      ],
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const goesTo = vi.spyOn(Element.prototype, 'scrollIntoView')
  onTestFinished(() => goesTo.mockRestore())
  const shows = () => (goesTo.mock.contexts.at(-1) as Element | undefined)?.getAttribute('data-message')
  await window.open('Prices')
  expect(window.holder.textContent).toContain('You, to Vecdo Bot')
  await window.press('Show where it was said')
  await vi.waitFor(() => expect(shows()).toBe('1'))
  // The bot has the whole of it, and what came before the end of its chat is there now.
  expect(window.messages()[0]).toBe('1')
  expect(window.holder.textContent).toContain('Question 90')
})

test('an engine from before the parts gives the window all of a chat, and nothing says that there is more', async () => {
  const events = longChat('long', 90)
  const window = await openWindow(engineOf({ tasks: [taskOf('long', 'long')], events: { long: events }, parts: false }))
  onTestFinished(window.close)
  await window.open('long')
  expect(window.holder.textContent).toContain('Question 1')
  expect(window.holder.textContent).toContain('Question 90')
  expect(window.holder.textContent).not.toContain(EARLIER)
})

test('a chat whose end fills the window only with several parts reads them once, not with each step of its agent', async () => {
  // A layout that only pretends: the box is 900 high, a message 60 and any other line 24.
  const isBox = (one: Element) => [...one.children].some((child) => child.hasAttribute('data-copy-area'))
  const heightOf = (box: Element) =>
    [...(box.querySelector('[data-copy-area]')?.children ?? [])]
      .map((one) => (one.hasAttribute('data-message') ? 60 : 24))
      .reduce((all, height) => all + height, 0)
  const tops = new WeakMap<Element, number>()
  const layout: PropertyDescriptorMap & ThisType<HTMLElement> = {
    clientHeight: {
      get: function () {
        return isBox(this) ? 900 : 0
      },
    },
    scrollHeight: {
      get: function () {
        return isBox(this) ? heightOf(this) : 0
      },
    },
    scrollTop: {
      get: function () {
        return tops.get(this) ?? 0
      },
      set: function (top: number) {
        tops.set(this, Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight)))
      },
    },
  }
  for (const [name, of] of Object.entries(layout))
    Object.defineProperty(HTMLElement.prototype, name, { ...of, configurable: true })
  onTestFinished(() => {
    for (const name of Object.keys(layout)) Reflect.deleteProperty(HTMLElement.prototype, name)
  })
  // An agent that has worked for hours, with 300 events between its words.
  const events: ChatEvent[] = []
  const adds = (event: TurnEvent) =>
    events.push({ chatId: 'long', seq: events.length + 1, turnId: 'turn', at: events.length, event })
  adds({ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'Do all of it' })
  for (let step = 0; step < 6_000; step++) {
    if (step % 100 === 0) adds({ type: 'text.delta', text: `Now part ${step / 100}.` })
    adds({ type: 'thinking', text: `**Looking**\n\nat row ${step}` })
    adds({ type: 'tool.started', id: `${step}`, kind: 'command', title: `row ${step}` })
    adds({ type: 'tool.finished', id: `${step}`, ok: true })
  }
  const engine = engineOf({ tasks: [taskOf('long', 'long', { status: 'running' })], events: { long: events } })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('long')
  const goesOn = async (steps: number) => {
    for (let step = 0; step < steps; step++) {
      const id = crypto.randomUUID()
      const does = { type: 'tool.started', id, kind: 'command', title: 'one more' } as const
      engine.comes('long', 'turn', does, { type: 'tool.finished', id, ok: true })
      await settle(20)
    }
  }
  await goesOn(5)
  const [shown, sent] = [window.messages(), engine.sent.get('long') ?? 0]
  expect(shown.length).toBeGreaterThan(20)
  expect(sent).toBeLessThan(events.length)
  await goesOn(20)
  expect(window.messages()).toEqual(shown)
  // Only what is new has come.
  expect(engine.sent.get('long')).toBe(sent + 2 * 20)
})

test('what the user reads stays where it is while earlier messages come in above it', () => {
  // A layout that only pretends: every message is 20 high.
  const box = createRef<HTMLDivElement>()
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const measured = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const at = this.parentElement?.hasAttribute('data-copy-area')
      ? [...this.parentElement.children].indexOf(this)
      : null
    const top = at === null ? 0 : at * 20 - (box.current?.scrollTop ?? 0)
    return { top, bottom: top + 20 } as DOMRect
  }
  onTestFinished(() => {
    if (measured) Object.defineProperty(Element.prototype, 'getBoundingClientRect', measured)
    act(() => root.unmount())
    holder.remove()
  })
  const draw = (messages: string[]) =>
    act(() =>
      root.render(
        createElement(
          'div',
          { ref: box },
          createElement(
            KeepsPlace,
            { box, of: 'chat', first: messages[0] } as never,
            createElement(
              'div',
              { 'data-copy-area': true },
              messages.map((message) => createElement('p', { key: message }, message)),
            ),
          ),
        ),
      ),
    )
  const seen = () =>
    [...(box.current?.querySelectorAll('p') ?? [])].find((one) => one.getBoundingClientRect().bottom > 0)?.textContent
  draw(['d', 'e', 'f', 'g'])
  if (box.current) box.current.scrollTop = 30
  expect(seen()).toBe('e')
  draw(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  expect(box.current?.scrollTop).toBe(90)
  expect(seen()).toBe('e')
  // What comes at the end moves nothing.
  draw(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
  expect(box.current?.scrollTop).toBe(90)
})
