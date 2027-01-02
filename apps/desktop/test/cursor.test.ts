// @vitest-environment jsdom
import { EngineClient } from '@vecdo/client'
import type { Chat, Decision, Idea } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import { type Chip, partsOf } from '../src/renderer/composer/chips.ts'
import { flushDrafts, readDraft, saveDraft } from '../src/renderer/composer/drafts.ts'
import { select, selectionOf } from '../src/renderer/composer/editor.ts'
import {
  account,
  botTask,
  engineOf,
  fillPage,
  openWindow,
  type PlayedEngine,
  reads,
  settle,
  stopsClock,
  taskOf,
} from './chat-window.ts'
import { edit, keysLikeChromium, pasteInto } from './editing.ts'
import { asking, stands } from './states.ts'

// The cursor stays in the message box until the user puts it elsewhere: what comes meanwhile, like a question of an agent
// or a new connection to the engine, never takes the keys from somebody who writes, and what opens over the box for a
// moment, like a menu, gives them back, with the cursor where it was.

// A shell needs a canvas. What counts here is when it takes the keys, which the Terminal around it decides.
vi.mock('@xterm/xterm', () => {
  const nothing = { dispose() {} }
  class Terminal {
    readonly #field = document.createElement('textarea')
    open(parent: HTMLElement) {
      this.#field.setAttribute('aria-label', 'Terminal')
      parent.append(this.#field)
    }
    focus() {
      this.#field.focus()
    }
    dispose() {
      this.#field.remove()
    }
    loadAddon() {}
    attachCustomKeyEventHandler() {}
    write() {}
    onData = () => nothing
    onResize = () => nothing
  }
  return { Terminal }
})

beforeAll(async () => {
  fillPage()
  keysLikeChromium()
  document.execCommand = edit
  // What the Terminal measures its letters with.
  const fonts = Object.assign(new EventTarget(), { load: async () => [] })
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext = () => null
    },
  )
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

afterEach(() => {
  // What was typed is written a moment later, else into the next test.
  flushDrafts()
  localStorage.clear()
})

const question = (chatId: string, fields: Partial<Decision> = {}): Decision => ({
  ...{ id: `asks-${chatId}`, chatId, turnId: `turn-${chatId}`, accountId: account.id, category: 'question' },
  ...{ title: 'Which currency?', about: null, detail: null, multiple: false },
  ...{ status: 'waiting', answer: null, createdAt: Date.now(), answeredAt: null, byVecdo: false, byDecider: false },
  ...{ options: ['Baht', 'Kyat'].map((label) => ({ label, description: null })) },
  ...{ deciding: false, trash: null, also: [], consequence: null },
  ...fields,
})

const running = { status: 'running', lastTurn: { accountId: account.id, model: 'opus', effort: null } } as const
const works = (id: string, title: string, lead: string | null = null) =>
  taskOf(id, title, { status: 'running', lastTurn: turnOf(id) }, lead)
const turnOf = (id: string) =>
  ({ ...running.lastTurn, id: `turn-${id}`, status: 'running', createdAt: 1 }) as unknown as NonNullable<
    ReturnType<typeof taskOf>['chat']['lastTurn']
  >

/** A window over an engine with a task "Prices" that works, a main chat "Shop" with its task "Cart", and the bot. */
async function opened(answers: Parameters<typeof engineOf>[0]['answers'] = {}) {
  const tasks = [works('prices', 'Prices'), works('shop', 'Shop'), works('cart', 'Cart', 'shop'), botTask()]
  const engine = engineOf({
    tasks,
    events: Object.fromEntries(tasks.map(({ chat }) => [chat.id, longChat(chat.id, 5)])),
    answers: {
      'turn.start': () => ({}),
      'decision.answer': ({ id, answer }) => {
        const chatId = String(id).replace('asks-', '')
        const answered = question(chatId, { status: 'answered', answer: String(answer) })
        engine.decides(answered)
        return answered
      },
      'workspace.create': ({ id, name }) => {
        const workspace = { ...taskOf('made', String(name)).workspace, id: String(id) }
        engine.tells({ kind: 'workspace', workspace })
        return workspace
      },
      'chat.create': ({ id, workspaceId, title }) => {
        const chat = { ...works('made', String(title)).chat, id: String(id), workspaceId: String(workspaceId) }
        engine.tells({ kind: 'chat', chat })
        return chat
      },
      ...answers,
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  return { ...window, engine }
}

/** An agent asks the user something, as the engine tells it. */
const asks = async (engine: PlayedEngine, chatId: string, fields: Partial<Decision> = {}) => {
  act(() => {
    engine.decides(question(chatId, fields))
    engine.chat(chatId, { status: 'waiting' })
  })
  await settle()
}

/** Somebody else answers it, like Vecdo Bot or another window. */
const answeredElsewhere = async (engine: PlayedEngine, chatId: string) => {
  act(() => {
    engine.decides(question(chatId, { status: 'answered', answer: 'Baht' }))
    engine.chat(chatId, { status: 'running' })
  })
  await settle()
}

/**
 * A click as the mouse makes it: the keys go to what is pressed, or nowhere, and words that are pressed get the cursor,
 * unless the page keeps them where they are. Of a press on a button that is off Chromium tells only the `pointerdown`,
 * and takes the keys all the same.
 */
const clicks = async (element: Element) => {
  act(() => {
    const event = (type: string) => new MouseEvent(type, { bubbles: true, cancelable: true })
    const isOff = element.closest('button:disabled') !== null
    if (element.dispatchEvent(event('pointerdown')) && (isOff || element.dispatchEvent(event('mousedown')))) {
      const takes = element.closest<HTMLElement>('button:not([disabled]), textarea, input, a[href], [tabindex]')
      if (takes) takes.focus()
      else {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        getSelection()?.collapse(element, 0)
      }
    }
    if (!isOff) element.dispatchEvent(event('click'))
  })
  await settle()
}

/** Puts the cursor at a place of the words in the box, as a press there or the arrows do. */
const cursorTo = async (box: HTMLElement, at: number) => {
  act(() => {
    box.focus()
    select(box, at)
  })
  await settle()
}

/** `began`: when the key went down, by the clock of the window, as Chrome counts it and jsdom does not. */
const press = async (key: string, more: KeyboardEventInit = {}, began = performance.now()) => {
  act(() => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
    Object.defineProperty(event, 'timeStamp', { value: began })
    ;(document.activeElement ?? document.body).dispatchEvent(event)
  })
  await settle()
}

const card = (holder: HTMLElement) => holder.querySelector<HTMLElement>('section[aria-label="Which currency?"]')
const dialog = (name: string) => document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${name}"]`)

/** A press on the row of the open menu that says this. */
const picks = async (words: string) => {
  const rows = [...document.querySelectorAll('[role="menu"] button, [role="menuitem"]')]
  await clicks(rows.find((one) => one.textContent?.includes(words)) ?? expect.fail(`The menu does not say "${words}"`))
}

/** Types into a field of a card or a dialog: these words stand there then. */
const fills = async (field: Element | null | undefined, words: string) => {
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set?.call(field, words)
    field?.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })
  await settle()
}

/** Types into the box for an idea: these words stand there then. */
const writesInto = (box: Element | null | undefined, words: string) =>
  act(() => {
    if (box) box.textContent = words
    box?.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })

/** Who has the keys now, in words, so that a failure says where they went. */
const keysIn = (): string => {
  const has = document.activeElement
  if (!has || has === document.body) return 'nothing'
  if (has.matches('section[aria-label="Message"] [data-composer]')) return 'the message box'
  return has.getAttribute('aria-label') ?? (has.textContent || has.tagName)
}

/** Who has the keys, and where the cursor is, when that is in the message box. */
const cursor = (): string => {
  const has = document.activeElement as HTMLElement
  const at = keysIn() === 'the message box' ? selectionOf(has) : null
  return at ? `the message box, at ${at.from}${at.to === at.from ? '' : `–${at.to}`}` : keysIn()
}

test('a question that comes while the user writes leaves the box, its words and the cursor', async () => {
  const { engine, open, editor, types, holder, button } = await opened()
  await open('Prices')
  const box = editor()
  act(() => box.focus())
  types('Also show')
  act(() => select(box, 4))
  await asks(engine, 'prices')
  // The same box, not another one with the same words: a word that is being composed would be lost, and so would Undo.
  expect(editor() === box).toBe(true)
  expect(keysIn()).toBe('the message box')
  expect(selectionOf(box)).toEqual({ from: 4, to: 4 })
  // The question is there, on one line, until the user opens it.
  expect(button('Show', card(holder) ?? undefined)).toBeTruthy()

  // What is written goes to the agent, and never as the answer to a question that the user may not have read.
  types('Also show Euro')
  await press('Enter')
  expect(engine.turns()).toMatchObject([{ chatId: 'prices', text: 'Also show Euro' }])
  expect(engine.asked.filter(({ method }) => method === 'decision.answer')).toEqual([])
  expect(keysIn()).toBe('the message box')
  expect(card(holder)).not.toBeNull()

  await answeredElsewhere(engine, 'prices')
  expect(card(holder)).toBeNull()
  expect(editor() === box).toBe(true)
  expect(keysIn()).toBe('the message box')
})

test('a second question comes to the first one on its line, and the box is there after the user looked at them', async () => {
  const { engine, open, composer, editor, types, holder, button } = await opened()
  await open('Prices')
  const box = editor()
  act(() => box.focus())
  types('Also show')
  await asks(engine, 'prices')
  await asks(engine, 'prices', { id: 'asks-prices-2', createdAt: Date.now() + 1 })
  expect(editor() === box).toBe(true)
  expect(keysIn()).toBe('the message box')

  // The user opens them, and writes on after folding them again.
  await clicks(button('Show', card(holder) ?? undefined))
  expect(composer()).toBeNull()
  await press('Escape')
  expect(editor().textContent).toBe('Also show')
  expect(keysIn()).toBe('the message box')
  await press('Enter')
  expect(engine.turns()).toMatchObject([{ chatId: 'prices', text: 'Also show' }])
})

test('the cursor comes back into the box where it was, once the user has answered', async () => {
  const { engine, open, composer, editor, types, holder, button } = await opened()
  await open('Prices')
  act(() => editor().focus())
  types('Also show')
  act(() => select(editor(), 4))
  await asks(engine, 'prices')
  await clicks(button('Show', card(holder) ?? undefined))
  expect(composer()).toBeNull()
  reads()
  await clicks(button('Baht', card(holder) ?? undefined))
  await clicks(button('Send', card(holder) ?? undefined))
  expect(engine.asked.filter(({ method }) => method === 'decision.answer')).toHaveLength(1)
  expect(card(holder)).toBeNull()
  expect(editor().textContent).toBe('Also show')
  expect(keysIn()).toBe('the message box')
  expect(selectionOf(editor())).toEqual({ from: 4, to: 4 })
})

test('a question while nothing is written opens as before, and the cursor comes back when somebody else answers it', async () => {
  const { engine, open, composer, editor, holder, button } = await opened()
  await open('Prices')
  act(() => editor().focus())
  await asks(engine, 'prices')
  expect(composer()).toBeNull()
  expect(button('Fold while you read', card(holder) ?? undefined)).toBeTruthy()
  await answeredElsewhere(engine, 'prices')
  expect(keysIn()).toBe('the message box')
})

test('the cursor does not come back to somebody who went elsewhere meanwhile', async () => {
  const { engine, open, editor, holder } = await opened()
  await open('Prices')
  act(() => editor().focus())
  await asks(engine, 'prices')
  // Words of the chat that are being selected, which the cursor would take away.
  await clicks(holder.querySelector('[data-message]') ?? holder)
  await answeredElsewhere(engine, 'prices')
  expect(keysIn()).toBe('nothing')

  // Nor to somebody who writes an answer that is not needed any more: the rest of it would go to the agent.
  act(() => editor().focus())
  await asks(engine, 'prices')
  act(() => card(holder)?.querySelector('textarea')?.focus())
  await answeredElsewhere(engine, 'prices')
  expect(keysIn()).toBe('nothing')
})

test('nobody who does not write in it gets the cursor into the box', async () => {
  const { engine, open, editor } = await opened()
  await open('Prices')
  await asks(engine, 'prices')
  await answeredElsewhere(engine, 'prices')
  expect(editor()).toBeTruthy()
  expect(keysIn()).not.toBe('the message box')
})

test('in a main chat the question of one of its tasks leaves the box too', async () => {
  const { engine, open, editor, types, holder, button } = await opened()
  await open('Shop')
  const box = editor()
  act(() => box.focus())
  types('Also show')
  await asks(engine, 'cart')
  expect(button('Show', card(holder) ?? undefined)).toBeTruthy()
  expect(editor() === box).toBe(true)
  expect(keysIn()).toBe('the message box')
  types('Also show Euro')
  await press('Enter')
  expect(engine.turns()).toMatchObject([{ chatId: 'shop', text: 'Also show Euro' }])
})

test('a new connection to the engine leaves the box, its words and the cursor', async () => {
  const { engine, connects, open, editor, types } = await opened()
  await open('Prices')
  const box = editor()
  act(() => box.focus())
  types('Also show')
  // The new one takes a moment until it has told what there is, like on a busy computer.
  const tasks = [works('prices', 'Prices'), works('shop', 'Shop'), botTask()]
  const gate = Promise.withResolvers<void>()
  const next = engineOf({
    tasks,
    events: { prices: longChat('prices', 6) },
    answers: { 'chat.list': () => gate.promise.then(() => tasks.map(({ chat }) => ({ ...chat, lastSeq: 6 }))) },
  })
  engine.client.close()
  await connects(next)
  expect(editor() === box).toBe(true)
  expect(keysIn()).toBe('the message box')
  gate.resolve()
  await settle()
  expect(editor() === box).toBe(true)
  expect(keysIn()).toBe('the message box')
  await press('Enter')
  expect(next.turns()).toMatchObject([{ chatId: 'prices', text: 'Also show' }])
})

test('a connection that is lost while it begins, or one after which a newer one came, takes the place of none', async () => {
  const { engine, connects, open, editor, types } = await opened()
  await open('Prices')
  const box = editor()
  act(() => box.focus())
  types('Also show')
  /** Another connection, which tells what there is only once `opens` was called. */
  const connection = () => {
    const tasks = [works('prices', 'Prices'), botTask()]
    const gate = Promise.withResolvers<void>()
    const next = engineOf({
      tasks,
      answers: { 'chat.list': () => gate.promise.then(() => tasks.map(({ chat }) => chat)) },
    })
    const opens = async () => {
      gate.resolve()
      await settle()
    }
    /** What it was asked and did not say yet fails, and then it is closed. */
    const loses = async () => {
      gate.reject(new Error('The connection to the engine was closed'))
      next.client.close()
      await settle()
    }
    return { ...next, opens, loses }
  }
  const [lost, late, newest] = [connection(), connection(), connection()]
  engine.client.close()
  await connects(lost)
  await lost.loses()
  expect(editor() === box).toBe(true)
  await connects(late)
  await connects(newest)
  await newest.opens()
  await late.opens()
  expect(editor() === box).toBe(true)
  expect(keysIn()).toBe('the message box')
  await press('Enter')
  expect([lost, late, newest].map((one) => one.turns().length)).toEqual([0, 0, 1])
})

test('the window says that it connects again until it shows what the new connection tells', async () => {
  const { App } = await import('../src/renderer/App.tsx')
  const tasks = [works('prices', 'Prices'), botTask()]
  const gate = Promise.withResolvers<void>()
  const first = engineOf({ tasks })
  const second = engineOf({
    tasks,
    answers: { 'chat.list': () => gate.promise.then(() => tasks.map(({ chat }) => chat)) },
  })
  const connections = [first, second]
  const connect = vi
    .spyOn(EngineClient, 'connect')
    .mockImplementation(async () => connections.shift()?.client ?? expect.fail('It connects too often'))
  location.hash = '#engine=ws://127.0.0.1:1&token=made-up'
  const holder = document.createElement('div')
  const window = createRoot(holder)
  onTestFinished(() => {
    act(() => window.unmount())
    connect.mockRestore()
    location.hash = ''
  })
  await act(async () => window.render(createElement(App)))
  await settle()
  const says = () => holder.textContent?.includes('Connecting to the engine again')
  expect([connections.length, says()]).toEqual([1, false])
  // Until then a message would go to the connection that was lost, and come back.
  first.client.close()
  await settle(400)
  expect([connections.length, says()]).toEqual([0, true])
  gate.resolve()
  await settle()
  expect(says()).toBe(false)
})

test('a question that came while the connection was away leaves the box too', async () => {
  const { engine, connects, open, editor, types, holder, button } = await opened()
  await open('Prices')
  const box = editor()
  act(() => box.focus())
  types('Also show')
  act(() => select(box, 4))
  const { workspace, chat } = works('prices', 'Prices')
  engine.client.close()
  await connects(
    engineOf({
      tasks: [{ workspace, chat: { ...chat, status: 'waiting' } }],
      answers: { 'decision.list': () => [question('prices')] },
    }),
  )
  expect(button('Show', card(holder) ?? undefined)).toBeTruthy()
  expect(editor() === box).toBe(true)
  expect(cursor()).toBe('the message box, at 4')
})

test('the cursor goes along from a new conversation into the box of its task', async () => {
  const { engine, holder, editor, types } = await opened()
  act(() => editor().focus())
  types('Build a price list')
  await press('Enter')
  await settle()
  expect(engine.turns()).toMatchObject([{ text: 'Build a price list' }])
  expect(holder.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Build a price list')
  expect(editor().textContent).toBe('')
  expect(cursor()).toBe('the message box, at 0')
})

/** What a user does in a chat: writes some words, with the cursor in the middle of them. */
const writing = async (title: string, answers?: Parameters<typeof opened>[0]) => {
  const window = await opened(answers)
  await window.open(title)
  window.types('Also show')
  await cursorTo(window.editor(), 4)
  const inBox = (words: string) => window.button(words, window.composer() ?? undefined)
  /** The button for the accounts and models. */
  const models = () => {
    const all = window.composer()?.querySelectorAll('button') ?? []
    const found = [...all].find((one) => one.textContent?.includes('Opus'))
    if (!found) throw new Error('There is no button for the models')
    return found
  }
  return { ...window, inBox, models }
}

test('⌘L opens the question that came while the user writes, and Escape brings them back to their words', async () => {
  const { engine, composer, holder, button } = await writing('Prices')
  await asks(engine, 'prices')
  expect(cursor()).toBe('the message box, at 4')
  await press('l', { metaKey: true })
  expect(composer()).toBeNull()
  expect(document.activeElement === card(holder)?.querySelector('textarea')).toBe(true)
  await press('Escape')
  expect(button('Show', card(holder) ?? undefined)).toBeTruthy()
  expect(cursor()).toBe('the message box, at 4')
})

test('a question leaves what is open over the box, and what is typed there', async () => {
  const { engine, inBox, models, types } = await writing('Prices')
  await press('k', { metaKey: true })
  await asks(engine, 'prices')
  await press('Escape')
  expect(cursor()).toBe('the message box, at 4')
  await answeredElsewhere(engine, 'prices')

  await clicks(models())
  const search = document.activeElement
  await asks(engine, 'prices')
  expect(document.activeElement === search).toBe(true)
  await press('Escape')
  expect(cursor()).toBe('the message box, at 4')
  await answeredElsewhere(engine, 'prices')

  // This dialog is of the box, and would go with it, also with one in which nothing is written yet.
  types('')
  await clicks(inBox('Add files or a folder'))
  await picks('Add a secret')
  const name = dialog('Add a secret')?.querySelector('input')
  await fills(name, 'shop')
  await asks(engine, 'prices')
  expect([name?.isConnected, name?.value, document.activeElement === name]).toEqual([true, 'shop', true])
  await press('Escape')
  expect(cursor()).toBe('the message box, at 0')
})

test('Return pressed twice for an answer does not send the words that wait in the box', async () => {
  const { engine, holder, inBox } = await writing('Prices')
  await asks(engine, 'prices')
  await press('l', { metaKey: true })
  await fills(card(holder)?.querySelector('textarea'), 'Kyat')
  const later = stopsClock()
  await press('Enter')
  expect(engine.asked.filter(({ method }) => method === 'decision.answer')).toHaveLength(1)
  expect(cursor()).toBe('the message box, at 4')
  later(200)
  await press('Enter')
  await clicks(inBox('Send'))
  expect(engine.turns()).toEqual([])
  later(400)
  await press('Enter')
  expect(engine.turns()).toMatchObject([{ text: 'Also show' }])
})

/** The task that the window shows. */
const shown = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent

/**
 * The account has nothing left, and another one has: Send only makes the usage jump, and a moment later the window says
 * what is left. Prices is at ⌘1 and Shop at ⌘2.
 */
const atZero = async () => {
  const week = { period: 'week', model: null, usedPercent: 100, resetsAt: Date.now() + 86_400_000, minutes: 10_080 }
  const used = { ...account, info: { ...account.info, limits: [week] } }
  const window = await writing('Prices', { 'account.list': () => [used, { ...account, id: 'home', label: 'Home' }] })
  for (const id of ['prices', 'shop'])
    act(() => window.engine.chat(id, { status: 'finished', lastTurn: { ...turnOf(id), status: 'finished' } }))
  await window.open('Shop')
  await window.open('Prices')
  await cursorTo(window.editor(), 4)
  return window
}
const goesTo = (tab: 1 | 2) => press(`${tab}`, { metaKey: true, code: `Digit${tab}` })

test('what is left closes with Escape alone, and Enter there sends once with the account that it offers', async () => {
  const { engine, holder, button, inBox } = await atZero()
  const later = stopsClock()
  await clicks(button('Reply to what it said. Select some of its words to reply to only those.'))
  const replies = () => holder.querySelector('[aria-label="Do not reply to it"]') !== null
  expect(replies()).toBe(true)
  await clicks(inBox('0% left'))
  await press('Escape')
  expect([dialog('What is left'), replies(), cursor()]).toEqual([null, true, 'the message box, at 4'])

  // Send makes it offer another account, while the user may still write in the box.
  await clicks(inBox('0% left'))
  later(1000)
  await press('Enter')
  await settle(600)
  expect(dialog('What is left')?.textContent).toContain('Send it with another account')
  // Return that is still down since it sent, or was pressed again before anybody could read this, was for the box.
  later(400)
  await press('Enter')
  later(400)
  await press('Enter', { repeat: true })
  await press('Enter', {}, performance.now() - 400)
  await press('Enter', { isComposing: true })
  expect([dialog('What is left') !== null, engine.turns()]).toEqual([true, []])
  await press('Enter')
  await settle(600)
  expect(engine.turns()).toMatchObject([{ text: 'Also show', accountId: 'home' }])
  expect(dialog('What is left')).toBeNull()
})

test('what is left hears no key that is for Search', async () => {
  const { engine, beside } = await atZero()
  const later = stopsClock()
  await press('Enter')
  await settle(600)
  later(1000)
  await press('k', { metaKey: true })
  await press('Escape')
  expect([dialog('Search'), dialog('What is left') !== null]).toEqual([null, true])
  await press('k', { metaKey: true })
  await fills(document.activeElement, 'Shop')
  await press('Enter')
  expect([dialog('Search'), engine.turns()]).toEqual([null, []])
  expect([shown(), beside()]).toEqual([expect.stringContaining('Prices'), 'The chat of “Shop”'])
})

test('what is left opens only where Send was pressed, and not once more when the box is back', async () => {
  const { engine, composer, holder } = await atZero()
  await press('Enter')
  await goesTo(2)
  await settle(600)
  expect(shown()).toContain('Shop')
  expect(dialog('What is left')).toBeNull()

  // The card of a question stands in the place of the box, for somebody who does not write.
  await goesTo(1)
  await clicks(holder.querySelector('[data-message]') ?? holder)
  await asks(engine, 'prices')
  expect(composer()).toBeNull()
  await answeredElsewhere(engine, 'prices')
  await settle(600)
  expect(composer()).not.toBeNull()
  expect(dialog('What is left')).toBeNull()
})

test('what is open over the box closes with its task, and the cursor is in the box of the other one', async () => {
  const { editor, inBox, models } = await atZero()
  await act(async () => pasteInto(editor(), [new File(['x'], 'cards.png', { type: 'image/png' })]))
  await settle()
  const chip = () => editor().querySelector('[data-chip]') ?? expect.fail('There is no picture')
  for (const part of [() => inBox('Add files or a folder'), models, chip, () => inBox('0% left')]) {
    await clicks(part())
    const open = () => document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')
    expect(open()).not.toBeNull()
    await goesTo(2)
    expect([open(), keysIn()]).toEqual([null, 'the message box'])
    await goesTo(1)
    expect(open()).toBeNull()
  }
})

/** Made-up passwords, in parts, so that nothing in the repository looks like one. */
const [PASSWORD, TOKEN] = [
  ['Pa55', 'w0rd', '2026'],
  ['Ab12', 'cd34', 'ef56'],
].map((parts) => parts.join('-')) as [string, string]
const secret = (name: string): Chip => ({ k: 'secret', chatId: 'prices', name, path: `/secrets/prices/${name}` })

/**
 * Prices is at ⌘1 and Shop, with words of its own, at ⌘2. The engine keeps a secret only when the test says so, or says
 * then why it cannot.
 */
const withSecrets = async (why?: string) => {
  const kept: (() => void)[] = []
  const window = await writing('Prices', {
    'secret.add': ({ name, chatId }) =>
      new Promise((resolve, reject) => {
        kept.push(() => (why ? reject(new Error(why)) : resolve({ name, path: `/secrets/${chatId}/${name}` })))
      }),
  })
  saveDraft('chat:shop', 'Words of the shop')
  await window.open('Shop')
  await window.open('Prices')
  await cursorTo(window.editor(), 4)
  /** The engine has kept what it was asked to keep until now, and then the next one. */
  const keeps = async () => {
    for (let next = kept.shift(); next; next = kept.shift()) {
      next()
      await settle()
    }
  }
  const asked = () => window.engine.asked.flatMap(({ method, params }) => (method === 'secret.add' ? [params] : []))
  return { ...window, keeps, asked }
}

test('a secret is asked for in its own task alone, and the last letters of it stand in no message', async () => {
  let copied = Promise.resolve(PASSWORD)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: () => copied } })
  const { editor, keeps, asked } = await withSecrets()
  const asks = () => dialog('Add a secret')
  const copies = () => press('v', { altKey: true, metaKey: true, code: 'KeyV' })
  await copies()
  await fills(asks()?.querySelector('input'), 'shop-key')
  await goesTo(2)
  expect([asks(), keysIn(), editor().textContent]).toEqual([null, 'nothing', 'Words of the shop'])
  // Nor does it open there when the clipboard is read only then.
  await goesTo(1)
  await cursorTo(editor(), 4)
  let read = (_: string) => {}
  copied = new Promise((resolve) => {
    read = resolve
  })
  await copies()
  await goesTo(2)
  read(PASSWORD)
  await settle()
  expect([asks(), asked()]).toEqual([null, []])

  // Where it was asked for, its chip goes where the cursor was, however late the engine has kept it.
  await goesTo(1)
  await cursorTo(editor(), 4)
  await copies()
  await fills(asks()?.querySelector('input'), 'shop-key')
  await press('Enter')
  await goesTo(2)
  await keeps()
  expect(asked()).toEqual([{ chatId: 'prices', name: 'shop-key', value: PASSWORD }])
  expect([asks(), editor().textContent]).toEqual([null, 'Words of the shop'])
  expect(partsOf(readDraft('chat:prices'))).toEqual(['Also show ', secret('shop-key'), ' '])
})

