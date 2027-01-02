// @vitest-environment jsdom
import {
  type ChatEvent,
  type Decision,
  MARK_DONE,
  type MarkedDone,
  STATUS_FENCE,
  type TurnEvent,
} from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { account, botTask, engineOf, fillPage, openWindow, reads, settle, taskOf } from './chat-window.ts'
import { asking } from './states.ts'

// "When the user has scrolled up and reads, do not scroll down by itself when something new comes", as the owner asked on
// 2027-01-01: within 48 px of its end a chat went down with each new word, so nobody could read a line further up while an
// agent worked. Here the whole window runs, in which every chat has to do the same. What a wheel, a key and the height of a
// picture do is in at-end.test.ts.

/** What the browser tells of the heights of these parts, once a frame. */
const looks = new Map<Element, Set<() => void>>()
/** How high the box of a chat is. */
let high = 600
/** A layout that only pretends: 40 letters are a line of 20 px. */
const isBox = (one: Element) => [...one.children].some((child) => child.hasAttribute('data-copy-area'))
const heightOf = (box: Element) =>
  [...(box.querySelector('[data-copy-area]')?.children ?? [])].reduce(
    (all, one) => all + 20 * (1 + Math.ceil((one.textContent ?? '').length / 40)),
    0,
  )
const tops = new WeakMap<Element, number>()
const layout: PropertyDescriptorMap & ThisType<HTMLElement> = {
  clientHeight: {
    get: function () {
      return isBox(this) ? high : 0
    },
  },
  scrollHeight: {
    get: function () {
      return isBox(this) ? heightOf(this) : 0
    },
  },
  scrollTop: {
    get: function () {
      return Math.max(0, Math.min(tops.get(this) ?? 0, this.scrollHeight - this.clientHeight))
    },
    set: function (top: number) {
      tops.set(this, Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight)))
    },
  },
  scrollTo: {
    value: function (to: ScrollToOptions) {
      this.scrollTop = to.top ?? 0
    },
  },
}

