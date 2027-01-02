// @vitest-environment jsdom
import type { Chat, Decision, TurnEvent, VecdoBot } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import { DEFAULT_BOARD } from '../src/renderer/board/plan.ts'
import { setBoardView } from '../src/renderer/board/view.ts'
import type { Route, Task } from '../src/renderer/shell/plan.ts'
import {
  account,
  botOf,
  botTask,
  engineOf,
  fillPage,
  frameIs,
  openWindow,
  type PlayedEngine,
  reads,
  settle,
  stopsClock,
  taskOf,
} from './chat-window.ts'
import { asking, stands } from './states.ts'

// Vecdo Bot at the right end of the Board, as the owner asked on 2027-01-02: they write to it there and read what it says,
// and the tasks stay where they are. Here is what must not go wrong by that: a second chat beside the one of its page, words
// that are lost on the way between the two, a press meant for a card that answers the bot, a chat that lies half under
// another one, and columns too narrow to read.

const NOW = Date.now()

/** Where a press on a notification of the system leads, which there are none of here. */
const notes = vi.hoisted(() => ({ opens: (_: Route, _whole?: boolean) => {} }))
vi.mock('../src/renderer/notify/useNotifications.ts', () => ({
  useNotifications: (_: unknown, _data: unknown, _needs: number, opens: (route: Route, whole?: boolean) => void) => {
    notes.opens = opens
  },
}))

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
beforeEach(() => void vi.spyOn(document, 'hasFocus').mockReturnValue(true))
afterEach(() => {
  setBoardView(DEFAULT_BOARD)
  localStorage.clear()
})

/** The window of the owner. The bot has a column beside the others there, and a task beside the bot has room too. */
const OWNER = 1231
/** There the bot has a column as well, but a task beside it has not enough, so it lies over the bot. */
const SMALL = 1000
/** Less than the four columns need: the bot lies over them while it is open. */
const NARROW = 800

const ends = (id: string, title: string) =>
  taskOf(id, title, { state: asking('Merge #12?', NOW), updatedAt: NOW - 1000 })
/**
 * A task of the bot whose agent waits for a yes to a push, which the chat of the bot asks for. Each test has one of its own,
 * because the window keeps what was answered as long as it is there.
 */
const waits = (id: string): Task => {
  const waitingFor = { decisionId: `d-${id}`, title: 'Push to the server?', category: 'push' } as Chat['waitingFor']
  const state = stands('needs', { waitsFor: 'answer', what: 'Waits for your answer', at: NOW })
  return taskOf(id, `Task ${id}`, { status: 'waiting', state, waitingFor, updatedAt: NOW }, 'bot')
}
const permissionOf = ({ chat: { id } }: Task): Decision => ({
  ...{ id: `d-${id}`, chatId: id, turnId: `turn-${id}`, accountId: account.id, category: 'push' },
  ...{ title: 'Push to the server?', about: null, detail: `git push origin ${id}`, options: [], multiple: false },
  ...{ status: 'waiting', answer: null, createdAt: NOW, answeredAt: null, byVecdo: false, byDecider: false },
  ...{ deciding: false, trash: null, also: [], consequence: null },
})

interface Given {
  width?: number
  tasks?: Task[]
  /** How the bot is. */
  bot?: Partial<VecdoBot>
}

