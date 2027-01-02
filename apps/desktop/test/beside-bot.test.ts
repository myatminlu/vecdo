// @vitest-environment jsdom
import type { BotAside, BotLeft, Decision, VecdoBot } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import { listWidth } from '../src/renderer/bot/panel.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { account, botOf, botTask, engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'
import { asking, stands } from './states.ts'

// What stands beside the chat of Vecdo Bot, in the whole window: all tasks (side-list.test.ts), and in the chat one line that
// says how many need the user. As the owner asked on 2026-12-30, only what they and the bot say to each other is in the
// chat, and still nothing that only they can do may get lost by that.

/** How often the list was drawn, by what it calls once while it is drawn. */
const drawn = vi.hoisted(() => ({ list: 0 }))
vi.mock('../src/renderer/board/plan.ts', async (original) => {
  const plan = await original<typeof import('../src/renderer/board/plan.ts')>()
  const boardOf: typeof plan.boardOf = (...all) => {
    drawn.list += 1
    return plan.boardOf(...all)
  }
  return { ...plan, boardOf }
})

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

const NOW = Date.now()
const ends = (id: string, title: string, asks: string) => taskOf(id, title, { state: asking(asks, NOW) })
/** One whose agent waits, with its question. */
const waits = (id: string, title: string) =>
  taskOf(id, title, {
    ...{ status: 'waiting', state: stands('needs', { waitsFor: 'answer', what: 'Waits for your answer', at: NOW }) },
    waitingFor: { decisionId: `d-${id}`, title: 'Which?', category: 'question' },
  })
const works = (id: string, title: string) =>
  taskOf(id, title, { status: 'running', state: stands('works', { at: NOW }) })