test.each([
  ['Make it a secret', `DB_PASSWORD=${PASSWORD}`, ['DB_PASSWORD=', secret('db-password')]],
  [
    'Make them secrets',
    `DB_PASSWORD=${PASSWORD}\nAPI_TOKEN=${TOKEN}`,
    ['DB_PASSWORD=', secret('db-password'), '\nAPI_TOKEN=', secret('api-token')],
  ],
])(
  '"%s" takes the values out of the message that has them, also when another task is shown by then',
  async (name, pasted, left) => {
    const { editor, inBox, types, keeps } = await withSecrets()
    types('')
    act(() => pasteInto(editor(), [], pasted))
    await settle()
    await clicks(inBox(name))
    if (dialog('Add a secret')) await press('Enter')
    await goesTo(2)
    await keeps()
    expect([dialog('Add a secret'), editor().textContent]).toEqual([null, 'Words of the shop'])
    expect(partsOf(readDraft('chat:prices'))).toEqual(left)
  },
)

test.each([
  ['Make it a secret', `DB_PASSWORD=${PASSWORD}`],
  ['Make them secrets', `DB_PASSWORD=${PASSWORD}\nAPI_TOKEN=${TOKEN}`],
])(
  '"%s" that could not be done is said in the task that has the values, and offered there again',
  async (name, pasted) => {
    const { editor, inBox, types, keeps, composer } = await withSecrets('There is no room for it')
    types('')
    act(() => pasteInto(editor(), [], pasted))
    await settle()
    await clicks(inBox(name))
    if (dialog('Add a secret')) await press('Enter')
    await goesTo(2)
    await keeps()
    const says = () => composer()?.querySelector('[role="status"]')?.textContent ?? null
    expect([shown(), says()]).toEqual(['WShop', null])
    await goesTo(1)
    expect(says()).toMatch(/^[\w-]+ was not kept: There is no room for it/i)
    expect(inBox(name)).toBeTruthy()
    // It goes with the words that it is about, and those of another task have nothing to do with it.
    types('')
    await settle()
    expect(says()).toBeNull()
  },
)

