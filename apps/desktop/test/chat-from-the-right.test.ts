// @vitest-environment jsdom
import { type Chat, type Decision, taskLink } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import { DEFAULT_BOARD } from '../src/renderer/board/plan.ts'
import { setBoardView } from '../src/renderer/board/view.ts'
import type { Route, Task } from '../src/renderer/shell/plan.ts'
import {
  account,
  botTask,
  engineOf,
  fillPage,
  frameIs,
  openWindow,
  type PlayedEngine,
  project,
  reads,
  settle,
  stopsClock,
  taskOf,
} from './chat-window.ts'
import { asking, stands } from './states.ts'

// The chat of a task comes in from the right wherever one is pressed, as the owner asked on 2027-01-01, and the page stays
// where the user is. Only the list of tasks in the sidebar and the tabs give a chat the whole page. Here is what must not go
// wrong by that: that a press meant for what was there before answers something, that Esc does more than close, that words go
// to another task, and that the user loses the place where they were.

const NOW = Date.now()

/** Where a press on a notification of the system leads, which there are none of here. */
const notes = vi.hoisted(() => ({ opens: (_: Route) => {} }))
vi.mock('../src/renderer/notify/useNotifications.ts', () => ({
  useNotifications: (_state: unknown, _data: unknown, _needs: number, opens: (route: Route) => void) => {
    notes.opens = opens
  },
}))

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterEach(() => {
  setBoardView(DEFAULT_BOARD)
  localStorage.clear()
})

const ends = (id: string, title: string, asks: string) =>
  taskOf(id, title, { state: asking(asks, NOW), updatedAt: NOW - 1000 })
/** Its agent is at it now, so that it can be stopped. */
const atIt = (id: string): Partial<Chat> => ({
  lastTurn: {
    id: `turn-${id}`,
    accountId: account.id,
    model: 'opus',
    status: 'running',
  } as unknown as Chat['lastTurn'],
  updatedAt: NOW,
})
const works = (id: string, title: string) =>
  taskOf(id, title, { ...atIt(id), status: 'running', state: stands('works', { at: NOW }) })
const done = (id: string, title: string, lead: string | null = null) =>
  taskOf(id, title, { state: stands('done', { at: NOW }), updatedAt: NOW - 2000 }, lead)
/** One whose agent waits for a yes to a push. */
const waits = (id: string, title: string) =>
  taskOf(id, title, {
    ...{ status: 'waiting', state: stands('needs', { waitsFor: 'answer', what: 'Waits for your answer', at: NOW }) },
    ...{ ...atIt(id), waitingFor: { decisionId: `d-${id}`, title: 'Push to the server?', category: 'push' } },
  })
const permissionOf = ({ chat }: Task): Decision => ({
  ...{ id: `d-${chat.id}`, chatId: chat.id, turnId: `turn-${chat.id}`, accountId: account.id, category: 'push' },
  ...{ title: 'Push to the server?', about: null, detail: 'git push origin prices', options: [], multiple: false },
  ...{ status: 'waiting', answer: null, createdAt: NOW, answeredAt: null, byVecdo: false, byDecider: false },
  ...{ deciding: false, trash: null, also: [], consequence: null },
})

interface Given {
  /** How wide the frame is: from about 820 on there is room for two chats. */
  width?: number
  answers?: Parameters<typeof engineOf>[0]['answers']
  /** How many turns the chat of a task has, by its id. */
  turns?: Record<string, number>
}