const questionOf = (chatId: string): Decision => ({
  ...{ id: `d-${chatId}`, chatId, turnId: 't', accountId: account.id, category: 'question', title: 'Which green?' },
  ...{ detail: null, about: null, multiple: false, status: 'waiting', answer: null, createdAt: NOW },
  ...{ answeredAt: null, byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  options: [
    { label: 'Light', description: null },
    { label: 'Dark', description: null },
  ],
})

/** The window on the chat of Vecdo Bot beside these tasks. */
async function withBot(tasks: Task[], { waiting = [] as Decision[] } = {}) {
  const engine = engineOf({
    tasks: [botTask(), ...tasks],
    answers: { 'decision.list': ({ status }) => (status === 'answered' ? [] : waiting) },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('Vecdo Bot')
  const { holder } = window
  const beside = () => holder.querySelector<HTMLElement>('aside[aria-label="Tasks and Vecdo Bot"]')
  const line = () => [...holder.querySelectorAll('button')].find(({ title }) => title === 'Show them beside the chat')
  /** The number of the Decision Box. */
  const inSidebar = () => holder.querySelector('nav [class*="boxCount"]')?.textContent
  const esc = async () => {
    act(
      () => void document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    )
    await settle()
  }
  const toggle = async (name: string) => {
    await window.press(name)
    await settle()
  }
  const focused = () => document.activeElement
  return { ...window, engine, beside, chatBeside: window.beside, line, inSidebar, esc, toggle, focused }
}

test('how many need the user stands above the message box, beside it and in the sidebar, as the same number', async () => {
  const { beside, line, inSidebar, engine } = await withBot([
    works('a', 'Login'),
    ends('b', 'Footer', 'Merge #12?'),
    waits('c', 'Colours'),
  ])
  expect(inSidebar()).toBe('2')
  expect(beside()?.querySelector('[data-part="needs"] h3')?.textContent).toBe('Needs you2')
  // With the first of them by its name: the one whose agent waits.
  expect(line()?.textContent).toBe('2 tasks need youColoursSee')
  // It is said when it changes, and gone with the last one.
  const said = () => line()?.closest('[role="status"]')?.textContent
  expect(said()).toBe('2 tasks need youColoursSee')
  engine.chat('c', { status: 'running', state: stands('works', { at: NOW }), waitingFor: null })
  await settle()
  expect(said()).toBe('1 task needs youFooterSee')
  engine.chat('b', { state: stands('done', { at: NOW }) })
  await settle()
  expect(line()).toBeUndefined()
  expect(inSidebar()).toBe('0')
})

test('the line stays when the list is closed, and a press shows the first of them there, with the keys on it', async () => {
  const { beside, line, toggle, focused } = await withBot([ends('b', 'Footer', 'Merge #12?'), works('a', 'Login')])
  await toggle('Close Tasks')
  expect(beside()).toBeNull()
  // The keys go on in the message box, and not nowhere.
  expect(focused()?.getAttribute('contenteditable')).toBe('true')
  await act(async () => line()?.click())
  await settle()
  expect(beside()?.querySelector('[data-part="needs"]')?.contains(focused())).toBe(true)
  expect(focused()?.textContent).toContain('Footer')

  // Also when they folded "Needs you", which opens for that.
  await act(async () => setSideView({ open: [], groups: {} }))
  expect(beside()?.querySelector('[data-card]')).toBeNull()
  await act(async () => line()?.click())
  await settle()
  expect(focused()?.textContent).toContain('Footer')
})

test('in a narrow window the list lies over the chat only when they want it, and Escape gives the chat back', async () => {
  wide = 688
  const { beside, line, esc, focused, toggle } = await withBot([ends('b', 'Footer', 'Merge #12?')])
  expect(beside()).toBeNull()
  expect(line()?.textContent).toBe('1 task needs youFooterSee')
  await toggle('Tasks')
  expect(beside()).not.toBeNull()
  await esc()
  expect(beside()).toBeNull()
  expect(focused()?.getAttribute('contenteditable')).toBe('true')
  await toggle('Tasks')
  await toggle('Back to the chat')
  expect(beside()).toBeNull()
  expect(focused()?.getAttribute('contenteditable')).toBe('true')
})

test('beside the chat Escape does nothing to the list, because it hides nothing', async () => {
  const { beside, esc, focused } = await withBot([ends('b', 'Footer', 'Merge #12?')])
  const row = beside()?.querySelector<HTMLElement>('[data-card]')
  row?.focus()
  await esc()
  expect(beside()).not.toBeNull()
  // Nor does it take the keys away from there.
  expect(focused()).toBe(row)
})

test('what is only told, as with full permission, stands beside the chat, and the sidebar does not count it', async () => {
  const { holder, engine, beside, inSidebar } = await withBot([works('a', 'Login')])
  /** What the row of Vecdo Bot says for who hears the screen. */
  const ofTheBot = () => holder.querySelector('nav button[aria-label^="Vecdo Bot"]')?.getAttribute('aria-label')
  const bot = botOf(botTask())
  const asks = [{ text: 'Release it today?', options: ['Today', 'On Monday'], recommended: 'On Monday' }]
  const left: BotLeft = { workspaceId: 'w-a', chatId: 'a', name: 'Login', project: 'shop', asks, at: NOW }
  const leaves = (one: BotLeft) =>
    act(async () => engine.tells({ kind: 'bot', bot: { ...bot, board: { ...bot.board, left: [one] } } }))
  await leaves({ ...left, told: true })
  expect(beside()?.querySelector('[data-is="asked"]')?.textContent).toContain('Login')
  expect([inSidebar(), ofTheBot()]).toEqual(['0', 'Vecdo Bot. Nothing to do now'])
  // Without it the question waits for them, which the row of the bot says. The Decision Box has the task when it has ended.
  await leaves(left)
  expect(beside()?.querySelector('[data-is="asked"]')?.textContent).toContain('Login')
  expect([inSidebar(), ofTheBot()]).toEqual(['0', 'Vecdo Bot. 1 set aside for you'])
})

test('a step that was set aside opens in the Decision Box, that one and no other', async () => {
  const step = (n: number) =>
    ({
      ...{ decisionId: `s-${n}`, workspaceId: 'w-a', chatId: 'a', name: 'Login', project: 'shop', category: 'push' },
      ...{ title: 'Push the tag?', detail: `git push origin v${n}`, about: null, why: null, times: 1, at: NOW - n },
    }) as BotAside
  const { holder, engine, beside, focused } = await withBot([works('a', 'Login')])
  const bot = botOf(botTask())
  await act(async () =>
    engine.tells({ kind: 'bot', bot: { ...bot, board: { ...bot.board, aside: [step(1), step(2)] } } }),
  )
  const group = () => beside()?.querySelector('[data-is="aside"]')
  await act(async () => group()?.querySelector('button')?.click())
  await act(async () => group()?.querySelectorAll<HTMLElement>('[data-card]')[1]?.click())
  await settle()
  const lines = [...holder.querySelectorAll('section[aria-label="Set aside for you"] button[aria-expanded]')]
  expect(lines.map((one) => one.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
  expect(lines[1]?.textContent).toContain('git push origin v2')
  expect(focused()).toBe(lines[1])
})

test('an open question of its tasks in the chat says what to do next already, and a folded one does not', async () => {
  const asks = waits('c', 'Colours')
  const led = { ...asks, workspace: { ...asks.workspace, leadChatId: 'bot' } }
  const { holder, line, press } = await withBot([led], { waiting: [questionOf('c')] })
  expect(holder.querySelector('section[aria-label="Which green?"]')).not.toBeNull()
  expect(line()).toBeUndefined()
  await press('Fold while you read')
  await settle()
  expect(line()?.textContent).toBe('1 task needs youColoursSee')
})

test('a press on a task shows its chat beside that of the bot, and the Board with all is one press away', async () => {
  const { holder, beside, chatBeside, toggle, open, composer } = await withBot([ends('b', 'Footer', 'Merge #12?')])
  await toggle('Open the Board')
  expect(holder.querySelector('[data-column="needs"]')?.textContent).toContain('Footer')
  // The chat goes along to its end, and this list does not, because the Board has all of it (bot-on-board.test.ts).
  const atEnd = holder.querySelector('section[aria-label="The chat of Vecdo Bot"]')
  expect([beside(), atEnd?.contains(composer())]).toEqual([null, true])
  await open('Vecdo Bot')
  await act(async () => beside()?.querySelector<HTMLElement>('[data-card]')?.click())
  await settle()
  expect(chatBeside()).toBe('The chat of “Footer”')
  // What the user looked at is still there, and each box says to whom it writes.
  expect(beside()).not.toBeNull()
  const boxes = [...holder.querySelectorAll('section[aria-label^="Message"]')]
  expect(boxes.map((one) => one.getAttribute('aria-label'))).toEqual(['Message to Vecdo Bot', 'Message to Footer'])
})

test('that everything is handed over stands beside the chat and no more over it, where what holds the bot still does', async () => {
  const { holder, engine, beside } = await withBot([works('a', 'Login')])
  const bot = botOf(botTask())
  const is = (more: Partial<VecdoBot>) => act(async () => engine.tells({ kind: 'bot', bot: { ...bot, ...more } }))
  /** What stands over the chat. */
  const over = () =>
    [...holder.querySelectorAll('main [data-bot]')].flatMap((one) =>
      beside()?.contains(one) ? [] : one.getAttribute('data-bot'),
    )
  const words = (what: string) => [...holder.querySelectorAll('button')].filter((one) => one.textContent === what)
  const everything = { at: NOW, until: null, kept: [] }
  await is({ everything, order: NOW })
  expect(over()).toEqual([])
  expect(holder.textContent).not.toContain('does not ask you')
  expect(words('Take everything back')).toEqual([])
  // That it is so is never out of sight all the same, also while what is about the bot is folded, as it is at first.
  const mark = () => beside()?.querySelector('[data-part="bot"] h3 [role="img"]')?.getAttribute('aria-label')
  expect(mark()).toBe(
    'Everything is handed over until you take it back. You told it to finish everything, so it merges, deploys and releases too',
  )
  await act(async () => setSideView({ open: ['bot'], groups: {} }))
  expect(words('Take back').map((one) => beside()?.contains(one))).toEqual([true])
  // The way to stop it is where it was, and so is what says that it is stopped or answers nothing any more.
  expect(words('Stop the bot')).toHaveLength(1)
  await is({ everything, stopped: { at: NOW, by: 'user', tasks: 0, kept: 0, events: 0 } })
  expect([over(), words('Stop the bot').length]).toEqual([['stopped'], 0])
  await is({ everything, halted: { at: NOW, why: 'a task wanted to reach files of Vecdo itself.' } })
  expect(over()).toEqual(['halted'])
})

test('the list is drawn for what it shows, and not for each word that an agent writes', async () => {
  const { engine, beside, types } = await withBot([works('a', 'Login'), ends('b', 'Footer', 'Merge #12?')])
  engine.chat('a', { lastSeq: 20, readSeq: 2 })
  await settle()
  drawn.list = 0
  for (let n = 1; n <= 5; n++) {
    engine.comes('bot', 't', { type: 'text.delta', text: `word ${n} ` })
    engine.chat('a', { lastSeq: 20 + n, context: { usedTokens: n * 1_000, windowTokens: 200_000, at: NOW + n } })
  }
  types('စာရိုက်')
  await settle()
  expect(drawn.list).toBe(0)
  engine.chat('a', { title: 'Sign-in' })
  await settle()
  expect(drawn.list).toBe(1)
  expect(beside()?.textContent).toContain('Sign-in')
})

test('beside the chat it is a third of the page, enough for a title, and never more than the chat', () => {
  expect([760, 900, 1100, 1400, 2000].map(listWidth)).toEqual([264, 306, 374, 380, 380])
})