/** The window on the Board, with the bot and two tasks. */
async function onBoard({
  width = OWNER,
  tasks = [ends('footer', 'Footer'), ends('prices', 'Prices')],
  bot,
}: Given = {}) {
  frameIs(width)
  const ofBot = botTask()
  const engine: PlayedEngine = engineOf({
    tasks: [ofBot, ...tasks],
    events: Object.fromEntries([ofBot, ...tasks].map(({ chat: { id } }) => [id, longChat(id, 2)])),
    answers: {
      'bot.get': () => ({ ...botOf(ofBot), ...bot }),
      'decision.list': ({ status }) =>
        status === 'answered' ? [] : tasks.filter(({ chat }) => chat.status === 'waiting').map(permissionOf),
      'chat.read': ({ id, seq }) => {
        engine.chat(String(id), { readSeq: Number(seq) })
        return {}
      },
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const { holder } = window
  const press = async (words: string, within?: ParentNode | null) => {
    await window.press(words, within ?? undefined)
    await settle()
  }
  const all = (selector: string, within: ParentNode | null = holder) => [
    ...(within?.querySelectorAll<HTMLElement>(selector) ?? []),
  ]
  /** The chat of the bot at the end of the Board, `null` while it is nowhere, or folded and slides out. */
  const chat = () => holder.querySelector<HTMLElement>('section[aria-label="The chat of Vecdo Bot"]:not([data-leaves])')
  /** Its name there, to which it folds. */
  const name = () => holder.querySelector<HTMLElement>('[data-bot-name]')
  const fieldIn = (within: ParentNode | null) => {
    const field = within?.querySelector<HTMLElement>('section[aria-label^="Message"] [contenteditable="true"]')
    if (!field) throw new Error('There is no message box')
    return field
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
  const key = async (pressed: string, more: KeyboardEventInit = {}) => {
    reads()
    const init = { key: pressed, bubbles: true, cancelable: true, ...more }
    act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', init)))
    await settle()
  }
  const page = () => holder.querySelector<HTMLElement>('[data-view="page"]')
  await press('Board')
  return {
    ...{ ...window, press, engine, all, chat, name, fieldIn, writes, key, page },
    /** What the page is, by the bar above it. */
    title: () =>
      all('header')
        .find((one) => !one.closest('main, nav'))
        ?.querySelector('[class*="title"]')?.textContent,
    /** The card of a task in the columns. */
    card: (words: string) => {
      const found = all('[data-column] [data-card]').find((one) => one.textContent?.includes(words))
      if (!found) throw new Error(`There is no card ${words}`)
      return found
    },
    /** The chat in the panel, by the name of its task. */
    task: () => window.beside()?.replace(/^The chat of “(.*)”$/, '$1') ?? null,
    /** Each message box that can be used now, by whom it writes to. */
    boxes: () =>
      all('section[aria-label^="Message"]')
        .filter((one) => one.closest('[inert]') === null)
        .map((one) => one.getAttribute('aria-label')),
    methods: () => engine.asked.map(({ method }) => method),
  }
}

/**
 * A press of the mouse as the window hears it: `detail` is the how manieth in a row it is for the system. Where the test
 * does not say how the time goes by, the user had the time to read what is there.
 */
async function presses(on: HTMLElement | null | undefined, detail = 1) {
  reads()
  act(() => {
    const init = { bubbles: true, cancelable: true }
    on?.dispatchEvent(new MouseEvent('pointerdown', init))
    on?.dispatchEvent(new MouseEvent('click', { ...init, detail }))
  })
  await settle()
}

test('Its chat stands after the last column, the same one as on its page, with the words that are not sent yet', async () => {
  const { chat, page, title, boxes, writes, fieldIn, press, messages, engine, holder } = await onBoard()
  // In the order of the screen, so that Tab goes from the tasks to it.
  const order = [...holder.querySelectorAll('[data-column], section[aria-label="The chat of Vecdo Bot"]')]
  expect(order.at(-1)).toBe(chat())
  expect([title(), boxes(), chat()?.hasAttribute('inert')]).toEqual(['Board', ['Message'], false])
  const there = messages()
  expect(there.length).toBeGreaterThan(0)
  await writes(chat(), 'Go on with')
  // It gets its page, where the same is written, and there is never a second one beside it.
  await press('Open chat', chat())
  expect([title(), chat(), boxes(), messages()]).toEqual(['Vecdo Bot', null, ['Message'], there])
  expect(fieldIn(page()).textContent).toBe('Go on with')
  await writes(page(), 'Go on with the prices')
  // And back, where the Board is as it was.
  await press('Back to “Board”')
  expect([title(), boxes(), fieldIn(chat()).textContent]).toEqual(['Board', ['Message'], 'Go on with the prices'])
  expect(engine.turns()).toEqual([])
})

test('A message goes from there, and the Board stays', async () => {
  const { chat, writes, press, engine, title } = await onBoard()
  await writes(chat(), 'What is left today?')
  await press('Send', chat())
  expect(engine.turns().map(({ chatId, text }) => [chatId, text])).toEqual([['bot', 'What is left today?']])
  expect([title(), chat() !== null]).toEqual(['Board', true])
})

test('Folded it is its name, also after the user went elsewhere, and opened it has the cursor in its message box', async () => {
  const { chat, name, press, open, title, boxes, page, key } = await onBoard()
  expect(name()).toBeNull()
  await press('Fold Vecdo Bot')
  expect([chat(), boxes(), localStorage.getItem('vecdo.boardBot')]).toEqual([null, [], 'folded'])
  expect([name()?.getAttribute('aria-label'), name()?.textContent]).toEqual([
    'Open Vecdo Bot. Nothing to do now',
    'Vecdo Bot',
  ])
  // To who presses it, it is one more column of the Board.
  expect(name()?.closest('[data-pane]')?.getAttribute('data-pane')).toBe('page')
  await open('Footer')
  await press('Close')
  await open('Vecdo Bot')
  expect([title(), name()]).toEqual(['Vecdo Bot', null])
  await press('Board')
  expect([chat(), name() !== null]).toEqual([null, true])
  await press('Open Vecdo Bot')
  expect([name(), chat()?.contains(document.activeElement)]).toEqual([null, true])
  expect(document.activeElement?.getAttribute('contenteditable')).toBe('true')
  expect(localStorage.getItem('vecdo.boardBot')).toBe('open')
  // In a wide window Esc leaves it where it is, because it hides nothing.
  await key('Escape')
  expect([chat() !== null, page()?.hasAttribute('inert')]).toEqual([true, false])
})

test('With the keyboard the keys go to its name when it folds, and into its message box when it opens', async () => {
  const passes = stopsClock()
  const { chat, name, holder } = await onBoard()
  passes(1000)
  /** Enter on what has the keys, which presses it as the system does. */
  const enters = async (on: HTMLElement | null | undefined) => {
    on?.focus()
    const down = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    act(() => {
      if (on?.dispatchEvent(down)) on.click()
    })
    await settle()
  }
  await enters(holder.querySelector<HTMLElement>('button[aria-label="Fold Vecdo Bot"]'))
  expect([chat(), document.activeElement === name()]).toEqual([null, true])
  passes(1000)
  await enters(name())
  expect(document.activeElement?.getAttribute('contenteditable')).toBe('true')
  expect(chat()?.contains(document.activeElement)).toBe(true)
})

test('A task comes in beside it where there is room, and each box says to whom it writes', async () => {
  const { card, task, chat, boxes, press, title, writes, fieldIn, holder } = await onBoard()
  await writes(chat(), 'For the bot')
  await presses(card('Footer'))
  expect([title(), task(), chat()?.hasAttribute('inert')]).toEqual(['Board', 'Footer', false])
  expect(boxes()).toEqual(['Message to Footer', 'Message to Vecdo Bot'])
  // What is typed for one is never in the other.
  await writes(holder.querySelector('[data-view="beside"]'), 'For the task')
  expect(fieldIn(chat()).textContent).toBe('For the bot')
  // Folded it gives its room back, and the chat of the task stays as it is.
  await press('Fold Vecdo Bot')
  expect([task(), boxes()]).toEqual(['Footer', ['Message']])
  await press('Open Vecdo Bot')
  expect([task(), boxes()]).toEqual(['Footer', ['Message to Footer', 'Message to Vecdo Bot']])
})

test('Where the two have no room beside each other the task lies over all of it, and it is there again after that', async () => {
  const { card, task, chat, boxes, press, name, writes, fieldIn } = await onBoard({ width: SMALL })
  await writes(chat(), 'Go on with')
  await presses(card('Footer'))
  // Nobody presses what lies under it, or writes in it.
  expect([task(), chat()?.hasAttribute('inert'), boxes()]).toEqual(['Footer', true, ['Message']])
  await press('Close')
  expect([task(), chat()?.hasAttribute('inert'), fieldIn(chat()).textContent]).toEqual([null, false, 'Go on with'])
  // Folded, its name stays in sight beside the chat of the task. Who opens it there wants to see it, so that one goes.
  await press('Fold Vecdo Bot')
  await presses(card('Footer'))
  expect([task(), name()?.closest('[inert]')]).toEqual(['Footer', null])
  await press('Open Vecdo Bot')
  await settle()
  expect([task(), chat()?.hasAttribute('inert'), boxes()]).toEqual([null, false, ['Message']])
  expect(chat()?.contains(document.activeElement)).toBe(true)
})

test('In a narrow window it is its name until the user opens it over the columns, and Esc folds it again', async () => {
  const { chat, name, press, key, open, page, fieldIn, boxes } = await onBoard({ width: NARROW })
  expect([chat(), name() !== null, boxes()]).toEqual([null, true, []])
  await press('Open Vecdo Bot')
  expect([chat() !== null, boxes()]).toEqual([true, ['Message']])
  // Nothing is laid out here, so there is no room for both, and what lies under it cannot be pressed.
  expect(page()?.hasAttribute('inert')).toBe(true)
  // Also from its message box, where the cursor is.
  expect(document.activeElement).toBe(fieldIn(chat()))
  await key('Escape')
  expect([chat(), name() !== null, page()?.hasAttribute('inert')]).toEqual([null, true, false])
  // It is open there only until they go elsewhere, and a wide window does not learn from that how it stands.
  await press('Open Vecdo Bot')
  await open('Vecdo Bot')
  await press('Board')
  expect([chat(), name() !== null, localStorage.getItem('vecdo.boardBot')]).toEqual([null, true, null])
})

test('A hasty press, a slow double click and a key that is held down do nothing in the chat that just came', async () => {
  const passes = stopsClock()
  const { chat, name, methods, button, title } = await onBoard({ tasks: [waits('colours'), ends('footer', 'Footer')] })
  const did = () => methods().filter((method) => ['decision.answer', 'bot.stop'].includes(method))
  /** What could stand under the pointer there. */
  const UNDER = ['Allow once', 'Stop the bot', 'Open chat', 'Fold Vecdo Bot']
  const under = (words: string) => button(words, chat() ?? undefined)
  const stayed = () => expect([did(), title(), chat() !== null]).toEqual([[], 'Board', true])
  const folds = async () => {
    passes(1000)
    await presses(under('Fold Vecdo Bot'))
    passes(1000)
  }
  await folds()
  await presses(name())
  passes(120)
  for (const words of UNDER) await presses(under(words), 2)
  for (const words of UNDER) await presses(under(words))
  stayed()
  // A slow double click is one for the system for longer than that.
  for (const words of UNDER) {
    await folds()
    await presses(name())
    passes(600)
    await presses(under(words), 2)
    stayed()
  }
  const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
  act(() => void under('Allow once').dispatchEvent(held))
  expect(held.defaultPrevented).toBe(true)
  stayed()
  // Nor does what folded it open it again.
  passes(1000)
  await presses(under('Fold Vecdo Bot'))
  passes(600)
  await presses(name(), 2)
  expect(chat()).toBeNull()
  passes(1000)
  await presses(name())
  passes(1000)
  await presses(under('Allow once'))
  expect(did()).toEqual(['decision.answer'])
})

test('Nor does a press in the moment in which it came with the Board, where its "Allow once" can stand', async () => {
  const passes = stopsClock()
  const { chat, methods, press, button, title } = await onBoard({ tasks: [waits('letters'), ends('footer', 'Footer')] })
  passes(1000)
  await press('New conversation')
  expect(chat()).toBeNull()
  passes(1000)
  await presses(button('Board'))
  passes(200)
  await presses(button('Allow once', chat() ?? undefined))
  expect([title(), methods().includes('decision.answer')]).toEqual(['Board', false])
  passes(600)
  await presses(button('Allow once', chat() ?? undefined))
  expect(methods()).toContain('decision.answer')
})

test('⇧⌘↩ gives it its page from its message box, and the chat of a task where the user is in that', async () => {
  const { chat, fieldIn, title, key, press, card, task, holder } = await onBoard()
  act(() => fieldIn(chat()).focus())
  await key('Enter', { code: 'Enter', metaKey: true, shiftKey: true })
  expect(title()).toBe('Vecdo Bot')
  await press('Back to “Board”')
  await presses(card('Footer'))
  act(() => fieldIn(holder.querySelector('[data-view="beside"]')).focus())
  await key('Enter', { code: 'Enter', metaKey: true, shiftKey: true })
  expect([title(), task(), chat()]).toEqual(['Footer', null, null])
})

test('What leads to the bot opens it at the end of the Board, and a notification of what happened its page', async () => {
  const { chat, name, press, title } = await onBoard()
  await press('Fold Vecdo Bot')
  const goes = async (whole?: boolean) => {
    act(() => notes.opens({ kind: 'bot' }, whole))
    await settle()
  }
  await goes()
  expect([title(), chat() !== null, name()]).toEqual(['Board', true, null])
  // "While you were away" stands beside its chat on its page alone.
  await goes(true)
  expect([title(), chat()]).toEqual(['Vecdo Bot', null])
})

test('What it says there is read while it is in sight, and unread while it is folded', async () => {
  const { engine, press, name } = await onBoard()
  const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
  const readUpTo = () =>
    Math.max(0, ...engine.asked.flatMap(({ method, params }) => (method === 'chat.read' ? [Number(params.seq)] : [])))
  const comes = async (text: string) => {
    engine.comes('bot', 'turn-bot', says(text))
    const lastSeq = engine.stored.get('bot')?.length ?? 0
    engine.chat('bot', { lastSeq })
    await settle()
    return lastSeq
  }
  const first = await comes('The prices are done.')
  await press('Fold Vecdo Bot')
  expect(readUpTo()).toBe(first)
  const second = await comes('So is the footer.')
  await settle()
  expect(readUpTo()).toBe(first)
  // Its name has the dot of an unread chat, as its row in the sidebar has.
  expect(name()?.querySelector('[data-look="unread"]')).not.toBeNull()
  await press('Open Vecdo Bot')
  await press('Fold Vecdo Bot')
  expect(readUpTo()).toBe(second)
  expect(name()?.querySelector('[data-look="unread"]')).toBeNull()
})

test('One that is off has no place there, and one that is stopped is let go on from there', async () => {
  const off = await onBoard({ bot: { on: false } })
  expect([off.chat(), off.name(), off.boxes(), off.title()]).toEqual([null, null, [], 'Board'])
  off.close()
  const stopped = { at: NOW, by: 'user', tasks: 0, kept: 0, events: 0 } as const
  const { chat, press, methods } = await onBoard({ bot: { stopped } })
  await press('Resume the bot', chat())
  expect(methods()).toContain('bot.resume')
})
