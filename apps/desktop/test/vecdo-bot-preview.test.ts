// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Attachment,
  type BotGoal,
  type Chat,
  type ChatEvent,
  type Decision,
  type GoalStands,
  type Project,
  type VecdoBot,
  VOICE_DEFAULTS,
  type Workspace,
} from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { openPart } from '../src/renderer/board/side-view.ts'
import { type BotPages, COMPUTER, closeTabs, TASKS, tabOfPage } from '../src/renderer/bot/panel.ts'
import { NO_PAGES, openPage, showPage } from '../src/renderer/panel/pages.ts'
import type { Voice } from '../src/renderer/voice/context.ts'
import * as made from './voice-setup.ts'

// What a task showed for its question is looked at on the page of Vecdo Bot like in the chat of the task, as the owner
// asked on 2026-12-23: the page with Preview, which opens beside the chat as a tab after the tasks, and the pictures.

let Shell: typeof import('../src/renderer/shell/Shell.tsx').Shell

/** The voice of the window. There is none, as in a browser, until a test makes one up. */
const heard = vi.hoisted(() => ({ voice: null as Voice | null }))
vi.mock('../src/renderer/voice/useVoice.ts', () => ({ useVoice: () => heard.voice }))

/** How wide the page of the bot is: jsdom draws nothing, so that every element is as wide as this. */
let room = 1200

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  globalThis.IntersectionObserver ??= class {
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo ??= () => {}
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => room })
  Shell = (await import('../src/renderer/shell/Shell.tsx')).Shell
}, 60_000)