test('Return that ends a word picks nothing in Search, nor in the menu of the models', async () => {
  const { models, beside } = await writing('Prices')
  await press('k', { metaKey: true })
  await fills(document.activeElement, 'Shop')
  await press('Enter', { isComposing: true })
  expect(dialog('Search')).not.toBeNull()
  expect(shown()).toContain('Prices')
  await press('Enter')
  expect(dialog('Search')).toBeNull()
  expect(beside()).toBe('The chat of “Shop”')
  await press('Escape')
  expect(beside()).toBeNull()
  reads()

  /** Ends a word with Return and drops the next one with Escape, and says in which field that was. */
  const composes = async () => {
    await fills(document.activeElement, 'Opus')
    await press('Enter', { isComposing: true })
    await press('Escape', { isComposing: true })
    return document.activeElement?.getAttribute('placeholder')
  }
  await clicks(models())
  expect(await composes()).toBe('Search models and accounts')
  await fills(document.activeElement, '')
  await picks('Model')
  expect(await composes()).toBe('Search models')
})

test('the words that are selected in the chat stay so when the Terminal closes', async () => {
  const { holder } = await writing('Prices')
  const said = holder.querySelector('[data-message]') ?? expect.fail('There is no message')
  await press('j', { metaKey: true })
  await clicks(said)
  act(() => getSelection()?.selectAllChildren(said))
  await press('j', { metaKey: true })
  await settle(300)
  expect(keysIn()).toBe('nothing')
  expect(getSelection()?.toString()).toBe(said.textContent)
})

