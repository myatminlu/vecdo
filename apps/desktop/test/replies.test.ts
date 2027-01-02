// @vitest-environment jsdom
import {
  type Account,
  BOT_DEFAULTS,
  type Chat,
  type ChatEvent,
  type Decision,
  type LeftStep,
  type Project,
  type Quote,
  quotedWho,
  quoteLine,
  type Settings,
  sayYes,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { act, type ComponentProps, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { readReply, saveDraft } from '../src/renderer/composer/drafts.ts'
import { NO_PAGES } from '../src/renderer/panel/pages.ts'
import { PANEL_START } from '../src/renderer/panel/tools.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { NOT_READ } from '../src/renderer/state/feed.ts'
import conversation from '../src/renderer/task/Conversation.module.css'
import { partOf, placeOf, quoteOfBlock, replyToOf, showLater } from '../src/renderer/task/replies.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// Replying to a message, as the owner chose on 2026-12-23 (A1): Reply under each message of the user and of an agent,
// the quote over the words in the composer, and in the sent message, whose click shows where it was said.

let Conversation: typeof import('../src/renderer/task/Conversation.tsx').Conversation
let TaskView: typeof import('../src/renderer/task/TaskView.tsx').TaskView
let BotPage: typeof import('../src/renderer/bot/BotPage.tsx').BotPage

/** The messages that were scrolled to, by the key of their block. */
const scrolledTo: (string | null)[] = []

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this.getAttribute('data-message'))
  }
  HTMLElement.prototype.scrollTo ??= () => {}
  Range.prototype.getBoundingClientRect = () => ({ left: 100, width: 80, top: 300, bottom: 320 }) as DOMRect
  ;({ Conversation } = await import('../src/renderer/task/Conversation.tsx'))
  ;({ TaskView } = await import('../src/renderer/task/TaskView.tsx'))
  ;({ BotPage } = await import('../src/renderer/bot/BotPage.tsx'))
}, 60_000)