/** The window over these tasks. */
async function open(tasks: Task[], { width = 1100, answers = {}, turns = {} }: Given = {}) {
  frameIs(width)
  const engine: PlayedEngine = engineOf({
    tasks: [botTask(), ...tasks],
    events: Object.fromEntries(tasks.map(({ chat: { id } }) => [id, longChat(id, turns[id] ?? 2)])),
    answers: {
      'decision.list': ({ status }) =>
        status === 'answered' ? [] : tasks.filter(({ chat }) => chat.status === 'waiting').map(permissionOf),
      'decision.answer': ({ id, answer }) => {
        const asked = tasks.map(permissionOf).find((one) => one.id === id)
        const answered = { ...asked, status: 'answered', answer: String(answer) } as Decision
        engine.decides(answered)
        return answered
      },
      ...answers,
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const { holder } = window
  const all = (selector: string, within: ParentNode | null = holder) => [
    ...(within?.querySelectorAll<HTMLElement>(selector) ?? []),
  ]
  const panel = () => holder.querySelector<HTMLElement>('[data-view="beside"]')
  const page = () => holder.querySelector<HTMLElement>('[data-view="page"]')
  /** What the page is, by the bar above it. */
  const title = () =>
    all('header')
      .find((one) => !one.closest('main, nav'))
      ?.querySelector('[class*="title"]')?.textContent
  const press = async (words: string, within?: ParentNode | null) => {
    await window.press(words, within ?? undefined)
    await settle()
  }
  /** A press of the mouse, which gives what is pressed the keys as well. */
  const click = async (on: HTMLElement | undefined) => {
    if (!on) throw new Error('There is nothing to press')
    reads()
    act(() => {
      on.focus()
      on.click()
    })
    await settle()
  }
  /** The card of a task, wherever it stands on the page. */
  const card = (name: string, within: ParentNode | null = page()) =>
    all('[data-card]', within).find((one) => one.textContent?.includes(name))
  const key = async (pressed: string, more: KeyboardEventInit = {}, on: Element | null = document.activeElement) => {
    const init = { key: pressed, bubbles: true, cancelable: true, ...more }
    act(() => void (on ?? document.body).dispatchEvent(new KeyboardEvent('keydown', init)))
    await settle()
  }
  /** The message box in one of the two, and who its words go to, as it says it. */
  const boxIn = (within: ParentNode | null) => within?.querySelector<HTMLElement>('section[aria-label^="Message"]')
  const fieldIn = (within: ParentNode | null) => {
    const found = boxIn(within)?.querySelector<HTMLElement>('[contenteditable="true"]')
    if (!found) throw new Error('There is no message box')
    return found
  }
  const writes = async (within: ParentNode | null, words: string) => {
    act(() => {
      const field = fieldIn(within)
      field.focus()
      field.textContent = words
      field.dispatchEvent(new InputEvent('input', { bubbles: true }))
    })
    await settle()
  }
  /** Finds a task with ⌘K and opens it. */
  const searches = async (name: string) => {
    await key('k', { code: 'KeyK', metaKey: true }, document.body)
    await click(all('[role="dialog"] button', document).find(({ textContent }) => textContent?.includes(name)))
  }
  const methods = () => engine.asked.map(({ method }) => method)
  return {
    ...{
      ...window,
      engine,
      all,
      panel,
      page,
      title,
      press,
      click,
      card,
      key,
      boxIn,
      fieldIn,
      writes,
      searches,
      methods,
    },
    /** The chat in the panel, by the name of its task, and `null` for none. */
    beside: () => window.beside()?.replace(/^The chat of “(.*)”$/, '$1') ?? null,
    /** The tabs above the chat of the page. */
    tabs: () =>
      all('[role="tab"]', holder.querySelector('main')).map(
        (one) => one.querySelector('[class*="tabTitle"]')?.textContent,
      ),
  }
}
type Opened = Awaited<ReturnType<typeof open>>

// One way in, from everywhere.

const two = () => [ends('footer', 'Footer', 'Merge #12?'), done('prices', 'Prices')]

const entrances: [string, string, (window: Opened) => Promise<void>][] = [
  ['the Decision Box in the sidebar', 'New conversation', ({ open: opens }) => opens('Footer')],
  [
    'a card of the Board',
    'Board',
    async ({ press, click, card }) => {
      await press('Board')
      await click(card('Footer'))
    },
  ],
  [
    'the page of the Decision Box',
    'Decision Box',
    async ({ press, click, all, page }) => {
      await press('Open')
      await click(all('[data-needs] button', page()).find(({ title }) => title.endsWith('Open its chat')))
    },
  ],
  [
    'the page of a project',
    'shop',
    async ({ click, card, all }) => {
      await click(all('nav button').find(({ title }) => title === 'The tasks of shop by day'))
      await click(card('Footer'))
    },
  ],
  ['Search', 'New conversation', ({ searches }) => searches('Footer')],
  [
    'a notification',
    'New conversation',
    async () => {
      act(() => notes.opens({ kind: 'task', workspaceId: 'w-footer' }))
      await settle()
    },
  ],
  [
    'a line in the chat of Vecdo Bot that the user asked for',
    'Vecdo Bot',
    async ({ open: opens, click, engine, all, page }) => {
      await opens('Vecdo Bot')
      const ask = { do: 'open', place: { kind: 'task', workspaceId: 'w-footer' }, asked: false } as const
      engine.comes('bot', 'turn-bot', { type: 'app.asked', id: 'ask', ask, text: 'The chat of Footer' })
      await settle()
      await click(all('[data-copy="skip"] button', page()).find(({ textContent }) => textContent === 'Open'))
    },
  ],
]

test.each(entrances)('From %s the chat comes in beside the page, which stays', async (_, where, enter) => {
  const window = await open(two())
  await enter(window)
  const { beside, title, panel, tabs, holder, button } = window
  expect([beside(), title()]).toEqual(['Footer', where])
  // All of the chat is there, to read, to answer and to write in, with the way to the whole page in sight.
  expect(panel()?.querySelectorAll('[data-message]').length).toBeGreaterThan(0)
  expect(panel()?.querySelector('section[aria-label^="Message"]')).not.toBeNull()
  expect(button('Open task').closest('[data-view="beside"]')).not.toBeNull()
  // It is no page of its own yet, so it has no tab.
  expect(tabs().filter((name) => name?.includes('Footer'))).toEqual([])
  expect(holder.querySelectorAll('[data-view="beside"]')).toHaveLength(1)
})

test('Only the list of tasks in the sidebar and the tabs give a chat the whole page, and there it has a tab', async () => {
  const {
    open: opens,
    beside,
    title,
    tabs,
    click,
    all,
    press,
  } = await open([done('prices', 'Prices'), done('login', 'Login')])
  await opens('Prices')
  expect([beside(), title(), tabs()]).toEqual([null, 'Prices', ['Prices']])
  await opens('Login')
  await click(all('[role="tab"]').find(({ textContent }) => textContent?.endsWith('Prices')))
  expect([beside(), title(), tabs()]).toEqual([null, 'Prices', ['Prices', 'Login']])
  // "Open task" does it from the panel, and the tab is there then too.
  await press('Board')
  await press('Prices', all('[data-column="done"]')[0])
  expect([beside(), title()]).toEqual(['Prices', 'Board'])
  await press('Open task')
  expect([beside(), title(), tabs()]).toEqual([null, 'Prices', ['Prices', 'Login']])
})

// What was meant for something else answers nothing.

test('A double click, a hasty press and a key that is held down answer nothing in the chat that came in', async () => {
  const passes = stopsClock()
  const { press, card, button, methods, panel, title, beside } = await open([waits('colours', 'Colours')])
  const answers = () => methods().filter((method) => method === 'decision.answer').length
  /** One press of the mouse, the how manieth in a row it is for the system. */
  const presses = async (on: HTMLElement | undefined, detail: number) => {
    act(() => {
      const init = { bubbles: true, cancelable: true }
      on?.dispatchEvent(new MouseEvent('pointerdown', init))
      on?.dispatchEvent(new MouseEvent('click', { ...init, detail }))
    })
    await settle()
  }
  /** What could stand under the pointer there: what the chat asks, and what its head does. */
  const UNDER = ['Allow once', 'Open task', 'Close']
  const under = (name: string) => button(name, panel() ?? undefined)
  const stayed = () => expect([answers(), beside(), title()]).toEqual([0, 'Colours', 'Board'])
  passes(1000)
  await press('Board')
  passes(1000)
  await presses(card('Colours'), 1)
  passes(120)
  for (const name of UNDER) await presses(under(name), 2)
  passes(200)
  for (const name of UNDER) await presses(under(name), 1)
  stayed()
  // A slow double click is one for the system for longer than that.
  for (const name of UNDER) {
    passes(1000)
    await presses(card('Colours'), 1)
    passes(600)
    await presses(under(name), 2)
    stayed()
  }
  const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
  act(() => void under('Allow once').dispatchEvent(held))
  expect(held.defaultPrevented).toBe(true)
  stayed()
  passes(600)
  await presses(under('Allow once'), 1)
  expect(answers()).toBe(1)
})

test('With the keyboard alone the keys go into the chat and never onto a button of it, which the next Enter would press', async () => {
  const passes = stopsClock()
  const { press, card, key, panel, methods, beside } = await open([waits('colours', 'Colours')])
  await press('Board')
  passes(1000)
  /** Enter on what has the keys, which presses it as the system does. */
  const enters = async () => {
    await key('Enter')
    const has = document.activeElement
    if (has instanceof HTMLButtonElement) act(() => has.click())
    await settle(50)
  }
  act(() => card('Colours')?.focus())
  await enters()
  expect([beside(), document.activeElement === panel()]).toEqual(['Colours', true])
  passes(2000)
  await enters()
  expect(methods()).not.toContain('decision.answer')
  // From there Tab goes on to what the chat has, and Esc gives the keys back.
  await key('Escape')
  expect([beside(), document.activeElement === card('Colours')]).toEqual([null, true])
})

test('Another card pressed in haste after the first one is no press in the chat, which only becomes the other one', async () => {
  const passes = stopsClock()
  const { press, card, click, beside, methods, button, panel, title } = await open([
    waits('colours', 'Colours'),
    waits('letters', 'Letters'),
  ])
  await press('Board')
  await click(card('Colours'))
  const frame = panel()
  // They have read the first one, so nothing of it is held back any more when the next one comes.
  passes(2000)
  await click(card('Letters'))
  // The same panel, so that nothing slides or flickers.
  expect([beside(), panel() === frame]).toEqual(['Letters', true])
  // It came into the place of the one before, with its question and its buttons.
  passes(100)
  for (const name of ['Allow once', 'Open task', 'Close']) act(() => button(name, panel() ?? undefined).click())
  await settle()
  expect([methods().includes('decision.answer'), beside(), title()]).toEqual([false, 'Letters', 'Board'])
  passes(600)
  act(() => button('Open task').click())
  await settle()
  expect([beside(), title()]).toEqual([null, 'Letters'])
})

test('Esc closes the chat and stops no agent, from the page as from its message box, and the keys are where they were', async () => {
  const { press, card, click, beside, key, writes, panel, fieldIn, methods, title } = await open([
    works('login', 'Login'),
  ])
  await press('Board')
  const opens = () => click(card('Login'))
  await opens()
  await key('Escape', {}, card('Login'))
  expect([beside(), title(), document.activeElement === card('Login')]).toEqual([null, 'Board', true])
  await opens()
  await writes(panel(), 'not sent yet')
  await key('Escape')
  expect([beside(), title(), document.activeElement === card('Login')]).toEqual([null, 'Board', true])
  // Nor does one more, with nothing open.
  await key('Escape')
  expect(methods().filter((method) => ['turn.stop', 'pause.start'].includes(method))).toEqual([])
  await opens()
  expect(fieldIn(panel()).textContent).toBe('not sent yet')
})

test('⌘. stops the agent of the chat in front, and never the one beside it', async () => {
  const {
    open: opens,
    beside,
    key,
    page,
    panel,
    engine,
    searches,
  } = await open([works('login', 'Login'), works('colours', 'Colours')])
  await opens('Login')
  await searches('Colours')
  expect(beside()).toBe('Colours')
  const touches = (within: ParentNode | null) =>
    act(() => void within?.querySelector('[data-message]')?.dispatchEvent(new Event('pointerdown', { bubbles: true })))
  const stopped = () => engine.asked.filter(({ method }) => method === 'turn.stop').map(({ params }) => params.id)
  touches(panel())
  await key('.', { metaKey: true }, document.body)
  expect(stopped()).toEqual(['turn-colours'])
  touches(page())
  await key('.', { metaKey: true }, document.body)
  expect(stopped()).toEqual(['turn-colours', 'turn-login'])
})

// Words go where they were written.

test('What is written for a task stays with it: in the panel, with another card, closed, and on the whole page', async () => {
  const { press, card, click, panel, page, fieldIn, writes, engine, title } = await open([
    ends('footer', 'Footer', 'Merge #12?'),
    done('prices', 'Prices'),
  ])
  await press('Board')
  await click(card('Footer'))
  await writes(panel(), 'for the footer')
  await click(card('Prices'))
  expect(fieldIn(panel()).textContent).toBe('')
  await writes(panel(), 'for the prices')
  await click(card('Footer'))
  expect(fieldIn(panel()).textContent).toBe('for the footer')
  await press('Close')
  await click(card('Prices'))
  const field = fieldIn(panel())
  expect(field.textContent).toBe('for the prices')
  // The whole page is the same chat, with the same words in the same box.
  await press('Open task')
  expect([title(), fieldIn(page()) === field, field.textContent]).toEqual(['Prices', true, 'for the prices'])
  expect(engine.turns()).toEqual([])
})

test('Two chats beside each other say to whom each box writes, and what is sent goes there', async () => {
  const {
    open: opens,
    press,
    boxIn,
    page,
    panel,
    writes,
    engine,
    fieldIn,
  } = await open([done('prices', 'Prices'), ends('footer', 'Footer', 'Merge #12?')])
  await opens('Prices')
  expect(boxIn(page())?.getAttribute('aria-label')).toBe('Message')
  await opens('Footer')
  expect([page(), panel()].map((one) => boxIn(one)?.getAttribute('aria-label'))).toEqual([
    'Message to Prices',
    'Message to Footer',
  ])
  await writes(page(), 'to the prices')
  await writes(panel(), 'to the footer')
  await press('Send', panel())
  await press('Send', page())
  expect(engine.turns().map(({ chatId, text }) => [chatId, text])).toEqual([
    ['footer', 'to the footer'],
    ['prices', 'to the prices'],
  ])
  // Alone again it is the one box of the window.
  await press('Close')
  expect(boxIn(page())?.getAttribute('aria-label')).toBe('Message')
  expect(fieldIn(page()).textContent).toBe('')
})

// The user stays where they are.

test('The chat stays in the panel when its card goes to another column, and when it goes off the Board', async () => {
  const other = { ...project, id: 'app', name: 'mobile-app' }
  const tasks = [ends('footer', 'Footer', 'Merge #12?'), taskOf('menu', 'Menu', {}, null, other.id)]
  const { press, card, click, beside, engine, holder, page } = await open(tasks, {
    answers: { 'project.list': () => [project, other] },
  })
  const column = () => card('Footer')?.closest<HTMLElement>('[data-column]')?.dataset.column
  await press('Board')
  await click(card('Footer'))
  expect([column(), card('Footer')?.getAttribute('aria-current')]).toEqual(['needs', 'true'])
  engine.chat('footer', { status: 'running', state: stands('works', { at: NOW }) })
  await settle()
  // And it is marked where it stands then.
  expect([beside(), column(), card('Footer')?.getAttribute('aria-current')]).toEqual(['Footer', 'works', 'true'])
  act(() => setBoardView({ ...DEFAULT_BOARD, projects: [other.id] }))
  await settle()
  expect([beside(), card('Footer', page())]).toEqual(['Footer', undefined])
  expect(holder.querySelectorAll('[data-view="beside"] [data-message]').length).toBeGreaterThan(0)
})

test('What else there is on a card opens no chat: its cross, its box, its menu, and choosing tasks', async () => {
  const { press, card, beside, all, click, holder } = await open([
    ends('footer', 'Footer', 'Merge #12?'),
    done('prices', 'Prices'),
  ])
  await press('Board')
  await press('What to do with Footer')
  expect([beside(), document.querySelector('[role="menu"]') !== null]).toEqual([null, true])
  await press('What to do with Footer')
  await press('Take Footer out of “Needs you”')
  expect(beside()).toBeNull()
  await click(all('[role="checkbox"]', holder.querySelector('[data-column]'))[0] ?? all('[role="checkbox"]')[0])
  expect(beside()).toBeNull()
  // While some are chosen, a press on a card chooses it: its chat would hide the others.
  const before = all('[role="checkbox"][aria-checked="true"]').length
  await click(card('Prices'))
  expect([beside(), before > 0]).toEqual([null, true])
})

test('The same task pressed once more is not there twice: where it is, it shows what it asks', async () => {
  const {
    open: opens,
    beside,
    title,
    holder,
    boxIn,
    page,
    panel,
    press,
    button,
  } = await open([waits('colours', 'Colours'), done('prices', 'Prices')])
  await opens('Colours')
  await opens('Colours')
  const cards = () => holder.querySelectorAll('section[aria-label="Push to the server?"]').length
  expect([beside(), cards()]).toEqual(['Colours', 1])
  // On its whole page too, from the Decision Box beside it. Nothing is allowed by that: no button of its card has the keys.
  await press('Open task')
  await press('Fold while you read')
  await opens('Colours')
  expect([beside(), title(), boxIn(page()) === null, panel()]).toEqual([null, 'Colours', true, null])
  expect(button('Allow once').closest('[data-view="page"]')).not.toBeNull()
  expect(document.activeElement).not.toBe(button('Allow once'))
})

test('"Open task" gives the chat all of the page, and one press goes back to the Board as it was', async () => {
  const { press, card, click, beside, title, holder, page, key } = await open([
    ends('footer', 'Footer', 'Merge #12?'),
    done('prices', 'Prices'),
  ])
  await press('Board')
  const board = page()?.firstElementChild
  await click(card('Prices'))
  await key('Enter', { metaKey: true, shiftKey: true }, document.body)
  expect([beside(), title()]).toEqual([null, 'Prices'])
  // Nothing of the page is used meanwhile, and it is the same one.
  expect(holder.querySelector('[data-view="under"]')?.hasAttribute('inert')).toBe(true)
  await press('Back to “Board”')
  expect([beside(), title(), page()?.firstElementChild === board]).toEqual([null, 'Board', true])
  expect(document.activeElement).toBe(card('Prices'))
})

test('In a narrow window the chat has all of it, and the Board is there again when it closes', async () => {
  const { press, card, click, beside, title, page, panel, button } = await open(
    [ends('footer', 'Footer', 'Merge #12?')],
    { width: 700 },
  )
  await press('Board')
  await click(card('Footer'))
  expect([beside(), title(), page()?.hasAttribute('inert')]).toEqual(['Footer', 'Board', true])
  expect(button('Open task').closest('[data-view]')).toBe(panel())
  await press('Close')
  expect([beside(), page()?.hasAttribute('inert'), document.activeElement === card('Footer')]).toEqual([
    null,
    false,
    true,
  ])
})

test('From a chat in the panel one of its tasks opens there too, and Back shows the first one as it was', async () => {
  const { press, card, click, beside, title, panel, writes, fieldIn, all, button, holder } = await open([
    done('rooms', 'The page of the rooms'),
    done('photos', 'Photos of the rooms', 'rooms'),
    done('prices', 'Prices on the page', 'rooms'),
  ])
  await press('Board')
  await click(card('The page of the rooms'))
  // A main chat is called what it is.
  expect(button('Open chat').closest('[data-view]')).toBe(panel())
  await writes(panel(), 'to all of them')
  const field = fieldIn(panel())
  const row = (name: string) =>
    all('button[title="Open this task by itself"]', panel()).find((one) => one.textContent?.includes(name))
  await click(row('Photos of the rooms'))
  expect([beside(), title(), fieldIn(panel()).textContent]).toEqual(['Photos of the rooms', 'Board', ''])
  // Only one of them is on the screen, never one over the other.
  expect(holder.querySelectorAll('[data-view="beside"]')).toHaveLength(1)
  await press('Back to “The page of the rooms”')
  expect([beside(), fieldIn(panel()) === field, field.textContent]).toEqual([
    'The page of the rooms',
    true,
    'to all of them',
  ])
  // Esc closes all of it at once, also from a task of it.
  await click(row('Prices on the page'))
  await press('Close')
  expect([beside(), document.activeElement === card('The page of the rooms')]).toEqual([null, true])
})

test('The name of a task in an answer opens it beside the page, and in the panel in the place of that chat', async () => {
  const [PRICES, FOOTER, LOGIN] = ['prices-by-season', 'footer-of-the-shop', 'login-by-mail']
  const window = await open([done(PRICES, 'Prices'), done(FOOTER, 'Footer'), done(LOGIN, 'Login')])
  const { open: opens, engine, all, page, panel, click, beside, title, press, writes, fieldIn, tabs } = window
  /** The agent of a chat says something about another task, as it does in its answers. */
  const names = async (chat: string, words: string, id: string) => {
    engine.comes(chat, `turn-${chat}`, { type: 'text.delta', text: `It waits for ${taskLink(words, id)}.` })
    await settle()
  }
  const link = (words: string, within: ParentNode | null) =>
    all('a[data-task]', within).find((one) => one.textContent?.includes(words))
  await opens('Prices')
  await names(PRICES, 'Footer', FOOTER.slice(0, 8))
  await writes(page(), 'not sent yet')
  await click(link('Footer', page()))
  // The chat in which they read stays where it is, with what they wrote there, and it got no tab for that.
  expect([beside(), title(), fieldIn(page()).textContent, tabs()]).toEqual([
    'Footer',
    'Prices',
    'not sent yet',
    ['Prices'],
  ])
  await names(FOOTER, 'the login', LOGIN)
  const second = link('the login', panel())
  // Words that are not its name have it beside them.
  expect(second?.textContent).toContain('Login')
  await click(second)
  expect([beside(), title(), all('[data-view="beside"]').length]).toEqual(['Login', 'Prices', 1])
  await press('Back to “Footer”')
  expect([beside(), title()]).toEqual(['Footer', 'Prices'])
  // The one that has the page is not there twice.
  await names(FOOTER, 'Prices', PRICES)
  await click(link('Prices', panel()))
  expect([title(), beside(), all('[data-view]').length]).toEqual(['Prices', 'Footer', 2])
  expect(engine.turns()).toEqual([])
})

test('The tools of the page give way where there is no room for all three, and are there again when the chat goes', async () => {
  const {
    open: opens,
    press,
    button,
    page,
    panel,
    holder,
    key,
  } = await open([done('prices', 'Prices'), ends('footer', 'Footer', 'Merge #12?')])
  const bar = () => [...holder.querySelectorAll('header')].find((one) => !one.closest('main, nav')) ?? undefined
  const isOpen = () => button('Tool panel', bar()).getAttribute('aria-pressed')
  /** The tools as they can be used, in one of the two. */
  const tools = (within: ParentNode | null) =>
    within?.querySelector('aside[aria-label="Tool panel"], aside')?.closest('[inert]') === null
  await opens('Prices')
  await press('Tool panel', bar())
  expect([isOpen(), tools(page())]).toEqual(['true', true])
  await opens('Footer')
  expect([isOpen(), tools(page())]).toEqual(['false', false])
  // They can lie over their own chat meanwhile, and the other one stays in sight.
  await press('Tool panel', bar())
  expect([isOpen(), tools(page()), panel() !== null]).toEqual(['true', true, true])
  await key('Escape', {}, page()?.querySelector('aside') ?? null)
  await press('Close', panel())
  await settle(260)
  expect([isOpen(), tools(page())]).toEqual(['true', true])
})

test('Settings and back: the chat is beside the page again, as it was', async () => {
  const { press, card, click, beside, title, all, panel } = await open([ends('footer', 'Footer', 'Merge #12?')])
  await press('Board')
  await click(card('Footer'))
  await press('Settings')
  expect([beside(), title()]).toEqual([null, 'General'])
  await click(all('button').find(({ textContent }) => textContent?.startsWith('Back to')))
  expect([beside(), title(), (panel()?.querySelectorAll('[data-message]').length ?? 0) > 0]).toEqual([
    'Footer',
    'Board',
    true,
  ])
})

test('A task that goes leaves the panel and the page stays, and Undo shows it there again', async () => {
  const tasks = [ends('footer', 'Footer', 'Merge #12?'), done('prices', 'Prices')]
  const hidden = tasks.map(({ workspace }) => workspace).slice(0, 1)
  const { press, card, click, beside, title, engine } = await open(tasks, {
    answers: { 'workspace.hide': () => hidden },
  })
  await press('Board')
  await click(card('Footer'))
  await press('More')
  await press('Hide', document)
  expect([beside(), title()]).toEqual([null, 'Board'])
  await press('Undo')
  expect([beside(), title()]).toEqual(['Footer', 'Board'])
  // One that had the whole page gets that back.
  await press('Open task')
  await press('More')
  await press('Hide', document)
  expect([beside(), title()]).toEqual([null, 'Board'])
  await press('Undo')
  expect([beside(), title()]).toEqual([null, 'Footer'])
  // One that an agent deletes, or another window, goes from the panel too.
  await press('Board')
  await click(card('Prices'))
  expect(beside()).toBe('Prices')
  engine.tells({ kind: 'removed', what: 'workspace', id: 'w-prices' })
  await settle()
  expect([beside(), title()]).toEqual([null, 'Board'])
})

// What the user has seen.

test('What comes into a chat under another one is not read by that, and is once the user sees it', async () => {
  const {
    open: opens,
    press,
    engine,
    beside,
  } = await open([done('prices', 'Prices'), ends('footer', 'Footer', 'Merge #12?')], { width: 700 })
  const readOf = (id: string) => engine.asked.filter(({ method, params }) => method === 'chat.read' && params.id === id)
  await opens('Prices')
  await opens('Footer')
  expect(beside()).toBe('Footer')
  const before = readOf('prices').length
  engine.chat('prices', { lastSeq: 900, readSeq: 2 })
  engine.chat('footer', { lastSeq: 800, readSeq: 2 })
  await settle()
  expect([readOf('prices').length, readOf('footer').at(-1)?.params]).toEqual([before, { id: 'footer', seq: 800 }])
  await press('Close')
  expect(readOf('prices').at(-1)?.params).toEqual({ id: 'prices', seq: 900 })
})

test('An answer that did not go is told over all pages while its chat lies under another one, and not in that one', async () => {
  const going = Promise.withResolvers<never>()
  const { press, card, click, panel, beside, all, holder } = await open(
    [waits('rooms', 'The page of the rooms'), done('photos', 'Photos of the rooms', 'rooms')],
    { answers: { 'decision.answer': () => going.promise } },
  )
  await press('Board')
  await click(card('The page of the rooms'))
  await press('Allow once', panel())
  const row = all('button[title="Open this task by itself"]', panel())
  await click(row.find(({ textContent }) => textContent?.includes('Photos of the rooms')))
  expect(beside()).toBe('Photos of the rooms')
  going.reject(new Error('The connection to the engine closed'))
  await settle()
  const told = () => all('[role="status"]').map(({ textContent }) => textContent)
  expect(told()).toContainEqual(
    expect.stringContaining('Your answer in “The page of the rooms” did not go. The connection to the engine closed'),
  )
  expect(holder.querySelector('[role="alert"]')).toBeNull()
})

test('Under a chat that has the whole page nothing looks any more: how this computer is, is asked for who sees it', async () => {
  // There is room for the tasks beside the chat of the bot, also with another chat in the panel.
  const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth') ?? {}
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1100 })
  onTestFinished(() => void Object.defineProperty(HTMLElement.prototype, 'clientWidth', was))
  const {
    open: opens,
    press,
    card,
    click,
    engine,
    title,
    beside,
  } = await open([ends('footer', 'Footer', 'Merge #12?')])
  const asked = () => engine.asked.filter(({ method }) => method === 'computer.now').length
  /** The user comes back to the window, which looks at once then. */
  const comesBack = async () => {
    const before = asked()
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    return asked() - before
  }
  await opens('Vecdo Bot')
  expect(await comesBack()).toBe(1)
  await click(card('Footer'))
  // Beside the chat the user still sees it.
  expect([title(), beside(), await comesBack()]).toEqual(['Vecdo Bot', 'Footer', 1])
  await press('Open task')
  expect([title(), await comesBack()]).toEqual(['Footer', 0])
  const before = asked()
  await press('Back to “Vecdo Bot”')
  expect([title(), asked() - before]).toEqual(['Vecdo Bot', 1])
})

test('Both chats beside each other are read', async () => {
  const { open: opens, engine } = await open([done('prices', 'Prices'), ends('footer', 'Footer', 'Merge #12?')])
  await opens('Prices')
  await opens('Footer')
  engine.chat('prices', { lastSeq: 900, readSeq: 2 })
  engine.chat('footer', { lastSeq: 800, readSeq: 2 })
  await settle()
  const last = (id: string) =>
    engine.asked.filter(({ method, params }) => method === 'chat.read' && params.id === id).at(-1)?.params.seq
  expect([last('prices'), last('footer')]).toEqual([900, 800])
})