test('where the cursor was in the words of one task means nothing in those of another', async () => {
  const { holder, open } = await writing('Prices')
  saveDraft('chat:shop', 'Another thing')
  await clicks(holder.querySelector('[data-message]') ?? holder)
  await open('Shop')
  await press('l', { metaKey: true })
  expect(cursor()).toBe('the message box, at 13')
})

test('the cursor that moved right before Search opened comes back to its new place', async () => {
  const { editor } = await writing('Prices')
  act(() => {
    // The window says that it moved only a moment later.
    select(editor(), 7)
    editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }))
  })
  await settle()
  expect(dialog('Search')).not.toBeNull()
  await press('Escape')
  expect(cursor()).toBe('the message box, at 7')
})

test.each(['Prices', 'Vecdo Bot'])('Send pressed with the mouse leaves the cursor in the box of %s', async (title) => {
  const { engine, editor, inBox, types } = await writing(title)
  await clicks(inBox('Send'))
  expect(engine.turns()).toMatchObject([{ text: 'Also show' }])
  expect(cursor()).toBe('the message box, at 0')
  // Reached with Tab, it gives them back, because it goes with the words.
  types('Euro')
  act(() => inBox('Send').focus())
  act(() => inBox('Send').click())
  await settle()
  expect(engine.turns()).toHaveLength(2)
  expect(editor().textContent).toBe('')
  expect(cursor()).toBe('the message box, at 0')
})