beforeEach(() => {
  room = 1200
  document.hasFocus = () => true
})

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const project = (name: string, computer = false): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: !computer, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer },
})
function task(of: Project, title: string, more: Partial<Chat> = {}, leadChatId: string | null = null) {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: of.id, name: title, branch: `vecdo/${title}`, path: `/tmp/${title}` },
    ...{ base: null, copy: false, repositories: [], leadChatId, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title, createdAt: 0, lastTurn: null, lastSeq: 0 },
    ...{ readSeq: 0, status: 'finished', waitingFor: null, updatedAt: 0, context: null, continues: null },
    ...more,
  }
  return { workspace, chat }
}
const question = (chat: Chat, title: string, createdAt: number): Decision => ({
  ...{ id: crypto.randomUUID(), chatId: chat.id, turnId: 't', accountId: 'a', category: 'question', title },
  ...{ detail: null, about: null, multiple: false, status: 'waiting', answer: null, createdAt },
  ...{ answeredAt: null, byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  options: [
    { label: '1 ဗီဗီ', description: null },
    { label: '2 ပစ်တိုင်း', description: null },
  ],
})

const PAGE = 'ဇာတ်ကောင် ၃ မျိုး — ရွေးရန်'
const picture: Attachment = { id: crypto.randomUUID(), name: 'one.png', mediaType: 'image/png', size: 100 }

/**
 * The window with Vecdo Bot, which leads a task of two projects that each ask something and have shown a page of the
 * same name for it, the first with a picture.
 */
async function shown(goals: BotGoal[] = []) {
  const [computer, shop, bakery] = [project('This computer', true), project('ဆိုင်'), project('မုန့်တိုက်')]
  const own = task(computer, 'Vecdo Bot', { lastSeq: 9, readSeq: 2 })
  const first = task(shop, 'Character', { status: 'waiting' }, own.chat.id)
  const second = task(bakery, 'Logo', { status: 'waiting' }, own.chat.id)
  const waiting = [question(first.chat, 'Which character?', 1_000), question(second.chat, 'Which logo?', 2_000)]
  const events = (chat: Chat, decision: Decision, files: Attachment[]): ChatEvent[] =>
    [
      { type: 'turn.started', text: 'Draw it' },
      { type: 'artifact', name: 'options', title: PAGE, kind: 'markdown' },
      ...files.map((file) => ({ type: 'file.shown', file, title: 'One', from: `/tmp/${file.name}` })),
      { type: 'decision.asked', decisionId: decision.id, title: decision.title },
    ].map((event, n) => ({ chatId: chat.id, seq: n + 1, at: n, turnId: 't', event }) as unknown as ChatEvent)
  const chats = new Map([
    [first.chat.id, events(first.chat, waiting[0] as Decision, [picture])],
    [second.chat.id, events(second.chat, waiting[1] as Decision, [])],
  ])
  const saya = {
    ...{ id: 'a', family: 'claude', kind: 'login', label: 'Saya', createdAt: 1, removedAt: null },
    ...{ spent: 0, checkedAt: 1, keyHint: null, info: { signedIn: true, models: [], limits: [] } },
  } as unknown as Account
  const bot = {
    ...{ on: true, projectId: computer.id, workspaceId: own.workspace.id, chatId: own.chat.id, stopped: null },
    ...{ worksOn: { accountId: 'a', model: 'opus' }, problem: null },
    board: {
      ...{ at: 0, tasks: 2, projects: 2, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
      ...{ logins: [], goals },
      brakes: { agents: { used: 0, of: 6 }, tasks: { used: 0, of: 40 }, wakes: { used: 0, of: null } },
    },
  } as unknown as VecdoBot
  const all = [own, first, second]
  const lists: Record<string, unknown> = {
    'settings.get': {
      ...{ autoSwitch: false, review: false, goOnAtReset: false, goOnAfterRestart: true, keepAwake: false },
      ...{ learnPreferences: true, skillsOff: [], reviewer: null, cliPaths: {}, answerAfter: null, lastUsed: {} },
      ...{ modelOrder: [], menuModels: [], defaults: {}, askBefore: { push: true, publish: true, branch: false } },
      decider: { on: false, model: null, pauseOnUnknown: true, maxRunsPerDay: 20 },
    },
    'account.list': [saya],
    'project.list': [computer, shop, bakery],
    'workspace.list': all.map(({ workspace }) => workspace),
    'chat.list': all.map(({ chat }) => chat),
    'bot.get': bot,
  }
  const asked: { method: string; params: Record<string, unknown> }[] = []
  /** What the notes of each project say under the name of the page now. */
  const notes: Record<string, string> = { [shop.id]: '# ဗီဗီ ပုံ', [bakery.id]: '# မုန့်ပုံ' }
  const client = {
    ...{ onTerminal: () => {}, onDecision: () => {}, onBrowser: () => () => {}, watchEngine: async () => {} },
    watch: async (chatId: string, after: number, listener: (event: ChatEvent) => void) => {
      for (const event of chats.get(chatId) ?? []) if (event.seq > after) listener(event)
    },
    unwatch: async () => {},
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push({ method, params })
      if (method === 'decision.list') return params.status === 'waiting' ? waiting : []
      if (method === 'artifact.read') return { kind: 'markdown', text: notes[String(params.projectId)] }
      if (method === 'workspace.locate') return []
      if (method.startsWith('computer.')) throw new Error('This engine does not look at its computer')
      if (method === 'attachment.read') return { mediaType: 'image/png', data: '' }
      return lists[method] ?? (method.endsWith('.list') ? [] : {})
    },
  } as unknown as EngineClient
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(createElement(Shell, { client })))
  const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
  await flush()
  await flush()
  const find = (words: string) =>
    [...holder.querySelectorAll<HTMLElement>('button')].find(
      (one) => one.textContent?.trim() === words || one.getAttribute('aria-label')?.startsWith(words),
    )
  const click = async (words: string) => {
    const one = find(words)
    if (!one) throw new Error(`There is no button "${words}"`)
    await act(async () => one.click())
    await flush()
  }
  /** The tabs beside the chat, with the one shown in brackets. */
  const tabs = () =>
    [...holder.querySelectorAll('[role="tab"]')].map((tab) =>
      tab.getAttribute('aria-selected') === 'true' ? `[${tab.textContent}]` : tab.textContent,
    )
  const press = (key: string, more: KeyboardEventInit = {}) =>
    act(async () => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
      ;(document.activeElement ?? document.body).dispatchEvent(event)
    })
  await click('Vecdo Bot.')
  const of = (method: string) => asked.filter((one) => one.method === method).map(({ params }) => params)
  /** Where the user writes to the bot. */
  const composer = () => holder.querySelector('[aria-label^="Tell Vecdo Bot anything"]')
  return { holder, find, click, tabs, press, flush, of, notes, shop, bakery, own, first, second, composer }
}

