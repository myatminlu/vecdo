// @vitest-environment jsdom
import type { ChatEvent } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import { entry, goal, kind, memory, notesEngine, said } from './bot-memory-of.ts'
import { botOf, botTask, engineOf, fillPage, openWindow, reads, settle, taskOf } from './chat-window.ts'

// Where what Vecdo Bot remembers stands in the window: a line beside its chat, which opens it as a tab there, and a row in its
// settings, which opens it in the place of that page, as the owner asked on 2027-01-02. What it shows is in
// bot-memory-pane.test.ts.

/** How wide the page of the bot is. Nothing is laid out here. */
let wide = 1100
beforeAll(async () => {
  fillPage()
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => wide })
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
beforeEach(() => {
  wide = 1100
})
afterEach(() => {
  setSideView(DEFAULT_SIDE)
  localStorage.clear()
})

const ALL = memory({
  kinds: [
    kind('orders', [entry('Two sentences first', { by: 'user', text: 'Two sentences first' })]),
    kind('decided', [
      said('QR first', 'qr first please', { said: { chatId: 'bot', seq: 1, at: 5, text: 'qr first please' } }),
    ]),
    kind('facts', [entry('The test server is on port 4010')]),
  ],
  todo: [goal('Shop', [['Cart', false]])],
})

const EVENTS: ChatEvent[] = [
  { chatId: 'bot', seq: 1, turnId: 't1', at: 5, event: { type: 'turn.started', text: 'qr first please' } },
  { chatId: 'bot', seq: 2, turnId: 't1', at: 6, event: { type: 'text', text: 'The QR code is first then.' } },
  { chatId: 'bot', seq: 3, turnId: 't1', at: 7, event: { type: 'turn.finished' } },
] as unknown as ChatEvent[]