test.each(['Prices', 'Vecdo Bot'])(
  'a press in the frame of the box beside the words leaves the cursor in %s',
  async (title) => {
    const { composer, holder, editor } = await writing(title)
    const frame = () => {
      const found = composer()
      if (!found) throw new Error('There is no composer')
      return found
    }
    /** Beside the words, and between the buttons under them. */
    const room = () => [frame(), editor().parentElement, ...frame().querySelectorAll('div > button + span')]
    for (const beside of room()) {
      if (!beside) throw new Error('There is no room')
      await clicks(beside)
      expect(cursor()).toBe('the message box, at 4')
    }
    // The frame of the box belongs to it: somebody who was elsewhere writes in it after a press there.
    await clicks(holder.querySelector('[data-message]') ?? holder)
    expect(cursor()).toBe('nothing')
    await clicks(frame())
    expect(cursor()).toBe('the message box, at 4')
  },
)

test.each(['Prices', 'Shop', 'Vecdo Bot'])('the menus of the box give the cursor back in %s', async (title) => {
  const { inBox, models } = await writing(title)
  const menu = () => document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')
  await clicks(inBox('Add files or a folder'))
  expect(menu()).not.toBeNull()
  expect(keysIn()).not.toBe('the message box')
  await press('Escape')
  expect(menu()).toBeNull()
  expect(cursor()).toBe('the message box, at 4')

  // The accounts and models: its field takes the cursor out of the box.
  await clicks(models())
  expect(keysIn()).not.toBe('the message box')
  await press('Escape')
  expect(cursor()).toBe('the message box, at 4')
  if (title !== 'Shop') return

  // In a main chat: to whom it goes.
  const to = 'Send it to the main chat or to one of its tasks'
  await clicks(inBox(to))
  await press('Escape')
  expect(cursor()).toBe('the message box, at 4')
  await clicks(inBox(to))
  await press('ArrowDown')
  await press('ArrowDown')
  await press('Enter')
  expect(inBox(to).textContent).toContain('Cart')
  expect(cursor()).toBe('the message box, at 4')
})

