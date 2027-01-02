// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Backup,
  BOT_DEFAULTS,
  type BotAnswer,
  type BotFamily,
  type BotTask,
  type Chat,
  type ChatEvent,
  type Decision,
  PERMISSION,
  type Project,
  type Resumed,
  type Settings,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { act, type ComponentProps, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import { HandOvers } from '../src/renderer/bot/hand-overs.ts'
import { closeSetUp, isSetUpOpen } from '../src/renderer/bot/setting-up.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// Vecdo Bot on the screen (design 1, "Chat + Board"): its row and the marks in the sidebar, its page with the
// questions of its tasks and the board, the one button with what it asks first, "Hand to Vecdo Bot", and its settings.

const load = async () => ({
  ...(await import('../src/renderer/bot/actions.tsx')),
  ...(await import('../src/renderer/bot/Board.tsx')),
  ...(await import('../src/renderer/bot/BotPage.tsx')),
  ...(await import('../src/renderer/decisions/BotLog.tsx')),
  ...(await import('../src/renderer/settings/kept.ts')),
  ...(await import('../src/renderer/settings/VecdoBotPage.tsx')),
  ...(await import('../src/renderer/shell/Sidebar.tsx')),
  ...(await import('../src/renderer/task/Conversation.tsx')),
  ...(await import('../src/renderer/task/DecisionCard.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo ??= () => {}
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  app = await load()
}, 60_000)
afterAll(() => void vi.restoreAllMocks())

/** Before what the user is asked, as every engine says it, unless a test wants something else. */
const askBefore = { push: true, publish: true, branch: false, backedUp: false, unread: false }

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  setSideView(DEFAULT_SIDE)
  closeSetUp()
  localStorage.clear()
})

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))

/** Puts something on the page, and gives its element with how to draw it again. */
async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(what))
  await flush()
  return holder
}
const button = (words: string, within: ParentNode = document.body) => {
  const found = [...within.querySelectorAll('button')].find(
    (one) => one.textContent?.includes(words) || one.getAttribute('aria-label')?.includes(words),
  )
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const has = (words: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll('button')].some((one) => one.textContent?.includes(words))
/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
/** What the user presses after they had the time to read it. */
const click = (one: HTMLElement) => {
  later += MEANT_MS + 1
  return act(async () => one.click())
}

const AT = new Date(2026, 11, 19, 14, 2).getTime()

const project = (name: string, computer = false): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: !computer, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer },
})
function task(of: Project, title: string, leadChatId: string | null = null, status: Chat['status'] = 'finished'): Task {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: of.id, name: title, branch: `vecdo/${title}`, path: `/tmp/${title}` },
    ...{ base: null, copy: false, repositories: [], leadChatId, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title, createdAt: 0, lastTurn: null, lastSeq: 0 },
    ...{ readSeq: 0, status, waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  return { workspace, chat }
}
const account = (label: string, more: Partial<Account> = {}): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label, home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
  info: { signedIn: true, models: [], limits: [] } as unknown as Account['info'],
  ...more,
})
const botTask = ({ workspace, chat }: Task, led: boolean, detail: string | null = null): BotTask => ({
  ...{ workspaceId: workspace.id, chatId: chat.id, name: workspace.name, project: 'ဆိုင်', status: chat.status },
  ...{ led, detail, at: 0 },
})

