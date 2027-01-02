// @vitest-environment jsdom
import type { ChatEvent } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import { MESSAGES } from '../src/renderer/state/feed.ts'
import { account, botTask, engineOf, fillPage, frameIs, openWindow, settle, taskOf } from './chat-window.ts'

// A long chat costs no more than a short one, counted and not timed, so that a slow computer says the same: how much of
// it the engine sends, how much of it is drawn, and how often. Before, opening one of 20,000 events got and drew all of
// them, each letter in the composer drew the whole chat, and so did each letter of the tasks of a main chat, as measured
// on 2026-12-30.

/** How many blocks each drawing of a chat had, by what `Conversation` calls once while it is drawn. */
const drawings = vi.hoisted(() => [] as number[])
vi.mock('../src/renderer/task/transcript.ts', async (original) => {
  const transcript = await original<typeof import('../src/renderer/task/transcript.ts')>()
  const withAnswersTogether: typeof transcript.withAnswersTogether = (blocks, ...rest) => {
    drawings.push(blocks.length)
    return transcript.withAnswersTogether(blocks, ...rest)
  }
  return { ...transcript, withAnswersTogether }
})

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

afterEach(() => localStorage.clear())

/** The window with these chats, the first of which is open. */
async function shown(chats: Record<string, { events: ChatEvent[]; lead?: string }>) {
  const tasks = Object.entries(chats).map(([id, { lead }]) => taskOf(id, id, {}, lead ?? null))
  const events = Object.fromEntries(Object.entries(chats).map(([id, chat]) => [id, chat.events]))
  const engine = engineOf({ tasks, events })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const [first = ''] = Object.keys(chats)
  await window.open(first)
  drawings.length = 0
  return { engine, ...window }
}

/** What the window got and drew of a chat until it stood there. */
async function opened(turns: number) {
  drawings.length = 0
  const events = longChat('long', turns)
  const engine = engineOf({ tasks: [taskOf('long', 'long')], events: { long: events } })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('long')
  return { of: events.length, got: engine.sent.get('long') ?? 0, drawings: [...drawings], messages: window.messages() }
}

test('a chat of thousands of events opens with no more of it than one of some hundreds', async () => {
  const some = await opened(40)
  const thousands = await opened(400)
  expect(some.of).toBeGreaterThan(500)
  expect(thousands.of).toBeGreaterThan(9 * some.of)
  // Its last messages, and all that stands between them.
  expect(thousands.messages.length).toBeGreaterThanOrEqual(MESSAGES)
  for (const { got, drawings, messages } of [some, thousands]) {
    expect(got).toBeLessThan(700)
    expect(Math.max(...drawings)).toBeLessThan(250)
    expect(messages.length).toBeLessThan(2 * MESSAGES)
  }
  expect(thousands.drawings.length).toBe(some.drawings.length)
})

test('a main chat opens at once with all of its tasks, and with about as much however many they are', async () => {
  const members = Array.from({ length: 8 }, (_, n) => `task ${n + 1}`)
  /** What was drawn until the main chat with some of these tasks stood there. */
  const open = async (some: string[]) => {
    const tasks = [taskOf('main', 'main'), ...some.map((id) => taskOf(id, id, {}, 'main'))]
    const events = Object.fromEntries(['main', ...some].map((id) => [id, longChat(id, 60)]))
    const window = await openWindow(engineOf({ tasks, events }))
    onTestFinished(window.close)
    drawings.length = 0
    await window.open('main')
    return { drawn: drawings.filter((blocks) => blocks > 0), holder: window.holder }
  }
  const [one, eight] = [await open(members.slice(0, 1)), await open(members)]
  // Not once more for each of them.
  expect(eight.drawn.length).toBe(one.drawn.length)
  expect(eight.drawn.length).toBeLessThanOrEqual(2)
  expect(Math.max(...eight.drawn)).toBeLessThan(250)
  // Something of each is there.
  for (let n = 1; n <= 8; n++) expect(eight.holder.textContent).toContain(`task ${n}`)
})