test.each(['Prices', 'Vecdo Bot'])('⌘L puts the cursor where it was in %s', async (title) => {
  const { holder } = await writing(title)
  await clicks(holder.querySelector('[data-message]') ?? holder)
  expect(cursor()).toBe('nothing')
  await press('l', { metaKey: true })
  expect(cursor()).toBe('the message box, at 4')
})

test('with the card of a question in the chat of Vecdo Bot, Reply and ⌘L write to the bot and never into the card', async () => {
  const { engine, holder, button } = await writing('Vecdo Bot')
  const { workspace } = works('prices', 'Prices')
  act(() => engine.tells({ kind: 'workspace', workspace: { ...workspace, leadChatId: 'bot' } }))
  await asks(engine, 'prices')
  const reply = async () => {
    const buttons = [...holder.querySelectorAll('button')].filter(({ title }) =>
      title.startsWith('Reply to what it said'),
    )
    await clicks(buttons.at(-1) ?? holder)
  }
  const elsewhere = () => clicks(holder.querySelector('[data-message]') ?? holder)
  const asked = card(holder)
  if (!asked) throw new Error('There is no card')
  await elsewhere()
  await press('l', { metaKey: true })
  expect(cursor()).toBe('the message box, at 4')
  await reply()
  expect(cursor()).toBe('the message box, at 4')

  // Folded, its field is hidden, and takes no keys.
  await clicks(button('Fold while you read', asked))
  await elsewhere()
  await press('l', { metaKey: true })
  expect(cursor()).toBe('the message box, at 4')
  await reply()
  expect(cursor()).toBe('the message box, at 4')
})

test.each(['Prices', 'Vecdo Bot'])('what opens over the window gives the cursor back in %s', async (title) => {
  const { engine, button } = await writing(title)
  await press('k', { metaKey: true })
  expect(dialog('Search')?.contains(document.activeElement)).toBe(true)
  await press('Escape')
  expect(dialog('Search')).toBeNull()
  expect(cursor()).toBe('the message box, at 4')

  await press('i', { metaKey: true, shiftKey: true })
  const box = dialog('Keep an idea')
  expect(box?.contains(document.activeElement)).toBe(true)
  writesInto(box?.querySelector('[data-composer]'), 'A list of prices for shops')
  await press('Escape')
  await settle()
  expect(dialog('Keep an idea')).toBeNull()
  expect(engine.asked.filter(({ method }) => method === 'idea.save')).toHaveLength(1)
  expect(cursor()).toBe('the message box, at 4')
  // Nor does the line that says that it is kept take it, when they put it away.
  await clicks(button('OK'))
  expect(cursor()).toBe('the message box, at 4')
})

test('the Terminal gives the cursor back when it closes, and never to the box of another task', async () => {
  const { open } = await writing('Prices')
  await press('j', { metaKey: true })
  expect(keysIn()).toBe('Terminal')
  await press('j', { metaKey: true })
  await settle(300)
  expect(cursor()).toBe('the message box, at 4')

  // With the keys in the shell of one task, what is typed next is for a shell, and no message to the agent of the other.
  await press('j', { metaKey: true })
  expect(keysIn()).toBe('Terminal')
  await open('Shop')
  expect(keysIn()).not.toBe('the message box')
})

const shell = () => document.querySelector<HTMLElement>('[aria-label="Terminal"]')

test('the Terminal takes the keys from who opens it, and never when it comes by itself', async () => {
  const { engine, connects, open, editor, types, button } = await writing('Prices')
  await press('j', { metaKey: true })
  expect(keysIn()).toBe('Terminal')
  await cursorTo(editor(), 4)
  // With a new connection its shell begins anew, while the user writes a message,
  const again = () => engineOf({ tasks: [works('prices', 'Prices'), works('shop', 'Shop'), botTask()] })
  const second = again()
  engine.client.close()
  await connects(second)
  expect(cursor()).toBe('the message box, at 4')
  // or a command in it.
  act(() => shell()?.focus())
  const third = again()
  second.client.close()
  await connects(third)
  expect(keysIn()).toBe('Terminal')

  // It is open beside each task, so it is there again when the user comes back to one.
  await open('Shop')
  types('Another thing')
  await cursorTo(editor(), 7)
  await press(',', { metaKey: true })
  await clicks(button('Back to tasks'))
  expect(shell()).not.toBeNull()
  expect(keysIn()).not.toBe('Terminal')
  // One that is archived has none beside it, until it is restored or another one is shown.
  const archive = async (archivedAt: number | null) => {
    act(() => third.tells({ kind: 'workspace', workspace: { ...works('shop', 'Shop').workspace, archivedAt } }))
    await settle(300)
    return shell() === null
  }
  expect([await archive(1), await archive(null)]).toEqual([true, false])
  expect(keysIn()).not.toBe('Terminal')
  await archive(2)
  await open('Prices')
  expect(shell()).not.toBeNull()
  expect(keysIn()).not.toBe('Terminal')
  // Once they close that one, it is theirs that opens there next.
  await press('j', { metaKey: true })
  await settle(300)
  await press('j', { metaKey: true })
  expect(keysIn()).toBe('Terminal')
})

