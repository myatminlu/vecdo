// @vitest-environment jsdom
import {
  atTime,
  type Chat,
  type ChatEvent,
  CONTINUE,
  type Decision,
  type GoesOn,
  PERMISSION,
  type Project,
  STATUS_FENCE,
  type TaskState,
  type TurnEvent,
} from '@vecdo/protocol'
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { keep, useAllKept, useKept } from '../src/renderer/task/left-answers.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import {
  account,
  botTask,
  engineOf,
  fillPage,
  openWindow,
  project,
  reads,
  SETTINGS,
  settle,
  stopsClock,
  taskOf,
} from './chat-window.ts'
import { asking, stands } from './states.ts'

// All that waits for the user is answered on one page: who gave work to many tasks and comes back finds the cards of all
// their chats there, and an answer counts the same as in its chat. Here the whole window runs over a played engine. Which
// task stands where is in needs-you.test.ts.

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

// The answers of a card are kept while the app runs, so each test has chats of its own.
let run = 0
const idOf = (name: string) => `${name}-${run}`
afterEach(() => {
  localStorage.clear()
  run++
})

const NOW = Date.now()
const COLOUR = { text: 'Which colour?', options: ['Blue', 'Green'], recommended: 'Blue' }
const FONT = { text: 'Which font?', options: ['Inter', 'Serif'], recommended: 'Inter' }
const SEND = { text: 'Send it to all customers now?', options: ['Yes', 'Not yet'], recommended: 'Not yet' }
const office: Project = { ...project, id: 'office', name: 'office', path: '/Users/me/office' }

interface Played {
  task: Task
  events: ChatEvent[]
}
/** The events of the last turn of a chat, after which its agent waits. */
const eventsOf = (id: string, ...events: TurnEvent[]): ChatEvent[] =>
  events.map((event, n) => ({ chatId: id, seq: n + 1, turnId: `turn-${id}`, at: NOW - 60_000 + n, event }))
const user: TurnEvent = { type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'Build it' }

/** A task whose answer asks these at its end. `state`: more of how it stands, like that it goes on by itself. */
function asks(
  name: string,
  points: object[],
  state: Partial<TaskState> = {},
  more: { projectId?: string; first?: TurnEvent[] } = {},
): Played {
  const id = idOf(name)
  const at = NOW - 60_000
  const status = { done: { title: 'Done', items: ['It'] }, decide: { title: 'Yours', items: points } }
  const text = `I built the ${name}.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify(status)}\n\`\`\``
  const [first] = points as { text: string }[]
  return {
    task: taskOf(
      id,
      `The ${name}`,
      { state: { ...asking(first?.text ?? '', at, points.length), ...state } },
      null,
      more.projectId,
    ),
    events: eventsOf(id, user, ...(more.first ?? []), { type: 'text.delta', text }, {
      type: 'turn.finished',
    } as TurnEvent),
  }
}
const GOES_ON_AT = NOW + 14 * 60_000
const goesOn = (name: string, ...numbers: number[]): GoesOn => ({
  at: GOES_ON_AT,
  turnId: `turn-${idOf(name)}`,
  asks: numbers,
})

/** A task whose agent waits for an answer in the middle of its work. */
function waits(name: string, title: string, lead: string | null = null): Played {
  const id = idOf(name)
  const state = stands('needs', { waitsFor: 'answer', detail: title, at: NOW - 30_000 })
  return {
    task: taskOf(id, `The ${name}`, { status: 'waiting', waitingFor: { title } as Chat['waitingFor'], state }, lead),
    events: eventsOf(id, user, { type: 'text.delta', text: `I looked at the ${name} first.` }),
  }
}
const decision = (name: string, title: string, fields: Partial<Decision> = {}): Decision => ({
  ...{ id: `ask-${idOf(name)}`, chatId: idOf(name), turnId: `turn-${idOf(name)}`, title },
  ...{ accountId: account.id, category: 'question' },
  ...{ about: null, detail: null, options: [], multiple: false, status: 'waiting', answer: null, answeredAt: null },
  ...{ createdAt: NOW - 30_000, byVecdo: false, byDecider: false, deciding: false, trash: null, also: [] },
  ...{ consequence: null, ...fields },
})