test('a letter in the composer draws nothing of the chat, in a task and in the chat of Vecdo Bot', async () => {
  const events = { long: longChat('long', 60), bot: longChat('bot', 60) }
  const window = await openWindow(engineOf({ tasks: [taskOf('long', 'long'), botTask()], events }))
  onTestFinished(window.close)
  for (const chat of ['long', 'Vecdo Bot']) {
    drawings.length = 0
    await window.open(chat)
    expect(drawings.length).toBeGreaterThan(0)
    drawings.length = 0
    for (const words of ['ဒ', 'ဒါ', 'ဒါကို', 'ဒါကို ပြင်ပါ']) window.types(words)
    await settle()
    expect(drawings).toEqual([])
  }
})

test('of two chats beside each other a letter draws neither, and what comes in one draws only that one', async () => {
  frameIs(1100)
  const events = { long: longChat('long', 5), bot: longChat('bot', 60) }
  const engine = engineOf({ tasks: [taskOf('long', 'long'), botTask()], events })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('Vecdo Bot')
  const ofBot = drawings.at(-1)
  // Found with the keyboard, it comes in from the right.
  const keys = { key: 'k', code: 'KeyK', metaKey: true, bubbles: true }
  act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', keys)))
  await settle()
  const found = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')]
  act(() => found.find(({ textContent }) => textContent?.includes('long'))?.click())
  await settle()
  expect(window.beside()).toContain('long')

  const fields = [...window.holder.querySelectorAll<HTMLElement>('[contenteditable="true"]')]
  expect(fields).toHaveLength(2)
  drawings.length = 0
  for (const field of fields)
    for (const words of ['ဒ', 'ဒါ', 'ဒါကို'])
      act(() => {
        field.textContent = words
        field.dispatchEvent(new InputEvent('input', { bubbles: true }))
      })
  await settle()
  expect(drawings).toEqual([])

  for (let n = 1; n <= 20; n++) engine.comes('long', 'now', { type: 'text.delta', text: `${n} ` })
  await settle()
  expect(drawings.length).toBeGreaterThan(0)
  expect(drawings).not.toContain(ofBot)
})

test('what other tasks do, and how full a context or a login is, draws nothing of the chat', async () => {
  const { engine } = await shown({
    long: { events: longChat('long', 60) },
    other: { events: longChat('other', 5) },
  })
  for (let n = 1; n <= 20; n++)
    act(() => {
      const context = { usedTokens: n * 1_000, windowTokens: 200_000, at: n }
      engine.chat('other', { status: 'running', context, lastSeq: 1_000 + n, updatedAt: n })
      engine.comes('other', 'now', { type: 'text.delta', text: `${n} ` })
      engine.tells({ kind: 'account', account: { ...structuredClone(account), spent: n } })
    })
  await settle()
  expect(drawings).toEqual([])
})

test('what comes in a chat draws it once for all that comes together, however long it is', async () => {
  const { engine, holder } = await shown({ long: { events: longChat('long', 60) } })
  engine.comes('long', 'now', {
    ...{ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'Go on' },
  } as never)
  await settle()
  drawings.length = 0
  for (let n = 1; n <= 200; n++) engine.comes('long', 'now', { type: 'text.delta', text: `${n} ` })
  await settle()
  expect(drawings).toHaveLength(1)
  expect(holder.textContent).toContain('199 200')
})

test('a main chat is not drawn for what its tasks write and do, only for what it shows of them', async () => {
  const { engine, holder } = await shown({
    main: { events: longChat('main', 20) },
    one: { events: longChat('one', 60), lead: 'main' },
    two: { events: longChat('two', 60), lead: 'main' },
  })
  for (let step = 1; step <= 10; step++) {
    act(() => {
      for (const id of ['one', 'two']) {
        engine.comes(id, 'now', { type: 'tool.started', id: `${step}`, kind: 'read', title: 'one' } as never)
        engine.comes(id, 'now', { type: 'tool.finished', id: `${step}`, ok: true })
        engine.comes(id, 'now', { type: 'text.delta', text: `It read ${step}.` })
        engine.chat(id, { context: { usedTokens: step, windowTokens: 100, at: step }, lastSeq: 1_000 + step })
      }
    })
    await settle(20)
  }
  expect(drawings).toEqual([])
  engine.comes('two', 'now', { type: 'turn.finished' })
  await settle()
  expect(drawings).toHaveLength(1)
  expect(holder.textContent).toContain('It read 10.')
})