test('the box of the task that a new conversation became has the cursor, also with the Terminal beside it', async () => {
  const { engine, open, editor, types } = await opened()
  await open('Prices')
  await press('j', { metaKey: true })
  await press('n', { metaKey: true })
  types('Build a price list')
  await cursorTo(editor(), 4)
  await press('Enter')
  await settle()
  expect(engine.turns()).toMatchObject([{ text: 'Build a price list' }])
  expect(shell()).not.toBeNull()
  expect(cursor()).toBe('the message box, at 0')
})

/** The user reads higher up in a chat that is longer than the window is high. */
const readsHigherUp = async (holder: HTMLElement) => {
  act(() => {
    let box = holder.querySelector('[data-message]')?.parentElement
    for (; box && box !== holder; box = box.parentElement) {
      Object.defineProperties(box, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 } })
      box.scrollTop = 0
      box.dispatchEvent(new Event('scroll'))
    }
  })
  await settle()
}

test.each(['Prices', 'Vecdo Bot'])(
  'the way to the latest message leaves the cursor in the box of %s',
  async (title) => {
    const { holder, button } = await writing(title)
    await readsHigherUp(holder)
    await clicks(button('Go to the latest message'))
    expect(cursor()).toBe('the message box, at 4')
  },
)

test('the way to the latest message says how the task stands, as its mark does', async () => {
  const { engine, holder, button } = await writing('Prices')
  await readsHigherUp(holder)
  const says = async (chat: Partial<Chat>) => {
    act(() => engine.chat('prices', chat))
    await settle()
    return button('Go to the latest message').textContent
  }
  // Its answer ended with a question, which stands at the end of the chat.
  expect(await says({ state: asking('Which currency?') })).toBe('Waits for you')
  const works = { status: 'running', lastTurn: { ...turnOf('prices'), status: 'running' } } as const
  expect(await says({ ...works, state: stands('works') })).toBe('Working')
  // Its turn still runs, and no agent works in it: it only has a command left, or somebody looks at what it asks.
  expect(await says({ ...works, state: stands('watches', { waitsFor: 'command' }) })).toBe('Latest')
  expect(await says({ ...works, state: stands('works', { waitsFor: 'decider' }) })).toBe('Latest')
  expect(await says({ status: 'finished', state: stands('done') })).toBe('Latest')
})

test('a chat in which nothing moves any more says so where else the work of its agent stands, like every list', async () => {
  const { engine, holder } = await writing('Prices')
  const says = async (chat: Partial<Chat>) => {
    act(() =>
      engine.chat('prices', { status: 'running', lastTurn: { ...turnOf('prices'), status: 'running' }, ...chat }),
    )
    await settle()
    return holder.textContent ?? ''
  }
  expect(await says({ state: stands('works') })).toContain('Thinking')
  const what = 'Nothing moves in it any more'
  const text = await says({ state: stands('problem', { what }) })
  expect([text.includes(what), text.includes('Thinking')]).toEqual([true, false])
})

test('what offers another account above the box leaves the cursor in it', async () => {
  const second = { ...account, id: 'second', label: 'Home' }
  const { engine, models, button } = await writing('Prices', { 'account.list': () => [account, second] })
  await clicks(models())
  await picks('Account')
  await picks('Home')
  await press('Escape')
  expect(cursor()).toBe('the message box, at 4')
  await clicks(button('After this answer'))
  expect(cursor()).toBe('the message box, at 4')

  // And once a limit stopped the task.
  const failure = { reason: 'limit', message: 'Reached the limit' } as const
  act(() => engine.chat('prices', { status: 'failed', lastTurn: { ...turnOf('prices'), status: 'failed', failure } }))
  await settle()
  await clicks(button('Not now'))
  expect(cursor()).toBe('the message box, at 4')
})

test('the menus under a new conversation give the cursor back', async () => {
  const { editor, types, button } = await opened({ 'project.branches': () => [], 'github.repos': () => [] })
  types('Build a price list')
  await cursorTo(editor(), 4)
  for (const name of ['Folder: shop', 'Branch: New branch from main', 'Add another repository of this product']) {
    await clicks(button(name))
    expect(keysIn()).not.toBe('the message box')
    await press('Escape')
    expect(cursor()).toBe('the message box, at 4')
  }
})

/** The box for a new idea, over the window. */
const ideaBox = async () => {
  await press('i', { metaKey: true, shiftKey: true })
  const box = dialog('Keep an idea')
  const words = box?.querySelector<HTMLElement>('[data-composer]')
  if (!box || !words) throw new Error('There is no box for an idea')
  return { box, words }
}

const ideaOf = (id: unknown, text: unknown): Idea => ({
  ...{ id: String(id), text: String(text), chips: [], attachments: [], folders: [], projectId: null },
  ...{ createdAt: 1, changedAt: 1, usedAt: null },
})
/** The engine keeps each idea, as `ideaBox` writes one, and has an older one. */
const keepsIdeas = {
  'idea.list': () => [ideaOf('cards', 'Bigger cards')],
  'idea.save': ({ id, text }: Record<string, unknown>) => ideaOf(id, text),
  'idea.append': ({ ideaId, text }: Record<string, unknown>) => ideaOf(ideaId, `Bigger cards\n\n${text}`),
}

/** Return closes what is open, is pressed once more before anybody saw that, and held down a little longer. */
const returnsTwice = async (later: (ms: number) => void) => {
  await press('Enter')
  later(200)
  await press('Enter')
  later(400)
  await press('Enter', { repeat: true })
}

test('Return pressed twice in what is open over the box sends no unfinished message', async () => {
  const { engine } = await writing('Prices', keepsIdeas)
  const later = stopsClock()
  writesInto((await ideaBox()).words, 'Round corners')
  await returnsTwice(later)
  expect([dialog('Keep an idea'), cursor(), engine.turns()]).toEqual([null, 'the message box, at 4', []])
  // In Search, on the task that is there already.
  await press('k', { metaKey: true })
  await fills(document.activeElement, 'Prices')
  await returnsTwice(later)
  expect([dialog('Search'), cursor(), engine.turns()]).toEqual([null, 'the message box, at 4', []])
  // After Escape it is a press of its own.
  await press('k', { metaKey: true })
  await press('Escape')
  await press('Enter')
  expect(engine.turns()).toMatchObject([{ text: 'Also show' }])
})