/** The window on the page of the Decision Box, with these tasks. */
async function pageOf(
  played: Played[],
  waiting: Decision[] = [],
  answers: Record<string, (params: Record<string, unknown>) => unknown> = {},
) {
  const engine = engineOf({
    tasks: played.map(({ task }) => task),
    events: Object.fromEntries(played.map(({ task, events }) => [task.chat.id, events])),
    answers: {
      'project.list': () => [project, office],
      'decision.list': ({ status }) => (status === 'answered' ? [] : waiting),
      ...answers,
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.press('Open')
  await settle()
  const { holder } = window
  /** The place of a task on the page, with its cards or with its line. */
  const section = (title: string) => {
    const found = [...holder.querySelectorAll<HTMLElement>('[data-needs]')].find(
      (one) => one.getAttribute('aria-label') === title || lineOf(one)[1]?.textContent === title,
    )
    if (!found) throw new Error(`"${title}" does not stand there: ${holder.textContent}`)
    return found
  }
  const choice = (title: string, option: string) => {
    const found = [...section(title).querySelectorAll('button')].find(({ textContent }) =>
      textContent?.startsWith(option),
    )
    if (!found) throw new Error(`No "${option}" in "${title}"`)
    return found
  }
  return {
    ...{ ...window, engine, section },
    /** The tasks as they stand on it, those that need nobody any more with what their line says. */
    tasks: () =>
      [...holder.querySelectorAll<HTMLElement>('[data-needs]')].map((one) => {
        const [, name, since] = lineOf(one)
        return one.getAttribute('aria-label') ?? `${name?.textContent}: ${since?.textContent}`
      }),
    /** The groups with how many need the user. */
    groups: () => [...holder.querySelectorAll('h2')].map(({ parentElement: head }) => head?.textContent ?? ''),
    /** What the bar over the end of the page says. */
    bar: () => /Your answers in \d+ cards are not sent yet/.exec(holder.textContent ?? '')?.[0] ?? null,
    /** What the user picks after they had the time to read it. */
    pick: (title: string, option: string) => {
      reads()
      return act(async () => choice(title, option).click())
    },
    /** The second half of a double click, on what stands there by then. */
    again: (title: string, option: string) =>
      act(async () => void choice(title, option).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))),
    /** Types into the field of a card, with the keys in it. */
    writes: (title: string, words: string) => {
      const field = section(title).querySelector('textarea')
      if (!field) throw new Error(`No field in "${title}"`)
      act(() => {
        field.focus()
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, words)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
      return field
    },
    /** How often a request was sent, with what. */
    sent: (method: string) => engine.asked.filter((one) => one.method === method).map(({ params }) => params),
  }
}
/** The parts of the line of a task that does not need them any more: its mark, its name and what became of it. */
const lineOf = (task: Element) => [...(task.firstElementChild?.children ?? [])]
/** A press in the first half second is not meant for what stands there now. */
const looked = () => settle(MEANT_MS + 60)

test('what they picked in several tasks goes with one press, each to its own task, and nothing moves away', async () => {
  const page = await pageOf([asks('shelf', [COLOUR]), asks('letter', [SEND]), asks('menu', [FONT])])
  expect(page.tasks()).toEqual(['The shelf', 'The letter', 'The menu'])
  // What the agent said stands before its question, so that nobody has to open the chat for that.
  expect(page.section('The shelf').textContent).toContain('I built the shelf.')

  await page.pick('The shelf', 'Green')
  // One card has its own Send.
  expect(page.bar()).toBeNull()
  await page.pick('The letter', 'Not yet')
  expect(page.bar()).toBe('Your answers in 2 cards are not sent yet')
  expect(page.engine.turns()).toEqual([])

  await looked()
  await page.press('Send all')
  await settle()
  expect(page.engine.turns().map(({ chatId, accountId, model }) => [chatId, accountId, model])).toEqual([
    [idOf('shelf'), account.id, 'opus'],
    [idOf('letter'), account.id, 'opus'],
  ])
  const [first, second] = page.engine.turns()
  expect([first?.text, second?.text]).toEqual([expect.stringContaining('Green'), expect.stringContaining('Not yet')])
  expect(first?.text).not.toContain('Blue')

  page.engine.chat(idOf('letter'), { status: 'running', state: stands('works') })
  await settle()
  expect(page.tasks()).toEqual(['The shelf', 'The letter: Goes on now', 'The menu'])
  expect(page.groups()).toEqual(['Waits for you2'])
  expect(page.bar()).toBeNull()
})

test('an answer that they are changing does not go with the others: neither the one before nor a half new one', async () => {
  const page = await pageOf([asks('shelf', [COLOUR]), asks('letter', [SEND]), asks('menu', [FONT])])
  await page.pick('The shelf', 'Blue')
  await page.pick('The letter', 'Not yet')
  await page.pick('The menu', 'Serif')
  expect(page.bar()).toBe('Your answers in 3 cards are not sent yet')
  await page.press('Change', page.section('The shelf'))
  expect(page.bar()).toBe('Your answers in 2 cards are not sent yet')
  const field = page.writes('The shelf', 'Green, but')
  await looked()
  await page.press('Send all')
  await settle()
  expect(page.engine.turns().map(({ chatId }) => chatId)).toEqual([idOf('letter'), idOf('menu')])
  expect([field.isConnected, field.value]).toEqual([true, 'Green, but'])
})

test('a double click answers one thing, and not the next one that comes into its place', async () => {
  const page = await pageOf([asks('shelf', [COLOUR, FONT, SEND])])
  const answered = () =>
    [...page.section('The shelf').querySelectorAll('[data-dot]')].map(
      (dot) => dot.getAttribute('data-answered') !== null,
    )
  await page.pick('The shelf', 'Blue')
  await page.again('The shelf', 'Inter')
  expect(answered()).toEqual([true, false, false])
  await page.pick('The shelf', 'Skip')
  await page.again('The shelf', 'Skip')
  expect(page.section('The shelf').textContent).toContain(SEND.text)
  expect(page.section('The shelf').querySelectorAll('[data-skipped]')).toHaveLength(1)
})

test('what they picked is not lost when something else wakes its task before they sent it', async () => {
  const page = await pageOf([asks('shelf', [COLOUR]), asks('letter', [SEND])])
  await page.pick('The shelf', 'Green')
  await page.pick('The letter', 'Not yet')
  for (const name of ['shelf', 'letter']) {
    const woken = { ...user, text: 'One of its tasks has ended', byVecdo: true } as TurnEvent
    page.engine.comes(idOf(name), `next-${name}`, woken)
    page.engine.chat(idOf(name), { status: 'running', state: stands('works') })
  }
  await settle()
  expect(page.tasks()).toEqual(['The shelf: Goes on now', 'The letter: Goes on now'])
  expect(page.bar()).toBeNull()
  // It says so where they picked it, and still goes with a press, or not at all.
  expect(page.section('The shelf').textContent).toContain('Your answer was not sentWhich colour?Green')
  await page.press('Send the answer', page.section('The shelf'))
  await settle()
  expect(page.engine.turns().map(({ chatId, text }) => [chatId, text])).toEqual([
    [idOf('shelf'), expect.stringContaining('Green')],
  ])
  expect(page.section('The shelf').textContent).not.toContain('not sent')
  await page.press('Discard', page.section('The letter'))
  expect(page.section('The letter').textContent).not.toContain('not sent')
  expect(page.engine.turns()).toHaveLength(1)
})

test('one that stopped at its limit says why, and goes on from there with a press', async () => {
  const id = idOf('shelf')
  const why =
    'Going on after a limit is turned off in Settings, so this chat waits for you. Press Continue when it has reset.'
  const failure = { reason: 'limit', message: 'You have hit your limit' }
  const lastTurn = { ...taskOf(id, '').chat.lastTurn, status: 'failed', failure } as Chat['lastTurn']
  const state = stands('needs', { waitsFor: 'you', what: 'At its limit', detail: why })
  const played: Played = {
    task: taskOf(id, 'The shelf', { status: 'failed', lastTurn, state }),
    events: eventsOf(id, user, { type: 'turn.failed', ...failure } as TurnEvent, {
      ...{ type: 'notice', text: why, needsYou: true, stays: true },
    }),
  }
  const later = stopsClock()
  const page = await pageOf([played])
  const { textContent } = page.section('The shelf')
  expect(textContent).toContain(why)
  // The note says it already.
  expect(textContent).not.toContain('At its limit')
  expect(page.button('Open its chat', page.section('The shelf'))).toBeTruthy()
  await page.press('Continue', page.section('The shelf'))
  expect(page.engine.turns()).toEqual([])
  later(MEANT_MS)
  await page.press('Continue', page.section('The shelf'))
  // These words are none of theirs.
  expect(page.engine.turns()).toEqual([
    expect.objectContaining({ chatId: id, accountId: account.id, model: 'opus', text: CONTINUE }),
  ])
})

test('a pull request that only somebody merges says what its checks said, and opens on GitHub with one press', async () => {
  const merge = (name: string, n: number, what: string, detail: string, is: 'green' | 'none' | 'draft'): Played => {
    const id = idOf(name)
    const url = `https://github.com/me/shop/pull/${n}`
    const state = stands('needs', { waitsFor: 'pull', what, detail })
    const pulls = [{ number: n, url, title: `The ${name}`, is, at: NOW }]
    return {
      task: taskOf(id, `The ${name}`, { state, pulls }),
      events: eventsOf(id, user, { type: 'text.delta', text: 'It is open.' }, { type: 'turn.finished' } as TurnEvent),
    }
  }
  const page = await pageOf([
    merge('cart', 52, 'Merge #52', 'Its checks passed', 'green'),
    merge('salon', 41, 'Merge #41', 'Nothing checks it', 'none'),
    merge('prices', 46, '#46 is a draft', 'Nobody goes on with it', 'draft'),
  ])
  expect(page.section('The cart').textContent).toContain('Merge #52 · Its checks passed')
  expect(page.section('The salon').textContent).toContain('Merge #41 · Nothing checks it')
  expect(page.section('The prices').textContent).toContain('#46 is a draft · Nobody goes on with it')
  const opened = vi.spyOn(window, 'open').mockReturnValue(null)
  onTestFinished(() => opened.mockRestore())
  await page.press('Open #41', page.section('The salon'))
  expect(opened.mock.calls.map(([url]) => url)).toEqual(['https://github.com/me/shop/pull/41'])
  // It only opens: nothing is asked of the engine by that.
  expect(page.engine.turns()).toEqual([])
})

test('a question in the middle of the work and a permission are answered there, and a permission only by its own press', async () => {
  const allow = decision('stock', 'Publish a package?', { category: 'publish', detail: 'npm publish' })
  const which = decision('search', 'Which search?', {
    options: [
      { label: 'Names', description: null },
      { label: 'All words', description: null },
    ],
  })
  const page = await pageOf(
    [waits('stock', allow.title), waits('search', which.title), asks('letter', [SEND])],
    [allow, which],
    { 'decision.answer': () => new Promise(() => {}) },
  )
  expect(page.section('The stock').textContent).toContain('I looked at the stock first.')
  await page.pick('The search', 'All words')
  await page.pick('The letter', 'Yes')
  // The permission is no part of what goes together.
  expect(page.bar()).toBe('Your answers in 2 cards are not sent yet')
  await looked()
  await page.press('Send all')
  await settle()
  expect(page.sent('decision.answer')).toEqual([{ id: which.id, answer: 'All words' }])
  expect(page.engine.turns().map(({ chatId }) => chatId)).toEqual([idOf('letter')])

  await page.press('Allow once', page.section('The stock'))
  expect(page.sent('decision.answer')).toHaveLength(2)
  expect(page.sent('decision.answer')[1]).toEqual({ id: allow.id, answer: PERMISSION.once })
})

test('a permission that came under the pointer a moment ago hears no press', async () => {
  const [one, other] = ['stock', 'shop'].map((id) => decision(id, `Publish the ${id}?`, { category: 'publish' }))
  if (!one || !other) throw new Error('No decisions')
  const page = await pageOf([waits('stock', one.title), waits('shop', other.title)], [one, other], {
    'decision.answer': () => new Promise(() => {}),
  })
  reads()
  const later = stopsClock()
  // Right after another one came into its place, whatever was pressed was meant for what stood there before.
  page.engine.decides({ ...other, status: 'dropped' })
  page.engine.decides(decision('shop', 'Publish another one?', { id: 'newer', category: 'publish' }))
  await act(async () => {})
  later(MEANT_MS - 1)
  await page.press('Allow once', page.section('The shop'))
  expect(page.sent('decision.answer')).toEqual([])
  later(1)
  await page.press('Allow once', page.section('The shop'))
  expect(page.sent('decision.answer')).toEqual([{ id: 'newer', answer: PERMISSION.once }])
})

test('an answer that does not go is told in its task, and over all pages once they have left it', async () => {
  const [one, other] = ['stock', 'shop'].map((id) => decision(id, `Publish the ${id}?`, { category: 'publish' }))
  if (!one || !other) throw new Error('No decisions')
  const refused: (() => void)[] = []
  const page = await pageOf([waits('stock', one.title), waits('shop', other.title)], [one, other], {
    'decision.answer': () =>
      new Promise((_, fail) => refused.push(() => fail(new Error('The turn of this decision has ended')))),
  })
  const refuse = async () => {
    await act(async () => refused.shift()?.())
    await settle()
  }
  await looked()
  await page.press('Allow once', page.section('The stock'))
  await refuse()
  expect(page.section('The stock').textContent).toContain('The turn of this decision has ended')
  expect(page.section('The shop').textContent).not.toContain('has ended')

  await page.press('Allow once', page.section('The shop'))
  // Its chat comes in over the page, in a window that has no room for both.
  await page.press('The stock', page.section('The stock'))
  expect([page.beside(), page.section('The shop').closest('[inert]') !== null]).toEqual([
    'The chat of “The stock”',
    true,
  ])
  await refuse()
  expect(document.body.textContent).toContain(
    'Your answer in “The shop” did not go. The turn of this decision has ended',
  )
})

test('one that goes on by itself says with what, is changed there, and all of them go on now with one press', async () => {
  const held = vi.fn(({ chatId }: Record<string, unknown>) => {
    const { task } = theme
    // What the engine says once it is held: it waits for the user.
    const { goesOn: _, ...state } = task.chat.state as TaskState
    const chat = { ...task.chat, lastSeq: 3, readSeq: 3, state }
    page.engine.tells({ kind: 'chat', chat })
    return { ...chat, id: chatId }
  })
  const theme = asks('theme', [COLOUR, FONT], { goesOn: goesOn('theme', 1, 2) })
  const [menu, shelf] = ['menu', 'shelf'].map((id) => asks(id, [COLOUR], { goesOn: goesOn(id, 1) }))
  if (!menu || !shelf) throw new Error('No tasks')
  const later = stopsClock()
  const page = await pageOf([asks('letter', [SEND]), theme, menu, shelf], [], { 'asks.wait': held })
  expect(page.groups()).toEqual(['Waits for you1', 'Goes on by itself3Let all go on now'])
  const { textContent: short } = page.section('The theme')
  expect(short).toContain('Which colour?→ Blue')
  expect(short).toContain('Which font?→ Inter')
  // In the last minutes of a day that is tomorrow.
  expect(short).toContain(`Goes on ${atTime(GOES_ON_AT)}`)

  await page.press('Change', page.section('The theme'))
  // The card takes the keys of the button, which is gone, and only what they do there holds the task.
  expect(document.activeElement?.closest('[data-needs]')?.getAttribute('aria-label')).toBe('The theme')
  expect(held).not.toHaveBeenCalled()
  await page.pick('The theme', 'Green')
  expect(held).toHaveBeenCalledExactlyOnceWith({ chatId: idOf('theme'), turnId: `turn-${idOf('theme')}` })
  await settle()
  // It stays where they answer it, and does not go on with the others.
  expect(page.groups()).toEqual(['Waits for you1', 'Goes on by itself3Let all go on now'])
  expect(page.tasks()).toEqual(['The letter', 'The theme', 'The menu', 'The shelf'])
  // Nobody can take that back: in the first half second a press was meant for what stood there before.
  later(MEANT_MS - 1)
  await page.press('Let all go on now')
  expect(page.sent('asks.goOn')).toEqual([])
  later(1)
  await page.press('Let all go on now')
  expect(page.sent('asks.goOn')).toEqual([
    { chatId: idOf('menu'), turnId: `turn-${idOf('menu')}` },
    { chatId: idOf('shelf'), turnId: `turn-${idOf('shelf')}` },
  ])
  // Nothing was answered for them.
  expect(page.engine.turns()).toEqual([])
})

test('a task that begins to wait takes nothing from the one below in which they write', async () => {
  const page = await pageOf([asks('theme', [COLOUR], { goesOn: goesOn('theme', 1) })])
  expect(page.groups()).toEqual(['Goes on by itself1Go on now'])
  await page.press('Change', page.section('The theme'))
  const field = page.writes('The theme', 'A warm one')
  const { task, events } = asks('letter', [SEND])
  page.engine.stored.set(task.chat.id, events)
  page.engine.tells({ kind: 'workspace', workspace: task.workspace })
  page.engine.tells({ kind: 'chat', chat: { ...task.chat, lastSeq: events.length, readSeq: events.length } })
  await settle()
  expect(page.tasks()).toEqual(['The letter', 'The theme'])
  expect([field.isConnected, document.activeElement === field, field.value]).toEqual([true, true, 'A warm one'])
})

test('a question of a task that a main chat split off is answered under its main chat, with what that task said', async () => {
  const which = decision('part', 'Which size?', {
    options: ['Small', 'Large'].map((label) => ({ label, description: null })),
  })
  const main: Played = { task: taskOf(idOf('main'), 'Shop week'), events: eventsOf(idOf('main'), user) }
  const page = await pageOf([main, waits('part', which.title, idOf('main'))], [which], {
    'decision.answer': () => new Promise(() => {}),
  })
  expect(page.tasks()).toEqual(['Shop week'])
  expect(page.section('Shop week').textContent).toContain('1 · The part')
  expect(page.section('Shop week').textContent).toContain('I looked at the part first.')
  await page.pick('Shop week', 'Large')
  await page.press('Send', page.section('Shop week'))
  expect(page.sent('decision.answer')).toEqual([{ id: which.id, answer: 'Large' }])
})

test('the keys go on where they were: at the next task after "Put away", at the line of one that was answered', async () => {
  const dropped = vi.fn(() => ({}))
  const page = await pageOf([asks('shelf', [COLOUR]), asks('letter', [SEND]), asks('menu', [FONT])], [], {
    'bot.dropLeft': dropped,
  })
  const keysAt = () => document.activeElement?.closest<HTMLElement>('[data-needs]')?.dataset.needs ?? null
  const byKeys = (button: HTMLElement) =>
    act(async () => {
      button.focus()
      button.click()
    })
  await byKeys(page.button('Put away what The letter asks'))
  expect(dropped).toHaveBeenCalledExactlyOnceWith({ chatId: idOf('letter'), at: NOW - 60_000 })
  expect(keysAt()).toBe(`w-${idOf('menu')}`)
  page.engine.chat(idOf('letter'), { state: stands('done') })
  await settle()
  // It is no line of the page: they said that they do not want to see it.
  expect(page.tasks()).toEqual(['The shelf', 'The menu'])

  await page.pick('The menu', 'Serif')
  await byKeys(page.button('Send the answer', page.section('The menu')))
  page.engine.chat(idOf('menu'), { status: 'running', state: stands('works') })
  await settle()
  expect(page.tasks()).toEqual(['The shelf', 'The menu: Goes on now'])
  expect([keysAt(), document.activeElement?.textContent]).toEqual([`w-${idOf('menu')}`, 'The menu'])
})

test('the keys go on at a task that asks the next thing as soon as they answered one', async () => {
  const [one, other] = ['Publish it?', 'Publish the other one?'].map((title, n) =>
    decision('stock', title, { id: `ask-${n}-${idOf('stock')}`, category: 'publish' }),
  )
  if (!one || !other) throw new Error('No decisions')
  const page = await pageOf([waits('stock', one.title)], [one], { 'decision.answer': () => ({}) })
  await looked()
  await act(async () => {
    const allow = page.button('Allow once', page.section('The stock'))
    allow.focus()
    allow.click()
  })
  page.engine.decides({ ...one, status: 'answered', answer: PERMISSION.once })
  page.engine.decides(other)
  await settle()
  expect(page.section('The stock').textContent).toContain(other.title)
  expect(document.activeElement?.textContent).toBe('The stock')
})

test('a step that waits for their yes is said also after they put away what its task asked', async () => {
  const page = await pageOf([asks('shelf', [COLOUR])], [], {
    'settings.get': () => ({ ...SETTINGS, fullPermission: false }),
    'bot.dropLeft': () => ({}),
  })
  await page.press('Put away what The shelf asks')
  const waits = stands('needs', { waitsFor: 'step', what: 'A step waits for your yes', detail: 'Release it?', at: NOW })
  page.engine.chat(idOf('shelf'), { state: waits })
  await settle()
  const { textContent } = page.section('The shelf')
  expect(textContent).toContain('Release it?')
  expect(textContent).not.toContain('Which colour?')
  await page.press('Show what is set aside', page.section('The shelf'))
  expect(page.holder.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Set aside')
})

test('a card there does what it does in its chat: it hands its task to the bot, stops it, and says what else is open', async () => {
  const allow = decision('stock', 'Publish it?', { category: 'publish' })
  const stock = waits('stock', allow.title)
  const lastTurn = { ...stock.task.chat.lastTurn, status: 'running' } as Chat['lastTurn']
  const more = asks('shelf', [COLOUR], { asks: { count: 3, at: NOW } })
  const page = await pageOf(
    [
      { task: botTask(), events: [] },
      { ...stock, task: { ...stock.task, chat: { ...stock.task.chat, lastTurn } } },
      more,
    ],
    [allow],
  )
  await looked()
  await page.press('Hand to Vecdo Bot', page.section('The stock'))
  expect(page.sent('bot.hand')).toEqual([expect.objectContaining({ workspaceId: `w-${idOf('stock')}`, to: true })])
  await page.press('Fold while you read', page.section('The stock'))
  await page.press('Stop the task', page.section('The stock'))
  expect(page.sent('turn.stop')).toEqual([{ id: `turn-${idOf('stock')}` }])
  // Older questions that no card has any more.
  expect(page.button('+2 more in its chat', page.section('The shelf'))).toBeTruthy()
})

test('of many tasks the first ten show their cards, the rest at a press, and one project or several can be chosen', async () => {
  const many = Array.from({ length: 12 }, (_, n) =>
    asks(`task-${n + 1}`, [COLOUR], {}, n % 3 === 0 ? { projectId: office.id } : {}),
  )
  const page = await pageOf(many)
  expect(page.tasks()).toHaveLength(10)
  await page.press('Show 2 more')
  expect(page.tasks()).toHaveLength(12)

  const filter = () => page.holder.querySelector<HTMLElement>('button[aria-label^="Filter by project"]')
  await act(async () => filter()?.click())
  const choose = (name: string) =>
    act(async () => {
      const all = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')]
      all.find(({ textContent }) => textContent === name)?.click()
    })
  await choose('office')
  expect(page.tasks()).toHaveLength(4)
  expect(page.groups()[0]).toContain('Waits for you4')
  await choose('shop')
  expect(page.tasks()).toHaveLength(12)
  await choose('office')
  expect(page.tasks()).toHaveLength(8)
  await page.press('Clear filter')
  expect(page.tasks()).toHaveLength(12)
})

/** How often each is drawn: one that reads what is kept of all cards, like the window, and one that reads it of a card. */
const drawn = { window: 0, card: 0 }
function ReadsAll() {
  useAllKept()
  drawn.window++
  return null
}
function ReadsOne() {
  useKept('chat:1:agent')
  drawn.card++
  return null
}

test('a letter that they type in a card is told to that card, and only an answer to all of the window', () => {
  const root = createRoot(document.createElement('div'))
  onTestFinished(() => act(() => root.unmount()))
  act(() => root.render(createElement(Fragment, null, createElement(ReadsAll), createElement(ReadsOne))))
  act(() => keep('chat:1:agent', { drafts: ['G'] }))
  act(() => keep('chat:1:agent', { drafts: ['Gr'] }))
  expect(drawn).toEqual({ window: 1, card: 3 })
  act(() => keep('chat:1:agent', { answers: ['Green'], drafts: [''] }))
  expect(drawn).toEqual({ window: 2, card: 4 })
})

test('a page that belongs to a question opens over the window, and closes to where they were', async () => {
  const shown = { type: 'artifact', name: 'designs', title: 'Two designs', kind: 'html' } as TurnEvent
  const read = vi.fn(() => ({ kind: 'html', text: '<h1>One and two</h1>' }))
  const page = await pageOf([asks('shelf', [COLOUR], {}, { first: [shown] })], [], { 'artifact.read': read })
  await page.press('Preview', page.section('The shelf'))
  await settle()
  expect(read).toHaveBeenCalledExactlyOnceWith({ projectId: project.id, name: 'designs', chatId: idOf('shelf') })
  const over = () => document.querySelector<HTMLElement>('[role="dialog"]')
  expect(over()?.getAttribute('aria-label')).toBe('Two designs')
  expect(over()?.querySelector('iframe')?.getAttribute('srcdoc')).toContain('One and two')
  await act(async () => page.button('Close', over() ?? undefined).click())
  expect(over()).toBeNull()
  expect(page.tasks()).toEqual(['The shelf'])
})

test('with nothing left it says so, and it begins anew once nobody looks', async () => {
  const page = await pageOf([asks('shelf', [COLOUR]), asks('letter', [SEND])])
  // Answered on the phone.
  for (const name of ['shelf', 'letter']) page.engine.chat(idOf(name), { status: 'running', state: stands('works') })
  await settle()
  expect(page.tasks()).toEqual(['The shelf: Goes on now', 'The letter: Goes on now'])
  expect(page.holder.textContent).toContain('Nothing needs you any more.')
  // One that asks again stands in its place again, with its card.
  page.engine.chat(idOf('letter'), { status: 'finished', state: asking(SEND.text, NOW) })
  await settle()
  expect(page.tasks()[1]).toBe('The letter')
  expect(page.holder.textContent).not.toContain('Nothing needs you any more.')

  const away = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  away.mockRestore()
  expect(page.tasks()).toEqual(['The letter'])
})

test('a chat that cannot be read says why, with the way to it', async () => {
  const played = asks('shelf', [COLOUR])
  const page = await pageOf([played])
  expect(page.section('The shelf').textContent).toContain('Which colour?')
  const { task } = asks('menu', [FONT])
  page.engine.client.part = async () => {
    throw new Error('The disk is full')
  }
  page.engine.tells({ kind: 'workspace', workspace: task.workspace })
  page.engine.tells({ kind: 'chat', chat: { ...task.chat, lastSeq: 3, readSeq: 3 } })
  await settle()
  const { textContent } = page.section('The menu')
  expect(textContent).toContain('The disk is full')
  expect(textContent).toContain('Open its chat')
})