beforeAll(async () => {
  globalThis.ResizeObserver = class {
    readonly changed: () => void
    constructor(changed: () => void) {
      this.changed = changed
    }
    observe(part: Element) {
      looks.set(part, (looks.get(part) ?? new Set()).add(this.changed))
    }
    unobserve(part: Element) {
      looks.get(part)?.delete(this.changed)
    }
    disconnect() {
      for (const told of looks.values()) told.delete(this.changed)
    }
  } as unknown as typeof ResizeObserver
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

beforeEach(() => {
  high = 600
  for (const [name, of] of Object.entries(layout))
    Object.defineProperty(HTMLElement.prototype, name, { ...of, configurable: true })
})
afterEach(() => {
  for (const name of Object.keys(layout)) Reflect.deleteProperty(HTMLElement.prototype, name)
  localStorage.clear()
})

// The answers of a card are kept while the app runs, so each test has a chat of its own.
let run = 0
const LINES = 'One more line of what it found, in which a user reads. '

/** Each chat that the app shows: the one of a task, and the one of Vecdo Bot. */
const CHATS = [
  ['a task', () => taskOf(`list-${++run}`, 'The long list')],
  ['Vecdo Bot', () => botTask()],
] as const

/** One of them on the screen, at its end. `works`: its agent is in the middle of an answer. `last`: what it said last. */
async function shows(
  task: Task,
  { works = true, last = '', answers = {} as Parameters<typeof engineOf>[0]['answers'] },
) {
  const { id } = task.chat
  const events: ChatEvent[] = []
  const adds = (turnId: string, ...all: TurnEvent[]) => {
    for (const event of all)
      events.push({ chatId: id, seq: events.length + 1, turnId, at: 1_000 + events.length, event })
  }
  const begins = (text: string) =>
    ({ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text }) as const
  for (let n = 1; n <= 12; n++)
    adds(`turn-${n}`, begins(`Question ${n}`), { type: 'text.delta', text: LINES.repeat(4) }, { type: 'turn.finished' })
  adds('now', begins('And now?'), { type: 'text.delta', text: last || LINES.repeat(3) })
  if (!works) adds('now', { type: 'turn.finished' })
  const status = works ? 'running' : 'finished'
  const chat = { ...task.chat, status, lastTurn: { ...task.chat.lastTurn, id: 'now', status } } as Task['chat']
  if (!works && last) chat.state = asking('Which colour?', Date.now() - 60_000, 1)
  const bot = botTask()
  // One that the bot leads asks in its chat.
  const tasks = id === bot.chat.id ? [{ ...bot, chat }, taskOf('led', 'The login', {}, id)] : [bot, { ...task, chat }]
  const engine = engineOf({ tasks, events: { [id]: events }, ...(answers ? { answers } : {}) })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open(chat.title)
  const box = [...window.holder.querySelectorAll<HTMLElement>('*')].find(isBox)
  if (!box) throw new Error('No chat shows')
  /** The browser draws: it tells the heights that are others now. */
  const frame = () =>
    act(() => {
      for (const [part, told] of looks)
        if (part === box || part.parentElement === box) for (const tells of told) tells()
    })
  frame()
  const way = () => window.holder.querySelector<HTMLElement>('button[title="Go to the latest message"]')
  return {
    ...{ ...window, engine, box, way },
    below: () => box.scrollHeight - box.scrollTop - box.clientHeight,
    /** The user moves the chat by so much. */
    goes: (by: number) => {
      box.scrollTop += by
      act(() => void box.dispatchEvent(new Event('scroll')))
    },
    /** What its agent does and says next. */
    comes: async (...more: TurnEvent[]) => {
      act(() => engine.comes(id, 'now', ...more))
      await settle()
      frame()
    },
    /** The composer, or a card over it, gets higher or lower. */
    lower: (by: number) => {
      high -= by
      frame()
    },
  }
}

const says = (words = LINES): TurnEvent => ({ type: 'text.delta', text: words })

test.each(CHATS)(
  'in the chat of %s whoever goes up a little reads on there while its agent writes',
  async (_, task) => {
    const { box, below, goes, comes, way } = await shows(task(), {})
    expect(box.scrollHeight).toBeGreaterThan(1_500)
    expect(below()).toBe(0)
    await comes(says(LINES.repeat(2)))
    expect(below()).toBe(0)
    expect(way()).toBeNull()
    for (const by of [-10, -40, -300]) {
      goes(by)
      const { scrollTop } = box
      // Words, a step, and the end of the answer, after which its steps fold.
      await comes(says(LINES.repeat(2)))
      await comes({ type: 'tool.started', id: `step${by}`, kind: 'command', title: 'pnpm test' })
      await comes({ type: 'tool.finished', id: `step${by}`, ok: true }, says(LINES.repeat(2)))
      expect(box.scrollTop).toBe(scrollTop)
      // There is a way back, which it goes only when they press it. From then on it follows again.
      act(() => way()?.click())
      expect(below()).toBe(0)
      expect(way()).toBeNull()
      await comes(says(LINES.repeat(2)))
      expect(below()).toBe(0)
    }
    goes(-40)
    const { scrollTop } = box
    await comes({ type: 'turn.finished' })
    expect(box.scrollTop).toBe(scrollTop)
  },
)

test.each(CHATS)(
  'in the chat of %s a question and its card move nothing that they read further up',
  async (_, task) => {
    const its = await shows(task(), {})
    const { box, below, goes, lower, engine } = its
    const question = {
      ...{ id: crypto.randomUUID(), chatId: engine.stored.has('led') ? 'led' : [...engine.stored.keys()].at(-1) },
      ...{ turnId: 'now', accountId: account.id, category: 'question', title: 'Which one?', about: null, detail: null },
      ...{ options: [], multiple: false, status: 'waiting', answer: null, answeredAt: null, createdAt: Date.now() },
      ...{ byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
    } as unknown as Decision
    const asks = async (decision: Decision, by: number) => {
      act(() => engine.decides(decision))
      await settle()
      lower(by)
    }
    await asks(question, 180)
    expect(its.holder.textContent).toContain('Which one?')
    expect(below()).toBe(0)
    goes(-30)
    const { scrollTop } = box
    await asks({ ...question, status: 'answered', answer: 'The first' } as Decision, -180)
    await asks({ ...question, id: crypto.randomUUID(), title: 'And which then?' }, 180)
    expect(its.holder.textContent).toContain('And which then?')
    expect(box.scrollTop).toBe(scrollTop)
  },
)

test.each(CHATS)('in the chat of %s what comes meanwhile is a number on the way back', async (_, task) => {
  const { goes, comes, way, below } = await shows(task(), { works: false })
  goes(-20)
  // Nothing came and the end is near: nobody needs a way there.
  expect(way()).toBeNull()
  await comes({ type: 'notice', text: 'GitHub says that it is green.' })
  expect(way()?.textContent).toContain('1 new')
  await comes({ type: 'notice', text: 'And that it was merged.' })
  expect(way()?.textContent).toContain('2 new')
  goes(below())
  expect(way()).toBeNull()
  goes(-400)
  expect(way()?.textContent).toBe('Latest')
})

test.each(CHATS)('in the chat of %s a message of their own goes to the end', async (_, task) => {
  const { goes, below, types, press } = await shows(task(), { works: false })
  goes(-500)
  types('And what is next?')
  await press('Send')
  await settle()
  expect(below()).toBe(0)
})

test.each(CHATS)(
  'in the chat of %s what they answer pulls nobody who went up while it was on its way',
  async (name, task) => {
    const points = [{ text: 'Which colour?', options: ['Blue', 'Green'], recommended: 'Blue' }]
    const status = JSON.stringify({ decide: { title: 'Yours', items: points } })
    for (const goesUp of [true, false]) {
      const { promise, resolve } = Promise.withResolvers<object>()
      const { box, below, goes, comes, holder, engine, types } = await shows(task(), {
        ...{ works: false, last: `Built.\n\n\`\`\`${STATUS_FENCE}\n${status}\n\`\`\`` },
        answers: { 'turn.start': () => promise },
      })
      const press = (words: string) => {
        const all = [...holder.querySelectorAll('button')]
        const button = all.find((one) => [one.textContent ?? '', one.ariaLabel].some((says) => says?.startsWith(words)))
        if (!button) throw new Error(`There is no "${words}"`)
        reads()
        return act(async () => button.click())
      }
      // To a task from the card of what it asks, and to the bot, which has none, from the composer.
      if (name === 'Vecdo Bot') types('Take the blue one')
      else await press('Blue')
      await press('Send')
      await settle()
      expect(engine.turns()).toHaveLength(1)
      if (goesUp) goes(-200)
      const { scrollTop } = box
      await act(async () => resolve({}))
      await comes({ type: 'notice', text: LINES.repeat(4) })
      if (goesUp) expect(box.scrollTop).toBe(scrollTop)
      else expect(below()).toBe(0)
    }
  },
)

test('that a task is marked as done shows at the end, and pulls nobody who went up while it was on its way', async () => {
  const status = JSON.stringify({ decide: { title: 'Yours', items: [{ text: 'Which colour?', options: ['Blue'] }] } })
  for (const goesUp of [true, false]) {
    const { promise, resolve } = Promise.withResolvers<MarkedDone>()
    const task = taskOf(`list-${++run}`, 'The long list')
    const { box, below, goes, comes, press } = await shows(task, {
      ...{ works: false, last: `Built.\n\n\`\`\`${STATUS_FENCE}\n${status}\n\`\`\`` },
      answers: { 'chat.done': () => promise },
    })
    // They read further up, and press it beside the message box. The line of it has Undo.
    goes(-500)
    await press(MARK_DONE)
    if (goesUp) goes(-200)
    const { scrollTop } = box
    await act(async () => resolve({ done: [{ id: task.chat.id, at: 9 }], left: [], asks: [] }))
    await comes({ type: 'notice', text: 'You marked this as done.', enough: { on: true, left: [], pressed: true } })
    if (goesUp) expect(box.scrollTop).toBe(scrollTop)
    else expect(below()).toBe(0)
  }
})