test('nor in the menu of the models or the dialog of a secret, after which the box takes the keys itself', async () => {
  const { engine, editor, inBox, models, types, keeps } = await withSecrets()
  const later = stopsClock()
  types('Also show')
  await clicks(models())
  await fills(document.activeElement, 'Opus')
  await returnsTwice(later)
  expect([keysIn(), engine.turns()]).toEqual(['the message box', []])

  types('')
  act(() => pasteInto(editor(), [], `Use this one: DB_PASSWORD=${PASSWORD}`))
  await settle()
  await clicks(inBox('Make it a secret'))
  await press('Enter')
  await keeps()
  expect([dialog('Add a secret'), keysIn()]).toEqual([null, 'the message box'])
  later(200)
  await press('Enter')
  expect(engine.turns()).toEqual([])
  later(400)
  await press('Enter')
  expect(engine.turns()).toHaveLength(1)
})

test('nor does it keep an automation that is not finished', async () => {
  const { engine, holder, button } = await opened()
  const later = stopsClock()
  await clicks(button('Automations'))
  await clicks(button('New automation'))
  await fills(holder.querySelector('input[placeholder="Like Dependency check"]'), 'Prices')
  const words = holder.querySelector<HTMLElement>('[data-composer]') ?? expect.fail('There is no box')
  writesInto(words, 'Look at the pri')
  act(() => words.focus())
  const saves = () => engine.asked.filter(({ method }) => method === 'automation.save').length
  const models = [...holder.querySelectorAll('button')].find((one) => one.textContent?.includes('Opus'))
  await clicks(models ?? expect.fail('There is no button for the models'))
  await fills(document.activeElement, 'Opus')
  await returnsTwice(later)
  expect([document.activeElement === words, saves()]).toEqual([true, 0])
  later(600)
  await press('Enter')
  expect(saves()).toBe(1)
})

test('Return pressed twice to choose an older idea leaves the empty box there, for the words that come next', async () => {
  const { engine } = await writing('Prices', keepsIdeas)
  const later = stopsClock()
  const { box, words } = await ideaBox()
  await press('f', { metaKey: true })
  await fills(document.activeElement, 'cards')
  await returnsTwice(later)
  expect([box.isConnected, box.querySelector('h2')?.textContent]).toEqual([true, 'Add to “Bigger cards”'])
  expect(document.activeElement === words).toBe(true)
  // A press of its own closes an empty box, as before.
  later(600)
  await press('Enter')
  expect([dialog('Keep an idea'), cursor()]).toEqual([null, 'the message box, at 4'])

  // With words in it already, the first one chooses where they go and the second one sends them there.
  const again = await ideaBox()
  writesInto(again.words, 'Round')
  await press('f', { metaKey: true })
  await fills(document.activeElement, 'cards')
  await press('Enter')
  later(200)
  await press('Enter')
  expect(dialog('Keep an idea')).toBeNull()
  const added = engine.asked.filter(({ method }) => method === 'idea.append')
  expect(added.map(({ params }) => params.text)).toEqual(['Round'])
  expect(engine.turns()).toEqual([])
})

test('nor does it start a new conversation, answer an agent or run a command that is not finished', async () => {
  const { engine, open, holder, types, editor, button } = await opened({
    ...{ 'project.branches': () => [], 'github.repos': () => [] },
    ...keepsIdeas,
  })
  const later = stopsClock()
  const keepsOne = async () => {
    writesInto((await ideaBox()).words, 'Round corners')
    await returnsTwice(later)
    expect(dialog('Keep an idea')).toBeNull()
  }
  types('Build a price list')
  await cursorTo(editor(), 4)
  await clicks(button('Folder: shop'))
  await press('ArrowDown')
  await returnsTwice(later)
  expect(cursor()).toBe('the message box, at 4')
  await keepsOne()
  expect([cursor(), engine.asked.some(({ method }) => method === 'chat.create')]).toEqual([
    'the message box, at 4',
    false,
  ])

  await open('Prices')
  await asks(engine, 'prices')
  const answer = card(holder)?.querySelector('textarea')
  act(() => answer?.focus())
  await fills(answer, 'Not Kya')
  await keepsOne()
  expect(document.activeElement === answer).toBe(true)
  expect(engine.asked.filter(({ method }) => method === 'decision.answer')).toEqual([])

  await press('j', { metaKey: true })
  const runs = vi.fn()
  shell()?.addEventListener('keydown', runs)
  await keepsOne()
  expect([keysIn(), runs.mock.calls]).toEqual(['Terminal', []])
  await press('Enter')
  expect(runs).toHaveBeenCalledOnce()
})

test('a press on a button that is off, like Keep of an empty idea, leaves the cursor in the words', async () => {
  const { button } = await opened()
  const { box, words } = await ideaBox()
  const keep = button('Keep', box)
  expect(keep.matches(':disabled')).toBe(true)
  await clicks(keep)
  expect(document.activeElement === words).toBe(true)
})

test('a picture that is looked at over the words has the keys meanwhile, and gives them back', async () => {
  const { engine } = await opened()
  const { box, words } = await ideaBox()
  await act(async () => pasteInto(words, [new File(['x'], 'cards.png', { type: 'image/png' })]))
  await settle()
  await clicks(words.querySelector('[data-chip]') ?? expect.fail('There is no picture'))
  await picks('Preview')
  expect(keysIn()).toBe('nothing')
  // Enter keeps no idea that is under it, and Escape closes only the picture.
  await press('Enter')
  await press('Escape')
  expect([box.isConnected, engine.asked.some(({ method }) => method === 'idea.save')]).toEqual([true, false])
  expect(document.activeElement === words).toBe(true)
})

test('the line that says into which idea the words went leaves the cursor in the box', async () => {
  const idea: Idea = {
    ...{ id: 'cards', text: 'Bigger cards', chips: [], attachments: [], folders: [], projectId: null },
    ...{ createdAt: 1, changedAt: 1, usedAt: null },
  }
  const { button } = await writing('Prices', {
    'idea.list': () => [idea],
    'idea.append': ({ text }) => ({ ...idea, text: `${idea.text}\n\n${text}`, changedAt: 2 }),
  })
  const { words } = await ideaBox()
  await press('f', { metaKey: true })
  await press('ArrowDown')
  await press('Enter')
  writesInto(words, 'Round')
  await press('Enter')
  expect(cursor()).toBe('the message box, at 4')
  await clicks(button('OK'))
  expect(cursor()).toBe('the message box, at 4')
})

test('the menu for the project of an idea gives the cursor back', async () => {
  const { button } = await opened()
  const { box, words } = await ideaBox()
  writesInto(words, 'A list of prices')
  await cursorTo(words, 4)
  await clicks(button('Any project', box))
  expect(document.activeElement).not.toBe(words)
  await press('ArrowDown')
  await press('ArrowDown')
  await press('Enter')
  expect(document.activeElement === words).toBe(true)
  expect(selectionOf(words)).toEqual({ from: 4, to: 4 })
})