test('the question of a task has its page with Preview here too, which opens beside the chat after the board', async () => {
  const { holder, click, tabs, of, notes, shop, bakery, first, second } = await shown()
  // As in the chat of the task: the page that was shown for the question, and its picture. The board stands alone.
  expect(holder.textContent).toContain('Which character?')
  expect(holder.textContent).toContain(`${PAGE}Document · shown for this questionPreview`)
  expect(holder.textContent).toContain('Shown for this question')
  expect(tabs()).toEqual([])
  expect(holder.querySelector('[aria-label="Tasks and Vecdo Bot"]')).not.toBeNull()

  await click('Preview')
  expect(tabs()).toEqual(['Tasks', `[${PAGE}]`])
  // From the chat that showed it: one that came from another project keeps its own page under a name that is taken.
  expect(of('artifact.read')).toEqual([{ projectId: shop.id, name: 'options', chatId: first.chat.id }])
  expect(holder.textContent).toContain('ဗီဗီ ပုံ')
  // The question stays beside it, to be answered while the page is looked at.
  expect(holder.textContent).toContain('Which character?')

  // The next question is of another project, with a page of the same name: a tab of its own, with its own words.
  await click('Next')
  expect(holder.textContent).toContain('Which logo?')
  expect(holder.textContent).not.toContain('Shown for this question')
  await click('Preview')
  expect(tabs()).toEqual(['Tasks', PAGE, `[${PAGE}]`])
  expect(of('artifact.read').at(-1)).toEqual({ projectId: bakery.id, name: 'options', chatId: second.chat.id })
  expect(holder.textContent).toContain('မုန့်ပုံ')

  // The task showed a new version under the same name: opened again, the tab that is there has it.
  notes[bakery.id] = '# မုန့်ပုံ အသစ်'
  await click('Preview')
  expect(tabs()).toEqual(['Tasks', PAGE, `[${PAGE}]`])
  expect(holder.textContent).toContain('မုန့်ပုံ အသစ်')

  // Without tabs it is the board alone again.
  await click(`Close ${PAGE}`)
  await click(`Close ${PAGE}`)
  expect(tabs()).toEqual([])
  expect(holder.querySelector('[aria-label="Tasks and Vecdo Bot"]')).not.toBeNull()
})

test('a picture of a question opens beside the chat too, and what is opened is still there after another page', async () => {
  const { holder, find, click, tabs } = await shown()
  await click('Preview')
  await click('Preview One')
  expect(tabs()).toEqual(['Tasks', PAGE, '[one.png]'])
  await click('Ideas')
  expect(tabs()).toEqual([])
  await click('Vecdo Bot.')
  expect(tabs()).toEqual(['Tasks', PAGE, '[one.png]'])
  const board = holder.querySelector<HTMLButtonElement>('[role="tab"]')
  await act(async () => board?.click())
  expect(tabs()).toEqual(['[Tasks]', PAGE, 'one.png'])
  // It is always the first tab, and never closes. Each of the others can be closed while it is shown, and it stays.
  expect(find('Close Tasks')).toBeUndefined()
  await click(`Close ${PAGE}`)
  expect(tabs()).toEqual(['[Tasks]', 'one.png'])
})