/** The window of a user whose Vecdo Bot remembers all of that. `has: false`: it was never on, or is of an older engine. */
async function withNotes({ has = true } = {}) {
  const notes = notesEngine(ALL)
  const bot = botTask()
  const now = () => ({ ...botOf(bot), ...(has ? { notes: { count: 5, rev: notes.now().rev } } : {}) })
  const asks = (method: string) => (params: unknown) => notes.request(method, params as never)
  const engine = engineOf({
    tasks: [bot, taskOf('a', 'Login')],
    events: { bot: EVENTS },
    answers: {
      'bot.get': now,
      ...Object.fromEntries(
        ['bot.memory', 'bot.changeNote', 'bot.order', 'bot.undoNote'].map((one) => [one, asks(one)]),
      ),
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const { holder } = window
  const pane = () => holder.querySelector<HTMLElement>('section[aria-label="Memory"][data-where]')
  const key = async (name: string) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
    act(() => void (document.activeElement ?? document.body).dispatchEvent(event))
    await settle()
  }
  const press = async (words: string, within?: ParentNode) => {
    await window.press(words, within)
    await settle()
  }
  return {
    ...window,
    ...{ notes, engine, pane, key, press },
    /** The names of the tabs beside the chat, the one that shows with a star. */
    tabs: () =>
      [...holder.querySelectorAll('[role="tab"]')].map(
        (one) => `${one.textContent}${one.getAttribute('aria-selected') === 'true' ? '*' : ''}`,
      ),
    tab: (name: string) =>
      [...holder.querySelectorAll<HTMLElement>('[role="tab"]')].find(({ textContent }) => textContent === name),
    line: () => holder.querySelector<HTMLElement>('[data-part="memory"] button'),
    row: (words: string) =>
      [...(pane()?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find((one) =>
        one.textContent?.startsWith(words),
      ),
    click: async (one: HTMLElement | null | undefined) => {
      reads()
      await act(async () => one?.click())
      await settle()
    },
    shows: () => pane()?.querySelector('[data-keys="all"]')?.getAttribute('aria-label') ?? null,
    /** The words of the chat that light up for a moment, because somebody was led to them. */
    lit: () => [...holder.querySelectorAll('[class*="flash"]')].map(({ textContent }) => textContent),
  }
}

test('beside the chat of the bot a line says how much it remembers, and opens it as a tab with the keys in it', async () => {
  const { open, line, click, pane, tabs, shows, key, row } = await withNotes()
  await open('Vecdo Bot')
  expect(line()?.textContent).toBe('Memory5')
  await click(line())
  expect([tabs(), shows(), pane()?.dataset.where]).toEqual([['Tasks', 'Memory*'], 'Memory', 'panel'])
  expect(pane()?.contains(document.activeElement)).toBe(true)

  // Esc goes back step by step. With the last step the tab is gone, and the keys are on the line that opened it.
  await click(row('Facts'))
  await key('Escape')
  expect([shows(), document.activeElement]).toEqual(['Memory', row('Facts')])
  await key('Escape')
  expect([pane(), tabs()]).toEqual([null, []])
  expect(document.activeElement).toBe(line())
})

test('what shows there stays while the tasks are before it, and is at its beginning when the line opens it', async () => {
  const { open, line, click, shows, row, tab, tabs, pane } = await withNotes()
  await open('Vecdo Bot')
  await click(line())
  await click(row('You decided'))
  await click(tab('Tasks'))
  expect([pane(), tabs()]).toEqual([null, ['Tasks*', 'Memory']])
  await click(tab('Memory'))
  expect(shows()).toBe('You decided')
  await click(tab('Tasks'))
  await click(line())
  expect([shows(), tabs()]).toEqual(['Memory', ['Tasks', 'Memory*']])
})

test('the words of the user behind an entry show in the chat, and what it remembers stays beside that', async () => {
  const { open, line, click, row, press, shows, lit, pane } = await withNotes()
  await open('Vecdo Bot')
  await click(line())
  await click(row('You decided'))
  await click(row('QR first'))
  expect(pane()?.querySelector('blockquote')?.textContent).toBe('qr first please')
  expect(lit()).toEqual([])
  await press('Show it in the chat')
  expect([shows(), lit().length]).toEqual(['You decided', 1])
  expect(lit()[0]).toContain('qr first please')
})

test('in a narrow window it lies over the chat, and the last step back is the chat itself', async () => {
  wide = 688
  const { holder, open, line, click, row, shows, key, press, pane } = await withNotes()
  await open('Vecdo Bot')
  await press('Tasks')
  await click(line())
  await click(row('Facts'))
  await key('Escape')
  expect(shows()).toBe('Memory')
  await key('Escape')
  const beside = () => holder.querySelector('aside[aria-label="Tasks and Vecdo Bot"]')
  expect([pane(), beside()]).toEqual([null, null])
  expect(document.activeElement?.getAttribute('contenteditable')).toBe('true')
})

test('its settings open the same in the place of their page, and the way back is there and in the sidebar', async () => {
  const { holder, press, button, shows, key, pane, click, row, notes } = await withNotes()
  await press('Settings')
  await press('Vecdo Bot')
  expect(pane()).toBeNull()
  await press('Open its memory')
  expect([shows(), pane()?.dataset.where]).toEqual(['Memory', 'settings'])
  expect(pane()?.contains(document.activeElement)).toBe(true)
  // What is done there is done for both.
  await click(row('Facts'))
  await press('Forget “The test server is on port 4010”')
  expect(notes.now().kinds.find(({ id }) => id === 'facts')?.entries).toEqual([])

  await key('Escape')
  await key('Escape')
  expect(pane()).toBeNull()
  expect(document.activeElement).toBe(button('Open its memory'))

  // A press on the page in the sidebar of the settings leads out of it too, and keeps the keys.
  await press('Open its memory')
  const inSidebar = button('Vecdo Bot', holder.querySelector('nav') ?? holder)
  reads()
  await act(async () => {
    inSidebar.focus()
    inSidebar.click()
  })
  await settle()
  expect([pane(), document.activeElement]).toEqual([null, inSidebar])
  expect(button('Open its memory')).toBeTruthy()
})

test('from the settings the words of the user show in the chat of the bot', async () => {
  const { press, click, row, pane, lit } = await withNotes()
  await press('Settings')
  await press('Vecdo Bot')
  await press('Open its memory')
  await click(row('You decided'))
  await click(row('QR first'))
  await press('Show it in the chat')
  expect([pane(), lit().length]).toEqual([null, 1])
  expect(lit()[0]).toContain('qr first please')
})

test('of a bot that remembers nothing yet, or an engine that does not say it, there is neither', async () => {
  const { holder, open, line, press } = await withNotes({ has: false })
  await open('Vecdo Bot')
  expect(line()).toBeNull()
  await press('Settings')
  await press('Vecdo Bot')
  expect(holder.textContent).toContain('Answers for you')
  expect(holder.textContent).not.toContain('Open its memory')
})