const BOARD: VecdoBot['board'] = {
  ...{ at: 0, tasks: 3, projects: 1, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
  ...{ logins: [], goals: [] },
  brakes: { agents: { used: 2, of: 6 }, tasks: { used: 40, of: 40 }, wakes: { used: 31, of: null } },
}

/** This computer with the chat of the bot, and a project with a task that it leads, one that this split off, and one of the user. */
function world(more: Partial<VecdoBot> = {}) {
  const [computer, shop] = [project('This computer', true), project('ဆိုင်')]
  const own = task(computer, 'Vecdo Bot')
  const started = task(shop, 'Checkout', own.chat.id, 'running')
  const split = task(shop, 'Checkout tests', started.chat.id)
  const mine = task(shop, 'ကိုယ်ပိုင် အလုပ်')
  const [saya, key] = [account('Saya'), account('Key of the shop', { kind: 'key' })]
  const bot: VecdoBot = {
    ...{ on: true, projectId: computer.id, workspaceId: own.workspace.id, chatId: own.chat.id, stopped: null },
    ...{ worksOn: { accountId: saya.id, model: 'opus' }, problem: null, board: BOARD },
    ...more,
  }
  const all = [own, started, split, mine]
  const data: EngineData = {
    ...NO_DATA,
    ...{ loaded: true, projects: [computer, shop], workspaces: all.map(({ workspace }) => workspace) },
    ...{ chats: all.map(({ chat }) => chat), accounts: [saya, key], allAccounts: [saya, key], bot },
  }
  return { computer, shop, own, started, split, mine, saya, key, bot, data }
}

const question = (chat: Chat, title: string, createdAt: number, more: Partial<Decision> = {}): Decision => ({
  ...{ id: crypto.randomUUID(), chatId: chat.id, turnId: 't', accountId: 'a', category: 'question', title },
  ...{ detail: null, about: null, multiple: false, status: 'waiting', answer: null, createdAt },
  ...{ answeredAt: null, byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  options: [
    { label: 'Round to 10', description: null },
    { label: 'Do not round', description: null },
  ],
  ...more,
})
const SUGGESTION = { answer: 'Round to 10', why: 'The price list of the shop rounds already.', at: 0 }

/** A client that writes down what is asked of the engine, and answers with `answers`. */
function engine(answers: Record<string, (params: never) => unknown> = {}) {
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const client = {
    onTerminal: () => {},
    watch: async (_chat: string, _after: number, _listener: (event: ChatEvent) => void) => {},
    unwatch: async () => {},
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push({ method, params })
      return answers[method]?.(params as never) ?? null
    },
  } as unknown as EngineClient
  const of = (method: string) => asked.filter((one) => one.method === method).map(({ params }) => params)
  return { client, of }
}

test('a question of its task shows what the bot would answer: on the card and on the choice, and nothing is picked', async () => {
  const { started } = world()
  const answered: string[] = []
  const opened = vi.fn()
  const card = (decision: Decision) =>
    createElement(app.DecisionCard, {
      ...{ decision, account: 'Saya', task: 'ဆိုင် · Checkout', position: 1, count: 1, onMove: () => {} },
      onAnswer: async (words: string) => answered.push(words) > 0,
      onOpenTask: opened,
    })
  const shown = await draw(card(question(started.chat, 'How are amounts rounded?', 1, { suggestion: SUGGESTION })))
  const suggestion = shown.querySelector('[data-bot="suggestion"]')
  expect(suggestion?.textContent).toBe('Vecdo Bot suggests: Round to 10The price list of the shop rounds already.')
  expect(button('Round to 10', shown).textContent).toContain('Vecdo Bot')
  expect(button('Do not round', shown).textContent).not.toContain('Vecdo Bot')
  // Nothing is picked by it, so nothing can be sent before the user picks.
  expect(shown.querySelector('[aria-checked="true"], [aria-pressed="true"]')).toBeNull()
  expect(answered).toEqual([])
  await click(button('ဆိုင် · Checkout', shown))
  expect(opened).toHaveBeenCalledOnce()

  // Never for a permission, whatever an engine would say: those are the user's alone.
  const push = question(started.chat, 'Publish the package?', 2, { category: 'publish', options: [] })
  const permission = await draw(card({ ...push, suggestion: SUGGESTION }))
  expect(permission.textContent).not.toContain('Vecdo Bot')
})

const said = (did: BotAnswer['did'], more: Partial<BotAnswer> = {}): BotAnswer => ({
  ...{ did, answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 },
  ...more,
})

test('a deploy that the bot prepared waits for one click of the user, with what changes, the way back and why', async () => {
  const { started } = world()
  const answered: string[] = []
  const deploy = question(started.chat, 'Put version 1.4 live?', 1, {
    ...{ category: 'deploy', options: [], detail: 'pnpm deploy:production' },
    bot: said('prepared', {
      ...{ answer: PERMISSION.once, why: 'All checks are green.', left: 'No backup undoes what goes live.' },
      ...{ changes: 'The shop runs version 1.4.', back: 'Deploy 1.3 again.' },
    }),
  })
  const card = (decision: Decision) =>
    createElement(app.DecisionCard, {
      ...{ decision, account: 'Saya', task: 'ဆိုင် · Checkout', position: 1, count: 1, onMove: () => {} },
      onAnswer: async (words: string) => answered.push(words) > 0,
    })
  const shown = await draw(card(deploy))
  const prepared = shown.querySelector('[data-bot="prepared"]')
  expect(prepared?.textContent).toBe(
    'Prepared by Vecdo Bot · needs you' +
      'WhatThe shop runs version 1.4.UndoDeploy 1.3 again.' +
      'It wouldallow it once · All checks are green.Why youNo backup undoes what goes live.',
  )
  // The exact command stands in the card, and nothing went before the click.
  expect(shown.textContent).toContain('pnpm deploy:production')
  expect(answered).toEqual([])
  await click(button('Allow once', shown))
  expect(answered).toEqual([PERMISSION.once])

  const looks = await draw(card({ ...deploy, id: crypto.randomUUID(), bot: said('looks') }))
  expect(looks.querySelector('[data-bot="looks"]')?.textContent).toContain('You can answer it too')
  expect(looks.textContent).toContain('Vecdo Bot looks first · ')
  expect(looks.textContent).not.toContain('Waiting for your answer')
  expect(shown.textContent).toContain('Waiting for your answer · ')
  expect(button('Allow once', looks).disabled).toBe(false)
  // The Decider has the same words as the sidebar has, and no mark of the bot.
  const decides = await draw(card({ ...deploy, id: crypto.randomUUID(), bot: null, deciding: true }))
  expect(decides.textContent).toContain('The Decider looks first · ')
  expect(decides.textContent).toContain('The Decider looks at this first. You can answer it too.')
  expect(decides.textContent).not.toContain('Waiting for your answer')
  expect(decides.querySelector('[data-bot]')).toBeNull()
})

test('an answer of the bot stands in the chat by its name with why, and never as words of the user', async () => {
  const { started } = world()
  const decision = question(started.chat, 'Delete dist?', 1, {
    ...{ category: 'data', status: 'answered', answer: PERMISSION.once, byBot: true },
    bot: said('answered', { why: 'They are old builds.', check: { says: 'yes', why: 'You asked for it.' } }),
  })
  const answer = { type: 'answer' as const, key: 'a', decisionId: decision.id, question: decision.title, at: 0 }
  const chat = (byBot: Decision[]) =>
    createElement(app.Conversation, {
      ...{ blocks: [{ ...answer, answer: PERMISSION.once, byBot: true }], turn: null, folder: null, onContinue: null },
      ...{ nameOf: () => ({ name: 'Saya', account: null }), byBot },
    })
  const shown = await draw(chat([decision]))
  const block = shown.querySelector('section[aria-label="by the bot: Delete dist?"]')
  expect(block?.textContent).toBe(
    'by the botDelete dist?Allowed onceThey are old builds.Independent check: agreed. You asked for it.',
  )
  // The words of the answer alone, before the window has the decision: still by the bot.
  expect((await draw(chat([]))).textContent).toContain('by the botDelete dist?Allowed once')
})

test('what the bot writes to a task has its name, and does not count as an answer of the user', async () => {
  const blocks = [
    { type: 'user' as const, key: 'u', id: 'u', text: 'Run the tests again', about: null, at: 0, byBot: true },
  ]
  const holder = await draw(
    createElement(app.Conversation, {
      ...{ blocks, turn: null, folder: null, onContinue: null },
      nameOf: () => ({ name: 'Saya', account: null }),
    }),
  )
  expect(holder.querySelector('[title*="leads this task"]')?.textContent).toBe('Vecdo Bot')
})

test('after the computer slept, its chat has a card of that time, and links of pull requests are not written out', async () => {
  const { started } = world()
  const pull = { kind: 'pull.red', workspaceId: started.workspace.id, chatId: started.chat.id, name: 'Checkout' }
  const woke = {
    tasks: [{ ...pull, detail: '#121 check failed https://github.com/example/shop/pull/121' }],
    away: { from: AT - 388 * 60_000, to: AT, why: 'slept' as const, limits: ['Saya'], wentOn: 1 },
  }
  const opened: string[] = []
  const blocks = [
    { type: 'user' as const, key: 'w', id: 'w', text: 'Vecdo woke you.', about: null, at: AT, byVecdo: true, woke },
  ]
  const holder = await draw(
    createElement(app.Conversation, {
      ...{ blocks, turn: null, folder: null, onContinue: null },
      nameOf: () => ({ name: 'Saya', account: null }),
      onOpenTask: (id: string) => opened.push(id),
    }),
  )
  expect(holder.textContent).toContain('While the computer slept · 7:34 am – 2:02 pm')
  expect(holder.textContent).toContain('Nothing ran for 6 h 28 min. 1 task went on since.')
  expect(holder.textContent).toContain('1 limit reset in that time: Saya')
  await click(button('While the computer slept', holder))
  const row = button('Checkout', holder)
  expect(row.textContent).toContain('#121')
  expect(row.textContent).not.toContain('https://')
  await click(row)
  expect(opened).toEqual([started.workspace.id])
})

test('the sidebar has the bot below New conversation and its mark on its tasks, and hides This computer while only the bot is there', async () => {
  const { sideOf, withoutBot } = await import('../src/renderer/bot/plan.ts')
  const { listsOf } = await import('../src/renderer/state/same.ts')
  const { bot, data, started, split, mine } = world()
  const asked = { ...data, waiting: [question(started.chat, 'How?', 1)] }
  const tasks = [started, split, mine]
  const routes: unknown[] = []
  const sidebar = (of: EngineData) =>
    createElement(app.Sidebar, {
      data: listsOf(undefined, withoutBot(of), tasks, sideOf(of, false)).sidebar,
      ...{ tasks, route: { kind: 'new', projectId: null }, macOS: true, seeing: [] },
      onRoute: (route: unknown) => routes.push(route),
      onOpenBeside: () => {},
      ...{ onMarkAllRead: () => {}, onAddProject: () => {}, onSearch: () => {}, onKeepIdea: () => {} },
      ...{ onHide: () => {}, taskActions: () => [], projectActions: () => [], onShowProject: () => {} },
    } as Parameters<typeof app.Sidebar>[0])
  const holder = await draw(sidebar(asked))
  const row = holder.querySelector<HTMLButtonElement>('button[aria-label^="Vecdo Bot."]')
  expect(row?.getAttribute('aria-label')).toBe('Vecdo Bot. 1 question of its tasks waits for you')
  expect(row?.textContent).toBe('Vecdo Bot1')
  expect(row?.previousElementSibling?.textContent).toBe('New conversation')
  if (row) await click(row)
  expect(routes).toEqual([{ kind: 'bot' }])
  const marked = (title: string) =>
    [...holder.querySelectorAll('button')]
      .filter((one) => one.textContent?.includes(title))
      .some((one) => one.querySelector('[aria-label="Led by Vecdo Bot"]'))
  expect([marked('Checkout'), marked('ကိုယ်ပိုင် အလုပ်')]).toEqual([true, false])
  expect(holder.textContent).not.toContain('This computer')
  // A project that the user handed over has the mark too, with until when, but not while the bot is off.
  const markOf = async (of: EngineData) => {
    const header = (await draw(sidebar(of))).querySelector('button[title="The tasks of ဆိုင် by day"]')
    return header?.querySelector('[role="img"]')?.getAttribute('title') ?? null
  }
  const handed = (more: Partial<Project>) => ({
    ...data,
    projects: data.projects.map((one) => (one.computer ? one : { ...one, ...more })),
  })
  expect(await markOf(data)).toBeNull()
  expect(await markOf(handed({ handedAt: 1 }))).toBe('Vecdo Bot leads this project')
  expect(await markOf(handed({ handedAt: 1, handedUntil: AT }))).toMatch(/leads this project until (.+, )?2:02 pm$/)
  expect(await markOf({ ...handed({ handedAt: 1 }), bot: { ...bot, on: false } })).toBeNull()
  // An engine from before it: no row, and nothing is hidden.
  const older = await draw(sidebar({ ...data, bot: null }))
  expect(older.querySelector('button[aria-label^="Vecdo Bot."]')).toBeNull()
  expect(older.textContent).toContain('This computer')
})

test('a task in the Decision Box has its menu there, where it is handed over, and does not open by that', async () => {
  const { sideOf, withoutBot } = await import('../src/renderer/bot/plan.ts')
  const { listsOf } = await import('../src/renderer/state/same.ts')
  const { data, mine } = world()
  const waits = { ...mine, chat: { ...mine.chat, status: 'waiting' as const } }
  const done: string[] = []
  const holder = await draw(
    createElement(app.Sidebar, {
      data: listsOf(undefined, withoutBot(data), [waits], sideOf(data, false)).sidebar,
      ...{ tasks: [waits], route: { kind: 'new', projectId: null }, macOS: true, seeing: [] },
      onRoute: () => {},
      onOpenBeside: () => done.push('opened'),
      ...{ onMarkAllRead: () => {}, onAddProject: () => {}, onSearch: () => {}, onKeepIdea: () => {} },
      ...{ onHide: () => {}, projectActions: () => [], onShowProject: () => {} },
      taskActions: ({ workspace }: Task) => [
        { key: 'bot', name: 'Hand to Vecdo Bot', onPick: () => done.push(workspace.id) },
      ],
    } as Parameters<typeof app.Sidebar>[0]),
  )
  const box = holder.querySelector('[aria-label="Decision Box"]')
  const row = [...(box?.querySelectorAll('button') ?? [])].find((one) => one.textContent?.includes(mine.chat.title))
  await act(async () => void row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
  const hand = [...document.querySelectorAll('button')].find((one) => one.textContent?.includes('Hand to Vecdo Bot'))
  if (hand) await click(hand)
  expect(done).toEqual([mine.workspace.id])
})

const pageOf = (data: EngineData, client: EngineClient, more: Record<string, unknown> = {}) =>
  createElement(app.BotPage, {
    ...{ state: new EngineState(client), data, bot: data.bot as VecdoBot, board: true, room: true, busy: false },
    ...{
      onRoom: () => {},
      onResume: () => {},
      onOpenTask: () => {},
      onManage: () => {},
      onOpenSkill: () => {},
      onOpenProject: () => {},
    },
    onSettings: () => {},
    ...more,
  })

const NEVER = { on: false, projectId: null, workspaceId: null, chatId: null, worksOn: null }

test('never turned on, its page says what it is and opens its setup, with nothing to write in', async () => {
  const holder = await draw(pageOf(world(NEVER).data, engine().client))
  expect(holder.textContent).toContain('One chat for all your projects')
  expect(holder.textContent).toContain('answers for you only what can be undone')
  expect(holder.querySelector('[contenteditable], textarea')).toBeNull()
  expect(isSetUpOpen()).toBe(false)
  await click(button('Set up Vecdo Bot', holder))
  expect(isSetUpOpen()).toBe(true)
})

test('its page brings the questions of its tasks together, one after another, and the user answers them there', async () => {
  const { data, started, split, mine } = world()
  const { client, of } = engine()
  const waiting = [
    question(split.chat, 'Which second?', 20),
    question(mine.chat, 'Of the user alone', 1),
    question(started.chat, 'Which first?', 10, { suggestion: SUGGESTION }),
  ]
  const opened: string[] = []
  const holder = await draw(pageOf({ ...data, waiting }, client, { onOpenTask: (id: string) => opened.push(id) }))
  // The one asked first is first, with the project and the task that asks. The user's own task is not here.
  expect(holder.textContent).toContain('Which first?')
  expect(holder.textContent).not.toContain('Of the user alone')
  await click(button('ဆိုင် · Checkout', holder))
  expect(opened).toEqual([started.workspace.id])
  await click(button('Next', holder))
  expect(holder.textContent).toContain('Which second?')
  await click(button('Previous', holder))
  await click(button('Round to 10', holder))
  await click(button('Send', holder))
  expect(of('decision.answer')).toEqual([{ id: waiting[2]?.id, answer: 'Round to 10' }])
})

test('while it is stopped or off, its page says so and what goes on, and an off bot takes no words', async () => {
  const onResume = vi.fn()
  const stopped = { at: AT, by: 'user' as const, tasks: 2, kept: 1, events: 0 }
  const holder = await draw(pageOf(world({ stopped }).data, engine().client, { onResume }))
  const banner = holder.querySelector('[data-bot="stopped"]') as HTMLElement
  expect(banner.textContent).toContain(
    'Vecdo Bot stopped by you · Dec 19, 2:02 pm2 tasks paused at a safe point · 1 question kept',
  )
  await click(button('Resume the bot and its tasks', banner))
  expect(onResume).toHaveBeenCalledOnce()

  const off = await draw(pageOf(world({ on: false, stopped }).data, engine().client))
  expect(off.querySelector('[data-bot="stopped"]')).toBeNull()
  expect(off.textContent).toContain('Vecdo Bot is off. Nothing wakes it, and its tasks work on as your own.')
  expect(off.querySelector('[contenteditable], textarea')).toBeNull()
  await click(button('Set up Vecdo Bot', off))
  expect(isSetUpOpen()).toBe(true)

  // It is on, but no login can carry it: said at the composer, with the way to its settings.
  const onSettings = vi.fn()
  const problem = 'No Claude account is ticked for it.'
  const stuck = await draw(pageOf(world({ problem, worksOn: null }).data, engine().client, { onSettings }))
  expect(stuck.textContent).toContain(problem)
  await click(button('Settings › Vecdo Bot', stuck))
  expect(onSettings).toHaveBeenCalledOnce()
  // Files of every kind, like in a conversation: it hands on to its tasks what it cannot open itself.
  expect(stuck.querySelector('button[aria-label="Add files or a folder"]')).not.toBeNull()
  expect(stuck.querySelector('input[type="file"]')?.getAttribute('accept')).toBeNull()
})

test('all that is about the bot itself is one line, which says a brake that holds, and opens with a press', async () => {
  const { bot, saya } = world()
  const logins = [
    { accountId: saya.id, label: 'Saya', family: 'claude' as const, left: 12, closed: 'kept for the owner' },
  ]
  const board = (brakes: Partial<VecdoBot['board']['brakes']>) =>
    createElement(app.Board, {
      ...{ bot: { ...bot, board: { ...BOARD, logins, brakes: { ...BOARD.brakes, ...brakes } } }, own: BOT_DEFAULTS },
      ...{ handed: [], picker: null, notes: [], onOpenTask: () => {}, onOpenProject: () => {}, onManage: () => {} },
    })
  const holder = await draw(board({}))
  expect(holder.textContent).toBe('Vecdo Bot40 / 40 tasks today')
  expect(holder.querySelector('[title="This brake holds it now"]')?.textContent).toBe('40 / 40 tasks today')
  await click(button('Vecdo Bot', holder))
  // What is left of an account is kept for the user, in words to them.
  expect(holder.querySelector('[title*="kept for you"]')?.textContent).toContain('12% left')
  expect(holder.textContent).toContain('Agents at once2limit 6Tasks started40 / 40Wake-ups31')
  // Without one that holds there is nothing beside its name.
  await click(button('Vecdo Bot', holder))
  expect((await draw(board({ tasks: { used: 40, of: null } }))).textContent).toBe('Vecdo Bot')
})

test('the agents that have a place are told by what each does, so that one that only waits is not one that works', async () => {
  const { bot } = world().data
  const brakes = { ...BOARD.brakes, agents: { used: 15, of: 8 } }
  const counts = [
    { is: 'works' as const, of: 7 },
    { is: 'watches' as const, of: 8 },
  ]
  const at = (places: typeof counts | null) =>
    createElement(app.Board, {
      ...{ bot: { ...bot, board: { ...BOARD, brakes } } as VecdoBot, places, own: BOT_DEFAULTS },
      ...{ handed: [], picker: null, notes: [], onOpenTask: () => {}, onOpenProject: () => {}, onManage: () => {} },
    })
  const holder = await draw(at(counts))
  const marks = (within: Element | null) =>
    [...(within?.querySelectorAll('[role="img"]') ?? [])].map((one) => one.getAttribute('aria-label'))
  const places = holder.querySelector('[title^="Now 7 work and 8 only wait."]')
  expect(places?.textContent).toBe('78limit 8')
  expect(marks(places)).toEqual(['Working: 7', 'Watching: 8'])
  expect(places?.getAttribute('title')).toContain(
    'You allow 8 at once, so nothing new begins before one ends or only waits.',
  )
  // Nothing there says 15, which looked like as many agents that work.
  expect(holder.textContent).not.toContain('15')
  // An older engine does not say which they are.
  expect((await draw(at(null))).textContent).toContain('15limit 8')
})

test('beside its chat stands a main chat with its numbered tasks, and the user says who manages them', async () => {
  setSideView({ open: ['bot'], groups: {} })
  const { bot, started, split } = world()
  const opened: string[] = []
  const managed: unknown[] = []
  const failed = botTask({ ...split, chat: { ...split.chat, status: 'failed' } }, true, 'It broke')
  const other: BotTask = { ...failed, chatId: 'other', name: 'ဆောင်ရွက်ပြီး အလုပ်', status: 'finished', detail: null }
  const draws = (family: Partial<BotFamily> = {}) =>
    draw(
      createElement(app.Board, {
        bot: {
          ...bot,
          board: {
            ...BOARD,
            families: [
              {
                ...{ main: botTask(started, true), of: 2, done: 1, manages: 'main' as const, chosen: false },
                tasks: [
                  { ...other, number: 1 },
                  { ...failed, number: 2 },
                ],
                ...family,
              },
            ],
          },
        },
        ...{ handed: [], own: BOT_DEFAULTS, picker: null, notes: [], onOpenProject: () => {} },
        onOpenTask: (id: string) => opened.push(id),
        onManage: (...said: unknown[]) => managed.push(said),
      }),
    )
  const holder = await draws()
  const part = holder.querySelector('[aria-label="Main chats · 1"]') as HTMLElement
  expect(part.textContent).toBe(
    'Main chats · 1Checkout1 / 2 done1ဆောင်ရွက်ပြီး အလုပ်2Checkout testsManaged byMain chatVecdo Bot',
  )
  // What needs someone first is the colour of the whole, although the main chat itself works.
  const marks = [...part.querySelectorAll('[role="img"]')].map((one) => one.getAttribute('aria-label'))
  expect(marks.filter((one) => one !== 'Led by Vecdo Bot')).toEqual([
    ...['One of its tasks: stopped by a problem', 'Done', 'Stopped by a problem'],
  ])
  expect(button('Main chat', part).getAttribute('aria-pressed')).toBe('true')
  expect(button('Main chat', part).title).toContain('may change this until you choose')
  await click(button('Vecdo Bot', part))
  expect(managed).toEqual([[started.workspace.id, 'bot']])
  await click(part.querySelector('button[title$="It broke"]') as HTMLButtonElement)
  await click(button('Checkout', part))
  expect(opened).toEqual([split.workspace.id, started.workspace.id])
  await click(part.querySelector('button[aria-expanded]') as HTMLButtonElement)
  expect(part.textContent).toBe('Main chats · 1Checkout1 / 2 done')

  // One whose work is done is closed at first, and what the user chose is not the bot's to change.
  const done = { ...botTask(started, true), status: 'finished' as const }
  const closed = await draws({ main: done, tasks: [{ ...other, number: 1 }], of: 1, done: 1, chosen: true })
  const rest = closed.querySelector('[aria-label="Main chats · 1"]') as HTMLElement
  expect(rest.textContent).toBe('Main chats · 1Checkout1 / 1 done')
  await click(rest.querySelector('button[aria-expanded]') as HTMLButtonElement)
  expect(button('Main chat', rest).title).not.toContain('may change this')

  // One that the user took back alone is its main chat's, also while the bot manages the others.
  const kept = await draws({ tasks: [{ ...failed, led: false, number: 1 }], of: 1, done: 0, manages: 'bot' })
  const own = kept.querySelector('[aria-label="Main chats · 1"] button[title*="You took it back"]')
  expect(own?.textContent).toBe('1Checkout testsyours')
})

test('the menu of a main chat that the bot leads says who manages its tasks', async () => {
  const { bot, started, split } = world()
  const { client, of } = engine()
  const led = new Set([started.workspace.id, split.workspace.id])
  const family: BotFamily = {
    ...{ main: botTask(started, true), tasks: [], of: 1, done: 0, manages: 'main', chosen: false },
  }
  const { now } = await actions({ ...bot, board: { ...BOARD, families: [family] } }, led, client)
  const rows = now().taskRows(started)
  // Taking it back stays the first, which the card of a question shows.
  expect(rows.map(({ name }) => name)).toEqual(['Take back from Vecdo Bot', 'Let Vecdo Bot manage its tasks'])
  await act(async () => rows[1]?.onPick?.())
  expect(of('bot.manage')).toEqual([{ workspaceId: started.workspace.id, who: 'bot' }])
  // A task that it split off has none of its own to manage. It is only taken back.
  expect(
    now()
      .taskRows(split)
      .map(({ name }) => name),
  ).toEqual(['Take back from Vecdo Bot'])
  const other = await actions({ ...bot, board: { ...BOARD, families: [{ ...family, manages: 'bot' }] } }, led, client)
  expect(other.now().taskRows(started)[1]?.name).toBe('Let it manage its own tasks')
})

test('a main chat says who manages the tasks that it split off, and whose words a reply to a task quotes', async () => {
  const { split } = world()
  const draws = (tasksOfBot: boolean) =>
    draw(
      createElement(app.Conversation, {
        blocks: [
          { type: 'split', key: 'split:0', members: [{ task: split, number: 1 }] },
          {
            ...{ type: 'member', key: 'to' },
            line: {
              ...{ kind: 'to', key: 'to', member: 1, title: 'Checkout tests', at: AT, text: 'Once more' },
              quote: { chatId: split.chat.id, seq: 4, who: 'agent', at: AT, text: 'All of them pass' },
            },
          },
        ] as unknown as ComponentProps<typeof app.Conversation>['blocks'],
        ...{ turn: null, folder: null, skills: [], tasksOfBot },
        nameOf: (id: string) => ({ name: id, account: null }),
        onContinue: () => {},
        onOpenSkill: () => {},
      }),
    )
  const own = await draws(false)
  expect(own.textContent).toContain('Split into a task, managed from here')
  expect(own.textContent).toMatch(/To 1 Checkout testsCheckout tests · .*All of them passOnce more/)
  const ofBot = await draws(true)
  expect(ofBot.textContent).toContain('Split into a task, managed by Vecdo Bot')
})

test('who manages the tasks of a main chat is what the engine says on the board, else what was chosen', async () => {
  const { managesTasksOf } = await import('../src/renderer/bot/plan.ts')
  const { bot, started } = world()
  const on = (manages: BotFamily['manages']) => ({
    board: {
      ...BOARD,
      families: [{ main: botTask(started, true), tasks: [], of: 1, done: 0, manages, chosen: false }],
    },
  })
  const chosen = (who: BotFamily['manages'] | null) => ({
    id: started.workspace.id,
    manager: who && { who, by: 'user' as const, at: AT },
  })
  // Vecdo cannot wake the main chat, so the bot does, although nobody chose it, or the main chat was chosen before.
  expect(managesTasksOf(on('bot'), chosen(null))).toBe(true)
  expect(managesTasksOf(on('bot'), chosen('main'))).toBe(true)
  expect(managesTasksOf(on('main'), chosen(null))).toBe(false)
  // One that is quiet for long is not on the board.
  const quiet = { board: { ...BOARD, families: [] } }
  expect(managesTasksOf(quiet, chosen('bot'))).toBe(true)
  expect(managesTasksOf(quiet, chosen('main'))).toBe(false)
  expect(managesTasksOf(quiet, chosen(null))).toBe(false)
  expect(managesTasksOf({ ...bot, ...on('main') }, { ...chosen('bot'), id: 'other' })).toBe(true)
  expect(managesTasksOf(null, chosen(null))).toBe(false)
})

test('beside its chat stands what is handed over and until when, and each is taken back there', async () => {
  setSideView({ open: ['bot'], groups: {} })
  const { bot, shop, mine } = world()
  const [asked, opened]: [unknown[], string[]] = [[], []]
  const board = (more: Partial<VecdoBot> = {}) =>
    createElement(
      HandOvers,
      {
        value: {
          ...{ task: () => null, project: () => null, on: true, answering: true },
          hand: async (id: string, to: boolean) => asked.push([id, to]),
          handProject: async (id: string, to: boolean) => asked.push([id, to]),
        },
      },
      createElement(app.Board, {
        ...{ bot: { ...bot, ...more }, own: BOT_DEFAULTS, picker: null, notes: [] },
        handed: [
          { kind: 'project', id: shop.id, name: 'ဆိုင်', until: null },
          { kind: 'task', id: mine.workspace.id, name: 'ကိုယ်ပိုင် အလုပ်', until: AT },
        ],
        ...{ onOpenTask: (id: string) => opened.push(id), onOpenProject: (id: string) => opened.push(id) },
        onManage: () => {},
      }),
    )
  const part = (await draw(board())).querySelector<HTMLElement>('section[aria-label="Handed over"]')
  expect(part?.textContent).toContain('All of ဆိုင်until you take it back')
  expect(part?.textContent).toMatch(/ကိုယ်ပိုင် အလုပ်until (Dec 19, )?2:02 pm/)
  await click(button('Take back ဆိုင်', part as HTMLElement))
  await click(button('Take back ကိုယ်ပိုင် အလုပ်', part as HTMLElement))
  expect(asked).toEqual([
    [shop.id, false],
    [mine.workspace.id, false],
  ])
  await click(button('All of ဆိုင်', part as HTMLElement))
  await click(button('2:02 pm', part as HTMLElement))
  expect(opened).toEqual([shop.id, mine.workspace.id])
  // While the bot is off they are all the user's own, so nothing stands there as handed over.
  expect((await draw(board({ on: false }))).querySelector('section[aria-label="Handed over"]')).toBeNull()
})

type Actions = ReturnType<typeof app.useBotActions>
/** The actions of the bot, as the window has them, with what they ask first. */
function ActionsWindow({ of, hand }: { of: Parameters<typeof app.useBotActions>[0]; hand: (now: Actions) => void }) {
  const now = app.useBotActions(of)
  hand(now)
  return now.dialog
}
async function actions(
  bot: VecdoBot | null,
  led: ReadonlySet<string>,
  client: EngineClient,
  { projects = [], workspaces = [] }: Partial<Pick<EngineData, 'projects' | 'workspaces'>> = {},
) {
  const held: { now: Actions | null } = { now: null }
  const problems: (string | null)[] = []
  const onProblem = (problem: string | null) => void problems.push(problem)
  const of = { client, bot, led, projects, workspaces, onProblem }
  const hand = (now: Actions) => {
    held.now = now
  }
  await draw(createElement(ActionsWindow, { of, hand }))
  return { now: () => held.now as Actions, problems }
}

test('a task is handed to the bot and taken back in its menu, and one that a task of it split off by itself too', async () => {
  const { bot, own, started, split, mine } = world()
  const { client, of } = engine()
  const led = new Set([started.workspace.id, split.workspace.id])
  const { now } = await actions(bot, led, client)
  const names = (one: Task) =>
    now()
      .taskRows(one)
      .map(({ name }) => name)
  // The first row hands over one task: the card of a question has it as its button.
  expect(names(mine)[0]).toBe('Hand to Vecdo Bot')
  expect([names(started), names(split), names(own)]).toEqual([
    ['Take back from Vecdo Bot'],
    ['Take back from Vecdo Bot'],
    [],
  ])
  const handed = { ...split, workspace: { ...split.workspace, handedAt: 1 } }
  expect(names(handed)).toEqual(['Take back from Vecdo Bot'])
  const archived = { ...mine, workspace: { ...mine.workspace, archivedAt: 1 } }
  expect(names(archived)).toEqual([])
  await act(async () => now().taskRows(mine)[0]?.onPick?.())
  await act(async () => now().taskRows(started)[0]?.onPick?.())
  expect(of('bot.hand')).toEqual([
    { workspaceId: mine.workspace.id, to: true },
    { workspaceId: started.workspace.id, to: false },
  ])
  // While it is off there is nobody to hand a task to.
  const off = await actions({ ...bot, on: false }, new Set(), client)
  expect(off.now().taskRows(mine)).toEqual([])
})

const resumed = (more: Partial<Resumed>) => ({
  resumed: {
    ...{ pause: { all: null, pausing: [], kept: 0 }, resumed: [], offline: false },
    keys: [],
    failed: [],
    ...more,
  },
})

test('two clicks on Stop ask once, and to go on asks about keys first and says what could not go on', async () => {
  const { bot, started } = world()
  let answer = resumed({ keys: [{ chatId: started.chat.id, title: 'Checkout', account: 'Key of the shop' }] })
  const { client, of } = engine({ 'bot.resume': () => answer })
  const { now, problems } = await actions(bot, new Set(), client)
  await act(async () => {
    now().stop()
    now().stop()
  })
  expect(of('bot.stop')).toHaveLength(1)

  await act(async () => now().resume())
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement
  expect(dialog.textContent).toContain('A task works with an API key')
  expect(dialog.textContent).toContain('Checkout: Key of the shop')
  answer = resumed({ failed: [{ chatId: started.chat.id, title: 'Checkout', why: 'Its account was removed.' }] })
  await click(button('Without them', dialog))
  // The same resume goes on, never a second one, and the user said no to the key.
  const [first, second, ...more] = of('bot.resume')
  expect(more).toEqual([])
  expect(second).toEqual({ id: first?.id, keys: false, offline: true })
  expect(problems.at(-1)).toBe('Checkout could not go on: Its account was removed.')
  expect(document.querySelector('[role="alertdialog"]')).toBeNull()
})

test('without the internet nothing goes on until the user says so', async () => {
  const { bot } = world()
  let answer = resumed({ offline: true })
  const { client, of } = engine({ 'bot.resume': () => answer })
  const { now } = await actions(bot, new Set(), client)
  await act(async () => now().resume())
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement
  expect(dialog.textContent).toContain('Vecdo Bot stays stopped')
  answer = resumed({})
  await click(button('Resume anyway', dialog))
  expect(of('bot.resume').map(({ offline }) => offline)).toEqual([undefined, true])
})

test('after a trip wire its page says why it answers nothing any more, and only a click lets it again', async () => {
  const halted = { at: AT, why: 'It allowed 15 things within 10 minutes.' }
  const { client, of } = engine()
  const holder = await draw(pageOf(world({ halted, answering: false }).data, client))
  const banner = holder.querySelector('[data-bot="halted"]') as HTMLElement
  expect(banner.textContent).toContain('Vecdo Bot answers nothing for you any more · Dec 19, 2:02 pm')
  expect(banner.textContent).toContain('It allowed 15 things within 10 minutes.')
  expect(of('settings.set')).toEqual([])
  await click(button('Let it answer again', banner))
  expect(of('settings.set')).toEqual([{ vecdoBot: { answers: true } }])
  // Off or stopped, that says more: nothing of it works.
  const stopped = { at: AT, by: 'user' as const, tasks: 0, kept: 0, events: 0 }
  for (const more of [{ on: false }, { stopped }]) {
    const other = await draw(pageOf(world({ halted, ...more }).data, engine().client))
    expect(other.querySelector('[data-bot="halted"]')).toBeNull()
  }
})

test('its settings have a switch of their own for its answers, and one that only turns it off', async () => {
  const { client, of } = engine()
  const props = { state: new EngineState(client), busy: false, onOpen: () => {}, onStop: () => {}, onResume: () => {} }
  const page = (data: EngineData, answers: boolean | null) => {
    const settings = { vecdoBot: { ...BOT_DEFAULTS, answers }, askBefore } as unknown as Settings
    return createElement(app.VecdoBotPage, { ...props, data, settings })
  }
  const answers = (holder: HTMLElement) =>
    holder.querySelector('[role="switch"][aria-label="Vecdo Bot answers for you"]') as HTMLElement
  // It was on before it could answer: that stays off until the user turns it on.
  const before = await draw(page(world().data, null))
  expect(answers(before).getAttribute('aria-checked')).toBe('false')
  expect(before.textContent).toContain('What it may do')
  expect(before.textContent).toContain('Money · passwords, keys and tokens · sign-ins')
  await click(answers(before))
  expect(of('settings.set')).toEqual([{ vecdoBot: { answers: true } }])

  // While it is off that shows what turning it on will do, unless the user took it away.
  expect(answers(await draw(page(world({ on: false }).data, null))).getAttribute('aria-checked')).toBe('true')
  expect(answers(await draw(page(world({ on: false }).data, false))).getAttribute('aria-checked')).toBe('false')

  await click(before.querySelector('[role="switch"][aria-label="Vecdo Bot"]') as HTMLElement)
  expect(of('bot.switch')).toEqual([expect.objectContaining({ on: false })])
  expect(of('bot.switch')[0]).not.toHaveProperty('answers')
  // It is turned on in its setup alone, where the user sees with what: nothing here does it with one press.
  for (const off of [{ on: false }, NEVER]) {
    const holder = await draw(page(world(off).data, null))
    expect(holder.querySelector('[role="switch"][aria-label="Vecdo Bot"]')).toBeNull()
    await click(button('Set up Vecdo Bot', holder))
    expect(isSetUpOpen()).toBe(true)
    closeSetUp()
  }
  expect(of('bot.switch')).toHaveLength(1)
})

test('never turned on, its settings have what it may do and the setup, and nothing of a bot that is not there', async () => {
  const { client } = engine()
  const props = { state: new EngineState(client), busy: false, onOpen: () => {}, onStop: () => {}, onResume: () => {} }
  const settings = { vecdoBot: BOT_DEFAULTS, askBefore } as unknown as Settings
  const holder = await draw(createElement(app.VecdoBotPage, { ...props, data: world(NEVER).data, settings }))
  expect(holder.textContent).toContain('Off. Choose the accounts it may use, and turn it on.')
  expect(holder.textContent).toContain('What it may do')
  expect(holder.querySelector('input, [role="switch"]')).toBeNull()
  for (const name of ['Open its chat', 'Stop everything']) expect(has(name, holder), name).toBe(false)
  expect(holder.textContent).not.toContain('Its notes')
})

test('its settings say what becomes of each kind of step, with full permission and without it', async () => {
  const { client } = engine()
  const props = { state: new EngineState(client), busy: false, onOpen: () => {}, onStop: () => {}, onResume: () => {} }
  const says = async (
    fullPermission: boolean | null,
    asks: Partial<Settings['askBefore']> = {},
    access: Project['access'] = 'guarded',
  ) => {
    const own = { vecdoBot: BOT_DEFAULTS, fullPermission, askBefore: { ...askBefore, ...asks } }
    const settings = own as unknown as Settings
    const { data } = world()
    const projects = data.projects.map((project) => (project.computer ? project : { ...project, access }))
    const given = { ...props, data: { ...data, projects }, settings }
    return (await draw(createElement(app.VecdoBotPage, given))).textContent
  }
  for (const off of [await says(false), await says(null)]) {
    expect(off).toContain('Only you change what is on this page: the bot cannot.')
    expect(off).toContain('Prepared, then you')
    expect(off).not.toContain('nothing waits for a press')
  }
  // Nothing is there to press then, and only their own words let happen what nobody can undo.
  const on = await says(true)
  expect(on).toContain('here or in your own words to the bot. It never does by itself.')
  expect(on).toContain('Only when you write it yourself')
  expect(on).toContain('Else it is left out, and nothing waits for a press.')
  expect(on).toContain('Money · passwords, keys and tokens · sign-ins · your devices')
  for (const old of ['Prepared, then you', 'one click', 'the bot cannot']) expect(on).not.toContain(old)

  // What they let go without a question is done without their words, so it does not stand among what needs them.
  const [push, publish, theirs] = ['production', 'releases and packages', 'essages to people']
  const [noPush, noPublish] = [
    'You turned off being asked before pushing to main, merging and deploying, so agents do that too.',
    'You turned off being asked before publishing, so agents do that too.',
  ]
  for (const [full, name] of [
    [true, 'Only when you write it yourself'],
    [false, 'Prepared, then you'],
  ] as const) {
    const row = async (...how: [Partial<Settings['askBefore']>?, Project['access']?]) => {
      const [, rest = ''] = ((await says(full, ...how)) ?? '').split(name)
      return rest.split('Never, and never learned')[0]?.toLowerCase() ?? ''
    }
    const asked = await row()
    for (const words of [push, publish, theirs, 'the main branch']) expect(asked, words).toContain(words)
    for (const words of ['you turned off', 'no data guard']) expect(asked, words).not.toContain(words)
    expect(asked).toContain('like with “always allow”, still goes.')
    const pushes = await row({ push: false })
    expect(pushes).toContain(noPush.toLowerCase())
    expect(pushes).toContain(`${publish} · m${theirs}`)
    for (const words of [push, 'the main branch']) expect(pushes.split('.')[0], words).not.toContain(words)
    const publishes = await row({ publish: false })
    expect(publishes).toContain(noPublish.toLowerCase())
    expect(publishes).toContain(push)
    expect(publishes).not.toContain(publish)
    expect(await row({}, 'full')).toContain('and you let agents merge, deploy and publish there: ')
  }
})

test('its settings tick only accounts of a plan, also while it is off, and send only what changed', async () => {
  const { data, saya } = world({ on: false, worksOn: null })
  const { client, of } = engine()
  const settings = { vecdoBot: BOT_DEFAULTS, askBefore } as unknown as Settings
  const props = { state: new EngineState(client), busy: false, onOpen: () => {}, onStop: () => {}, onResume: () => {} }
  const page = (of: EngineData, vecdoBot: Settings['vecdoBot']) =>
    createElement(app.VecdoBotPage, { ...props, data: of, settings: { ...settings, vecdoBot } })
  const holder = await draw(page(data, BOT_DEFAULTS))
  expect(holder.textContent).toContain('0 of 1 ticked')
  expect(holder.textContent).not.toContain('Key of the shop')
  // Off: there is nothing to stop.
  expect(has('Stop everything', holder)).toBe(false)

  await click(holder.querySelector<HTMLElement>(`[id="bot-${saya.id}"]`) as HTMLElement)
  // Nothing limits how often it is woken, so there is nothing to set.
  expect(holder.textContent).not.toContain('Wake-ups')
  const keep = holder.querySelector<HTMLInputElement>('input[aria-label="Percent kept for you"]') as HTMLInputElement
  const type = (words: string) =>
    act(async () => {
      keep.focus()
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      set?.call(keep, words)
      keep.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await type('95')
  await act(async () => keep.blur())
  // Letters are no number: it stays as it was.
  await type('many')
  await act(async () => keep.blur())
  expect(of('settings.set')).toEqual([{ vecdoBot: { logins: [saya.id] } }, { vecdoBot: { keep: 90 } }])
  expect(of('bot.switch')).toEqual([])
})

/** Its settings in a window that hears of what the engine keeps only when the test says so. */
function SettingsWindow({
  hear,
  ...props
}: Omit<ComponentProps<typeof app.VecdoBotPage>, 'settings'> & { hear: { now: (logins: string[]) => void } }) {
  const [logins, setLogins] = useState<string[]>([])
  hear.now = setLogins
  const settings = { vecdoBot: { ...BOT_DEFAULTS, logins }, askBefore } as unknown as Settings
  return createElement(app.VecdoBotPage, { ...props, settings })
}

test('logins ticked quickly one after the other are all kept, also before the engine has answered the first', async () => {
  const { data } = world()
  const [first, second, third] = [account('One'), account('Two'), account('Three')]
  const of = { ...data, accounts: [first, second, third], allAccounts: [first, second, third] }
  const waits: { answer: () => void; refuse: () => void }[] = []
  const { client, of: asked } = engine({
    'settings.set': () =>
      new Promise<void>((answer, refuse) => waits.push({ answer, refuse: () => refuse(new Error('It is gone')) })),
  })
  const props = { state: new EngineState(client), busy: false, onOpen: () => {}, onStop: () => {}, onResume: () => {} }
  const hear = { now: (_: string[]) => {} }
  const holder = await draw(createElement(SettingsWindow, { ...props, data: of, hear }))
  const box = (one: Account) => holder.querySelector<HTMLInputElement>(`[id="bot-${one.id}"]`) as HTMLInputElement
  const sent = () => asked('settings.set').map(({ vecdoBot }) => (vecdoBot as { logins: string[] }).logins)
  // Three clicks, and the window has heard nothing of the engine in between.
  for (const one of [first, second, third]) await click(box(one))
  expect(sent()).toEqual([[first.id], [first.id, second.id], [first.id, second.id, third.id]])
  expect(holder.textContent).toContain('3 of 3 ticked')
  // One is taken off again before its tick was answered, and does not come back with what the engine says meanwhile.
  await click(box(first))
  expect(sent().at(-1)).toEqual([second.id, third.id])
  await act(async () => {
    hear.now([first.id])
    waits[0]?.answer()
  })
  expect([first, second, third].map((one) => box(one).checked)).toEqual([false, true, true])
  await act(async () => {
    hear.now([second.id, third.id])
    for (const { answer } of waits) answer()
  })
  expect([first, second, third].map((one) => box(one).checked)).toEqual([false, true, true])
  // What the engine refuses shows again as it is there, with why.
  await click(box(first))
  expect(box(first).checked).toBe(true)
  await act(async () => waits.at(-1)?.refuse())
  expect(box(first).checked).toBe(false)
  expect(holder.textContent).toContain('It is gone')
})

test('its log says why it answered and until when it can be undone, with Undo beside it', async () => {
  const { data, started } = world()
  const at = Date.now()
  const backup = { id: crypto.randomUUID(), status: 'kept', expiresAt: at + 86_400_000, what: 'dist' } as Backup
  const decision = question(started.chat, 'Delete dist?', 1, {
    ...{ category: 'data', status: 'answered', answer: PERMISSION.once, byBot: true },
    bot: said('answered', { why: 'Old builds.', backup: backup.id }),
  })
  const row = { id: crypto.randomUUID(), kind: 'allow', text: 'Delete dist?', chatId: started.chat.id, at }
  const { client } = engine({ 'bot.log': () => [{ ...row, decisionId: decision.id }] })
  const log = createElement(app.BotLog, {
    ...{ state: new EngineState(client), data: { ...data, backups: [backup] }, decisions: [decision] },
    onOpen: () => {},
  })
  const asked: string[] = []
  const kept = {
    ...{ list: [backup], open: () => {}, undo: async () => null },
    inTheWay: async (id: string) => {
      asked.push(id)
      return []
    },
  }
  const holder = await draw(createElement(app.KeptBackups.Provider, { value: kept }, log))
  expect(holder.textContent).toContain('1 answer')
  expect(holder.textContent).toMatch(/Allowed onceDelete dist\?Old builds\. · backup proven, until \w+ \d+/)
  await click(button('Undo', holder))
  // It asks first, with what is in the way.
  expect(asked).toEqual([backup.id])
})

test('its log tells what it did by itself, by day, and opens the task that it is about', async () => {
  const { data, started } = world()
  const at = Date.now()
  const action = (kind: string, text: string, chatId: string | null) => ({
    id: crypto.randomUUID(),
    kind,
    text,
    chatId,
    at,
  })
  const { client } = engine({
    'bot.log': () => [
      action('start', 'Checkout in ဆိုင်', started.chat.id),
      action('wake', '1 task finished', null),
      action('tell', 'A task that was deleted', crypto.randomUUID()),
    ],
  })
  const opened: string[] = []
  const holder = await draw(
    createElement(app.BotLog, {
      ...{ state: new EngineState(client), data, decisions: [] },
      onOpen: (id: string) => opened.push(id),
    }),
  )
  expect(holder.textContent).toContain('1 wake-up · 1 task started')
  await click(button('Checkout in ဆိုင်', holder))
  expect(opened).toEqual([started.workspace.id])
  expect(button('A task that was deleted', holder).disabled).toBe(true)
  const empty = await draw(
    createElement(app.BotLog, {
      ...{ state: new EngineState(engine({ 'bot.log': () => [] }).client), data, decisions: [], onOpen: () => {} },
    }),
  )
  expect(empty.textContent).toContain('Vecdo Bot has not done anything yet.')
})