test('the tabs lie over the whole window and go back with Esc, and what comes in under them is not seen', async () => {
  const { holder, find, click, tabs, press, of, own } = await shown()
  const read = () => of('chat.read').filter(({ id }) => id === own.chat.id).length
  expect(read()).toBe(1)
  expect(find('Over the whole window')).toBeUndefined()
  await click('Preview')
  const edge = () => holder.querySelector('hr[aria-label="Width of the panel"]')
  expect(edge()).not.toBeNull()
  await click('Over the whole window')
  expect(edge()).toBeNull()
  // The chat keeps its place under them, out of reach of the keys and of a screen reader.
  const chat = holder.querySelector('[data-covered] > [aria-hidden="true"]')
  expect(chat?.textContent).toContain('Which character?')
  expect(find('Back to the chat')?.getAttribute('aria-label')).toBe('Back to the chat, something new')
  await press('Escape')
  expect(find('Back to the chat')).toBeUndefined()
  expect(holder.querySelector('[data-covered]')).toBeNull()
  expect(tabs()).toEqual(['Tasks', `[${PAGE}]`])
  // The key of the panel of a task does the same here, and nothing without tabs.
  const whole = { metaKey: true, shiftKey: true, code: 'Enter' }
  await press('Enter', whole)
  expect(holder.querySelector('[data-covered]')).not.toBeNull()
  await press('Enter', whole)
  expect(holder.querySelector('[data-covered]')).toBeNull()
  await click(`Close ${PAGE}`)
  await press('Enter', whole)
  expect(holder.querySelector('[data-covered]')).toBeNull()
})

test('in a narrow window the page lies over the chat, with a way back to the question', async () => {
  room = 600
  const { holder, find, click, tabs } = await shown()
  // The chat comes first: the board is not over it before it is opened.
  expect(holder.querySelector('[aria-label="Tasks and Vecdo Bot"]')).toBeNull()
  await click('Preview')
  expect(tabs()).toEqual(['Tasks', `[${PAGE}]`])
  expect(holder.querySelector('[data-covered] > [aria-hidden="true"]')).not.toBeNull()
  expect(find('Over the whole window')).toBeUndefined()
  await click('Back to the chat')
  expect(tabs()).toEqual([])
  expect(holder.querySelector('[data-covered]')).toBeNull()
  // Closing the last tab leaves nothing over the chat either.
  await click('Preview')
  await click(`Close ${PAGE}`)
  expect(holder.querySelector('[aria-label="Tasks and Vecdo Bot"]')).toBeNull()
})

test('⌘L and ⌘↓ bring the chat back from under the tabs first, and then do what they do there', async () => {
  const command = { metaKey: true }
  const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollTo')
  onTestFinished(() => scrolled.mockRestore())
  // In a wide window and in a narrow one, where the tabs lie over the chat without being asked to.
  for (const width of [1200, 600]) {
    room = width
    const { holder, click, press, flush, composer } = await shown()
    const covered = () => holder.querySelector('[data-covered]') !== null
    const cover = async () => {
      await click('Preview')
      if (width === 1200) await click('Over the whole window')
      expect(covered()).toBe(true)
      expect(document.activeElement).not.toBe(composer())
    }
    await cover()
    await press('l', { ...command, code: 'KeyL' })
    await flush()
    expect(covered()).toBe(false)
    // What is written goes to the bot, and never into the answer to the question of a task, which waits above it.
    expect(document.activeElement).toBe(holder.querySelector('[data-composer][contenteditable]'))

    await cover()
    scrolled.mockClear()
    await press('ArrowDown', { ...command, code: 'ArrowDown' })
    await flush()
    expect(covered()).toBe(false)
    expect(scrolled).toHaveBeenCalled()
    for (const unmount of unmounts.splice(0)) unmount()
    holder.remove()
  }
})