const unmounts: (() => void)[] = []
beforeEach(() => {
  scrolledTo.length = 0
  showLater(null)
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

/** Until what was begun shows: also what waits for the next frame, which a busy computer draws later than a timer. */
const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40))
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const render = async (next: ReactNode) => {
    act(() => root.render(next))
    await flush()
  }
  await render(what)
  return Object.assign(holder, { render })
}
const buttons = (words: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll('button')].filter((one) => one.textContent?.trim() === words)
const button = (words: string, within: ParentNode = document.body) => {
  const found = [...within.querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === words || one.getAttribute('aria-label') === words,
  )
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const click = async (one: HTMLElement) => {
  await act(async () => one.click())
  await flush()
}

const AT = new Date(2026, 11, 22, 14, 3).getTime()
const event = (chatId: string, seq: number, what: Record<string, unknown>, turnId = 't') =>
  ({ chatId, turnId, seq, at: AT + seq * 60_000, event: what }) as unknown as ChatEvent

/** A chat with one turn: what the user asked, a first word of the agent, a step, and its answer. */
const talk = (chatId: string) => [
  event(chatId, 1, { type: 'turn.started', text: 'ဈေးနှုန်းကို ပြင်ပေးပါ', accountId: 'a', model: 'opus' }),
  event(chatId, 2, { type: 'text.delta', text: 'Looking at the prices.' }),
  event(chatId, 3, { type: 'tool.started', id: 'x', kind: 'read', title: 'Read price.ts' }),
  event(chatId, 4, { type: 'tool.finished', id: 'x', ok: true }),
  event(chatId, 5, { type: 'text.delta', text: '## Two ways\n\n1. **Round** to ' }),
  event(chatId, 6, { type: 'text.delta', text: '10\n2. Keep [the table](https://example.com/t)' }),
  event(chatId, 7, { type: 'turn.finished' }),
]

test('a quote is of one message, with its place, who wrote it and only its words', () => {
  const blocks = transcript(talk('c'))
  const quotes = blocks.map((block) => quoteOfBlock(block, 'c')).filter((quote) => quote !== null)
  expect(quotes.map(({ seq, who, at }) => [seq, who, at])).toEqual([
    [1, 'user', AT + 60_000],
    [2, 'agent', AT + 2 * 60_000],
    [5, 'agent', AT + 5 * 60_000],
  ])
  const answer = quotes[2] as Quote
  expect(quoteLine(answer.text)).toBe('Two ways Round to 10 Keep the table')
  // A client says which message it is, and only the words that the user selected: the engine reads the rest itself.
  expect(replyToOf(answer, 'c')).toEqual({ seq: 5 })
  expect(replyToOf(answer, 'main')).toEqual({ seq: 5, chatId: 'c' })
  expect(replyToOf(partOf(answer, '  Round to 10 '), 'c')).toEqual({ seq: 5, words: 'Round to 10' })
  // The place of what it is in: the message that begins with it, else the one that has it.
  expect(placeOf({ chatId: 'c', seq: 5 }, blocks, 'c')).toBe('5')
  expect(placeOf({ chatId: 'c', seq: 6 }, blocks, 'c')).toBe('5')
  expect(placeOf({ chatId: 'other', seq: 5 }, blocks, 'c')).toBeNull()
  // Of a chat that is read only from later on, what came before is not here.
  expect(placeOf({ chatId: 'c', seq: 1 }, blocks.slice(1), 'c')).toBeNull()
})

test('the status of an answer is no words of a quote, and nobody is quoted as the user who is not', () => {
  const status = '```vecdo-status\n{ "done": { "title": "ပြီးပြီ", "items": ["Tests pass"] } }\n```'
  const blocks = transcript([
    event('c', 1, { type: 'turn.started', text: 'Go on', byVecdo: true, accountId: 'a', model: 'opus' }),
    event('c', 2, { type: 'text.delta', text: `It is fixed.\n\n${status}` }),
    event('c', 3, { type: 'turn.finished' }),
    event('c', 4, { type: 'turn.started', text: 'Test it', byBot: true, byTask: true, accountId: 'a', model: 'opus' }),
    event('c', 5, { type: 'message.added', id: 'm', text: 'Also in Safari', byTask: true }),
  ])
  const quotes = blocks.map((block) => quoteOfBlock(block, 'c')).filter((quote) => quote !== null)
  expect(quotes.map((quote) => [quotedWho(quote), quote.text])).toEqual([
    ['Vecdo', 'Go on'],
    ['Agent', 'It is fixed.'],
    ['Vecdo Bot', 'Test it'],
    ['Another task', 'Also in Safari'],
  ])
  expect(quotedWho({ who: 'agent' }, 'Vecdo Bot')).toBe('Vecdo Bot')
  expect(quotedWho({ who: 'user', task: 'Checkout' })).toBe('You, in Checkout')
})

const chatOf = (events: ChatEvent[], more: Partial<ComponentProps<typeof Conversation>> = {}) =>
  createElement(Conversation, {
    ...{ blocks: transcript(events), nameOf: () => ({ name: 'Saya', account: null }), turn: null, folder: null },
    ...{ onContinue: null, chatId: 'c' },
    ...more,
  })

test('Reply stands under the message of the user and at the end of an answer, and quotes that one', async () => {
  const quotes: Quote[] = []
  const holder = await draw(chatOf(talk('c'), { onReplyTo: (quote) => quotes.push(quote) }))
  const replies = buttons('Reply', holder)
  expect(replies).toHaveLength(2)
  for (const one of replies) await click(one)
  expect(quotes.map(({ seq, who }) => [seq, who])).toEqual([
    [1, 'user'],
    [5, 'agent'],
  ])
  // Where no message can be written, like in an archived task, there is none.
  await holder.render(chatOf(talk('c')))
  expect(buttons('Reply', holder)).toHaveLength(0)
})

test('words selected in one message are replied to alone, and words of two messages not', async () => {
  const quotes: Quote[] = []
  const holder = await draw(chatOf(talk('c'), { onReplyTo: (quote) => quotes.push(quote) }))
  const select = async (from: Node, start: number, to: Node, end: number) => {
    const range = document.createRange()
    range.setStart(from, start)
    range.setEnd(to, end)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    act(() => void document.dispatchEvent(new Event('selectionchange')))
    await flush()
  }
  const answer = holder.querySelector('[data-message="5"]') as HTMLElement
  const strong = answer.querySelector('strong')?.firstChild as Text
  await select(strong, 0, strong, 5)
  await click(button('Reply to this'))
  expect(quotes).toMatchObject([{ seq: 5, who: 'agent', text: 'Round', part: true }])
  expect(document.getSelection()?.isCollapsed ?? true).toBe(true)
  expect(buttons('Reply to this')).toHaveLength(0)

  // Three clicks end the selection at the beginning of what comes after the message.
  const asked = holder.querySelector('[data-message="1"] [data-words]') as HTMLElement
  const words = document.createTreeWalker(asked, NodeFilter.SHOW_TEXT).nextNode() as Text
  const next = holder.querySelector('[data-message="2"]') as HTMLElement
  await select(words, 0, next, 0)
  await click(button('Reply to this'))
  expect(quotes[1]).toMatchObject({ seq: 1, who: 'user', text: 'ဈေးနှုန်းကို ပြင်ပေးပါ', part: true })

  await select(words, 0, strong, 5)
  expect(buttons('Reply to this')).toHaveLength(0)
})

test('a sent reply shows its quote, and a click on that shows where it was said', async () => {
  const quote: Quote = { chatId: 'c', seq: 5, who: 'agent', at: AT, text: '**Round** to 10' }
  const elsewhere = { ...quote, chatId: 'other', task: 'Checkout' }
  const events = [
    ...talk('c'),
    event('c', 8, { type: 'turn.started', text: 'This one', quote, accountId: 'a', model: 'opus' }, 'u'),
    event('c', 9, { type: 'message.added', id: 'm', text: 'And this', quote: elsewhere }, 'u'),
  ]
  const [asked, jumps]: [Quote[], number[]] = [[], []]
  const holder = await draw(chatOf(events, { onQuote: (one) => asked.push(one), onJump: () => jumps.push(1) }))
  const [here, there] = holder.querySelectorAll<HTMLElement>('button[title="Show where it was said"]')
  expect(here?.textContent).toMatch(/^Agent · .*Round to 10$/)
  expect(there?.textContent).toContain('Checkout · ')
  await click(here as HTMLElement)
  expect(new Set(scrolledTo)).toEqual(new Set(['5']))
  expect(jumps).toHaveLength(1)
  expect(holder.querySelector('[data-message="5"]')?.classList.contains(conversation.flash as string)).toBe(true)
  expect(asked).toEqual([])
  // One that is not in this chat is opened where it is.
  await click(there as HTMLElement)
  expect(asked).toEqual([elsewhere])
  expect(jumps).toHaveLength(1)
})

test('a quoted message of another chat shows as soon as that chat is there', async () => {
  showLater({ chatId: 'c', seq: 1, at: 1 })
  const holder = await draw(chatOf([]))
  expect(scrolledTo).toEqual([])
  await holder.render(chatOf(talk('c')))
  expect(new Set(scrolledTo)).toEqual(new Set(['1']))
  scrolledTo.length = 0
  await holder.render(chatOf([...talk('c'), event('c', 8, { type: 'text.delta', text: 'More' })]))
  expect(scrolledTo).toEqual([])
})

const project = (name: string, computer = false): Project => ({
  ...{ id: name, name, path: `/Users/me/${name}`, git: !computer, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer },
})
function task(of: Project, id: string, title: string, leadChatId: string | null = null): Task {
  const lastTurn = { id: `turn-${id}`, accountId: 'a', model: 'opus', effort: null, status: 'finished', createdAt: 0 }
  const workspace: Workspace = {
    ...{ id: `w-${id}`, projectId: of.id, name: title, branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null },
    ...{ copy: false, repositories: [], leadChatId, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id, workspaceId: workspace.id, title, createdAt: 0, lastTurn: lastTurn as unknown as Chat['lastTurn'] },
    ...{ lastSeq: 7, readSeq: 7, status: 'finished', waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  return { workspace, chat }
}
const saya: Account = {
  ...{ id: 'a', family: 'claude', label: 'Saya', home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, checkedAt: 0, removedAt: null },
  info: {
    ...{ signedIn: true, limits: [] },
    models: [{ id: 'opus', name: 'Opus 5.6', isDefault: true, efforts: [], defaultEffort: null }],
  } as unknown as Account['info'],
}
const settings = {
  ...{ lastUsed: {}, defaults: {}, splitDefaults: {}, autoSwitch: false, modelOrder: [], menuModels: [] },
  vecdoBot: BOT_DEFAULTS,
} as unknown as Settings

/** The engine as a window has it, with these events of each chat, which writes down what is asked of it. */
function engine(events: Record<string, ChatEvent[]>) {
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const tabs = new Set<string>()
  // What is before the first of them is not read.
  const reads = new Map(
    Object.entries(events).map(([chatId, all]) => {
      const start = (all[0]?.seq ?? 1) - 1
      return [chatId, { ...NOT_READ, opened: true, start, events: all }]
    }),
  )
  /** How far back the window wanted to read. */
  const back: (number | undefined)[] = []
  const state = {
    client: {
      write(params: Record<string, unknown>) {
        return this.request('turn.start', params)
      },
      request: async (method: string, params: Record<string, unknown>) => {
        asked.push({ method, params })
        return ['skill.list', 'decision.list', 'files.find'].includes(method)
          ? []
          : method.startsWith('workspace.')
            ? { files: [] }
            : null
      },
    },
    browsed: { subscribe: () => () => {}, tabs: () => tabs },
    subscribeEvents: () => () => {},
    onDecision: () => () => {},
    read: (chatId: string) => reads.get(chatId) ?? NOT_READ,
    earlier: async (_chatId: string, _shows: string, more?: { seq?: number }) => void back.push(more?.seq),
    cut: () => {},
  } as unknown as EngineState
  return { state, back, sent: () => asked.filter(({ method }) => method === 'turn.start').map(({ params }) => params) }
}

const dataOf = (tasks: Task[], projects: Project[], more: Partial<EngineData> = {}): EngineData => ({
  ...NO_DATA,
  ...{ loaded: true, projects, workspaces: tasks.map(({ workspace }) => workspace) },
  ...{ chats: tasks.map(({ chat }) => chat), accounts: [saya], allAccounts: [saya], settings },
  ...more,
})

const viewOf = (state: EngineState, data: EngineData, shown: Task, onOpenTask = (_: string) => {}) =>
  createElement(TaskView, {
    ...{ state, data, task: shown, tabBar: null, onAddAccount: () => {}, onCommand: () => {}, mac: true, onOpenTask },
    ...{ panel: { ...PANEL_START, open: false }, onPanel: () => {}, pages: NO_PAGES, onPages: () => {} },
    onOpenSkill: () => {},
  })
/** The box that the composer is in, with the quote over its words. */
const composerIn = (holder: HTMLElement) => holder.querySelector('section[aria-label="Message"]') as HTMLElement

test('in a task the quote stands over the words until it is sent or taken away, and stays with the draft', async () => {
  const shop = project('shop')
  const alone = task(shop, 'c', 'Prices')
  const { state, sent } = engine({ c: talk('c') })
  saveDraft('chat:c', 'This one please')
  const holder = await draw(viewOf(state, dataOf([alone], [shop]), alone))
  await click(buttons('Reply', holder)[1] as HTMLElement)
  expect(composerIn(holder).textContent).toContain('Agent · ')
  expect(readReply('chat:c')).toMatchObject({ seq: 5 })
  await click(button('Do not reply to it', holder))
  expect(composerIn(holder).textContent).not.toContain('Agent · ')
  expect(readReply('chat:c')).toBeNull()

  await click(buttons('Reply', holder)[1] as HTMLElement)
  await click(button('Send', holder))
  expect(sent()).toMatchObject([{ chatId: 'c', text: 'This one please', replyTo: { seq: 5 } }])
  expect(composerIn(holder).textContent).not.toContain('Agent · ')
  // The next message replies to nothing.
  await act(async () => saveDraft('chat:c', 'And the tests'))
  await click(button('Send', holder))
  expect(sent()[1]).not.toHaveProperty('replyTo')
})

test('in a task the yes to what was left out is a reply to exactly its card, also where a newer one stands below', async () => {
  const shop = project('shop')
  const alone = task(shop, 'c', 'Prices')
  const left = (seq: number, id: string) => {
    const step: LeftStep = {
      ...{ id, chatId: 'c', workspaceId: 'w-c', task: 'Prices', project: 'shop', title: 'Start a workflow?' },
      ...{ detail: `gh workflow run ${id}.yml`, why: 'It goes live.', by: 'words' },
    }
    return event('c', seq, { type: 'notice', text: 'A step was left out.', steps: [step], asks: [id] })
  }
  const { state, sent } = engine({ c: [...talk('c'), left(8, 'page'), left(9, 'mails')] })
  const holder = await draw(viewOf(state, dataOf([alone], [shop]), alone))
  expect(buttons('Yes, do it', holder)).toHaveLength(2)
  // In the first moment nobody has read what the button says.
  await act(() => new Promise((resolve) => setTimeout(resolve, MEANT_MS + 100)))
  await click(button('Yes, do it', holder.querySelector('[data-message="8"]') as HTMLElement))
  // Without the reply the same words are a yes to the newest step that Vecdo showed, which is another one.
  const [yes, ...more] = sent()
  expect([yes?.chatId, yes?.text, yes?.replyTo, more]).toEqual(['c', sayYes(1), { seq: 8 }, []])
})

test('in a main chat a reply goes to the task that it is of, for that message only, unless To says another', async () => {
  const shop = project('shop')
  const main = task(shop, 'main', 'Build the shop')
  const member = task(shop, 'c', 'Checkout', 'main')
  const { state, sent } = engine({ main: talk('main'), c: talk('c') })
  const data = dataOf([main, member], [shop])
  saveDraft('chat:main', 'This one')
  const holder = await draw(viewOf(state, data, main))
  const line = holder.querySelector('[data-message^="member:1:"]') as HTMLElement
  await click(button('Reply', line))
  const to = () => holder.querySelector('button[title^="Send it to the main chat"]') as HTMLElement
  expect(to().textContent).toBe('1Checkout')
  expect(composerIn(holder).textContent).toContain('Checkout · ')
  await click(button('Send', holder))
  expect(sent()).toMatchObject([{ chatId: 'c', text: 'This one', replyTo: { seq: 7 } }])
  expect(to().textContent).toBe('Main chat')

  // The user asks the main chat about what its task said.
  await click(button('Reply', line))
  await click(to())
  const menu = [...document.body.querySelectorAll<HTMLElement>('button')].find((one) =>
    one.textContent?.includes('its own agent'),
  )
  await click(menu as HTMLElement)
  expect(to().textContent).toBe('Main chat')
  await act(async () => saveDraft('chat:main', 'Is that right?'))
  await click(button('Send', holder))
  expect(sent()[1]).toMatchObject({ chatId: 'main', text: 'Is that right?', replyTo: { seq: 7, chatId: 'c' } })
})

test('"@2" before a reply sends it to that task, with the message of the other one that it is about', async () => {
  const shop = project('shop')
  const main = task(shop, 'main', 'Build the shop')
  const [one, two] = [task(shop, 'c', 'Checkout', 'main'), task(shop, 'd', 'Emails', 'main')]
  const { state, sent } = engine({ main: talk('main'), c: talk('c'), d: [] })
  saveDraft('chat:main', '@2 Do it like this')
  const holder = await draw(viewOf(state, dataOf([main, one, two], [shop]), main))
  await click(button('Reply', holder.querySelector('[data-message^="member:1:"]') as HTMLElement))
  const to = () => holder.querySelector('button[title^="Send it to the main chat"]') as HTMLElement
  expect(to().textContent).toBe('2Emails')
  expect(composerIn(holder).textContent).toContain('Checkout · ')
  await click(button('Send', holder))
  expect(sent()).toMatchObject([{ chatId: 'd', text: 'Do it like this', replyTo: { seq: 7, chatId: 'c' } }])

  // Another one chosen in To counts then: the "@2" goes, and the quote stays.
  await act(async () => saveDraft('chat:main', '@2 And this'))
  await click(button('Reply', holder.querySelector('[data-message^="member:1:"]') as HTMLElement))
  await click(to())
  const menu = [...document.body.querySelectorAll<HTMLElement>('button')].find((row) =>
    row.textContent?.includes('its own agent'),
  )
  await click(menu as HTMLElement)
  expect(to().textContent).toBe('Main chat')
  await click(button('Send', holder))
  expect(sent()[1]).toMatchObject({ chatId: 'main', text: 'And this', replyTo: { seq: 7, chatId: 'c' } })
})

test('a quote of the main chat opens it at that message, and no reply begins while a question waits', async () => {
  const shop = project('shop')
  const main = task(shop, 'main', 'Build the shop')
  const member = task(shop, 'c', 'Checkout', 'main')
  const quote: Quote = { chatId: 'main', seq: 5, who: 'agent', at: AT, task: 'Build the shop', text: 'Round to 10' }
  const events = [
    ...talk('c'),
    event('c', 8, { type: 'turn.started', text: 'Do it so', quote, accountId: 'a', model: 'opus' }),
  ]
  const { state } = engine({ main: talk('main'), c: events })
  const opened: string[] = []
  const data = dataOf([main, member], [shop])
  const holder = await draw(viewOf(state, data, member, (id) => opened.push(id)))
  await click(holder.querySelector('button[title="Show where it was said"]') as HTMLElement)
  expect(opened).toEqual(['w-main'])
  scrolledTo.length = 0
  await holder.render(viewOf(state, data, main))
  expect(new Set(scrolledTo)).toEqual(new Set(['5']))

  const waiting = {
    ...{ id: 'd', chatId: 'main', turnId: 't', accountId: 'a', category: 'question', title: 'Which?', detail: null },
    ...{ about: null, multiple: false, options: [], status: 'waiting', answer: null, createdAt: 1, also: [] },
  } as unknown as Decision
  await holder.render(viewOf(state, { ...data, waiting: [waiting] }, main))
  expect(buttons('Reply', holder)).toHaveLength(0)
})

test('the chat of Vecdo Bot replies the same way, and reads further back for a quote that is not read yet', async () => {
  const computer = project('This computer', true)
  const own = task(computer, 'bot', 'Vecdo Bot')
  own.chat.lastSeq = 5_000
  const old: Quote = { chatId: 'bot', seq: 12, who: 'user', at: AT, text: 'Build a shop' }
  const later = talk('bot').map((one) => ({ ...one, seq: one.seq + 4_000 }))
  const events = [
    ...later,
    event('bot', 4_100, { type: 'turn.started', text: 'How is it?', quote: old, accountId: 'a', model: 'opus' }, 'u'),
  ]
  const { state, sent, back } = engine({ bot: events })
  const bot = {
    ...{ on: true, projectId: computer.id, workspaceId: own.workspace.id, chatId: 'bot', stopped: null },
    ...{ worksOn: { accountId: 'a', model: 'opus' }, problem: null, board: { goals: [] } },
  } as unknown as VecdoBot
  const data = dataOf([own], [computer], { bot })
  saveDraft('chat:bot', 'Start with this')
  const holder = await draw(
    createElement(BotPage, {
      ...{ state, data, bot, board: false, room: true, busy: false, onRoom: () => {}, onResume: vi.fn() },
      ...{
        onOpenTask: () => {},
        onManage: () => {},
        onOpenSkill: () => {},
        onOpenProject: () => {},
        onSettings: () => {},
      },
    }),
  )
  await click(buttons('Reply', holder)[1] as HTMLElement)
  expect(composerIn(holder).textContent).toContain('Vecdo Bot · ')
  await click(button('Send', holder))
  expect(sent()).toMatchObject([{ chatId: 'bot', text: 'Start with this', replyTo: { seq: 4_005 } }])
  expect(back).toEqual([])
  await click(holder.querySelector('button[title="Show where it was said"]') as HTMLElement)
  expect(back).toEqual([12])
})