test('Talk comes out from under the tabs, so that its Cancel is never behind them', async () => {
  // jsdom knows no styles: what a screen reader is not told of stands for what nobody sees.
  const sees = function (this: Element) {
    return this.closest('[aria-hidden="true"]') === null
  }
  const before = Object.getOwnPropertyDescriptor(Element.prototype, 'checkVisibility')
  Object.defineProperty(Element.prototype, 'checkVisibility', { configurable: true, value: sees })
  onTestFinished(() => {
    heard.voice = null
    if (before) Object.defineProperty(Element.prototype, 'checkVisibility', before)
    else Reflect.deleteProperty(Element.prototype, 'checkVisibility')
  })
  // In a wide window, and in a narrow one, where the tabs lie over the chat without being asked to.
  for (const width of [1200, 600]) {
    room = width
    const control = made.voice(made.app(), made.microphone().open)
    const stops = control.use(made.engine().client)
    const nothing = { onSettings: () => {}, onOpenTask: () => {}, onSystemSettings: () => {} }
    heard.voice = { control, settings: VOICE_DEFAULTS, ...nothing }
    const { holder, click } = await shown()
    /** Where the card of Talk is: over the message box of the chat, or at the end of the window. */
    const place = () => {
      const cards = [...holder.querySelectorAll('section[aria-label="Talk"]')]
      return cards.map((card) => (card.closest('main') ? 'chat' : 'end'))
    }
    await click('Talk')
    expect(place()).toEqual(['chat'])
    await click('Preview')
    if (width === 1200) {
      // Beside the chat it covers nothing.
      expect(place()).toEqual(['chat'])
      await click('Over the whole window')
    }
    expect(place()).toEqual(['end'])
    await click('Back to the chat')
    expect(place()).toEqual(['chat'])
    control.close()
    stops()
    for (const unmount of unmounts.splice(0)) unmount()
    holder.remove()
  }
})

test('tabs that close together leave the one shown, else the one whose menu it was, at last the board', () => {
  const page = (name: string) => tabOfPage({ name, title: name, kind: 'html' }, 'p')
  const open = (...tabs: Parameters<typeof openPage>[1][]) =>
    tabs.reduce<BotPages>((pages, tab) => openPage(pages, tab as never), NO_PAGES)
  const pages = open(page('a'), COMPUTER, page('b'))
  expect(pages.list.map(({ name }) => name)).toEqual(['page:p:a', 'computer', 'page:p:b'])
  expect(pages.shown).toBe('page:p:b')
  expect(closeTabs(pages, ['page:p:a', 'computer'], 'page:p:b').shown).toBe('page:p:b')
  expect(closeTabs(pages, ['page:p:a', 'page:p:b'], 'computer').shown).toBe('computer')
  expect(closeTabs(pages, ['page:p:b'], null).shown).toBe('computer')
  expect(closeTabs(pages, ['page:p:a', 'computer', 'page:p:b'], null)).toEqual({
    ...{ list: [], shown: null, arriving: null },
  })
  // The board shown stays shown.
  expect(closeTabs(showPage(pages, null), ['computer'], null).shown).toBeNull()
  expect(TASKS).not.toMatch(/^(page|attachments?):/)
})

test('what the user goes to write to the bot is never an answer to the question of a task above it', async () => {
  const stands: GoalStands = {
    ...{ is: 'look', step: 'Open it', what: 'Not begun yet, and Vecdo Bot has not said why', detail: null, at: 0 },
    ...{ until: null, opens: { kind: 'chat' }, works: null, also: null, next: null, still: true },
  }
  const goal: BotGoal = {
    ...{ title: 'Sale', steps: [{ text: 'Open it', done: false, task: null }] },
    now: { id: 'g', since: 0, why: null, stuck: null, reported: false, stands },
  }
  // The goals are one line beside the chat until the user opens them.
  openPart('goals', true)
  const { holder, click, press, flush, composer } = await shown([goal])
  const answer = () => holder.querySelector('textarea[data-composer]')
  expect(answer()).not.toBeNull()
  const goes = async (how: () => Promise<void>) => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    await how()
    await flush()
    expect(composer()).not.toBeNull()
    expect(document.activeElement).toBe(composer())
  }
  const toBot = () => click('Write to Vecdo Bot')
  const withKeys = () => press('l', { metaKey: true, code: 'KeyL' })
  await goes(toBot)
  await goes(withKeys)
  // Folded, the question keeps its field in the page, where nobody sees it.
  await click('Fold while you read')
  expect(answer()).not.toBeNull()
  await goes(toBot)
  await goes(withKeys)
})
