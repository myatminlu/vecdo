// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  BOT_DEFAULTS,
  type BotTask,
  type Chat,
  type ChatEvent,
  type Decision,
  type Project,
  type Resumed,
  type Settings,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { act, type ComponentProps, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'

// Vecdo Bot on the screen (design 1, "Chat + Board"): its row and the marks in the sidebar, its page with the
// questions of its tasks and the board, the one button with what it asks first, "Hand to Vecdo Bot", and its settings.

const load = async () => ({
  ...(await import('../src/renderer/bot/actions.tsx')),
  ...(await import('../src/renderer/bot/Board.tsx')),
  ...(await import('../src/renderer/bot/BotPage.tsx')),
  ...(await import('../src/renderer/decisions/BotLog.tsx')),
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
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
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
const click = (one: HTMLElement) => act(async () => one.click())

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

test('the sidebar has the bot on top and its mark on its tasks, and hides This computer while only the bot is there', async () => {
  const { sideOf, withoutBot } = await import('../src/renderer/bot/plan.ts')
  const { listsOf } = await import('../src/renderer/state/same.ts')
  const { data, started, split, mine } = world()
  const asked = { ...data, waiting: [question(started.chat, 'How?', 1)] }
  const tasks = [started, split, mine]
  const routes: unknown[] = []
  const sidebar = (of: EngineData) =>
    createElement(app.Sidebar, {
      data: listsOf(undefined, withoutBot(of), tasks, sideOf(of, false)).sidebar,
      ...{ tasks, route: { kind: 'new', projectId: null }, macOS: true, seeingChatId: null },
      onRoute: (route: unknown) => routes.push(route),
      ...{ onMarkAllRead: () => {}, onAddProject: () => {}, onSearch: () => {}, onKeepIdea: () => {} },
      ...{ onHide: () => {}, taskActions: () => [], projectActions: () => [], onShowProject: () => {} },
    } as Parameters<typeof app.Sidebar>[0])
  const holder = await draw(sidebar(asked))
  const row = holder.querySelector<HTMLButtonElement>('button[aria-label^="Vecdo Bot."]')
  expect(row?.getAttribute('aria-label')).toBe('Vecdo Bot. 1 question of its tasks waits for you')
  expect(row?.textContent).toBe('Vecdo Bot1')
  if (row) await click(row)
  expect(routes).toEqual([{ kind: 'bot' }])
  const marked = (title: string) =>
    [...holder.querySelectorAll('button')]
      .filter((one) => one.textContent?.includes(title))
      .some((one) => one.querySelector('[aria-label="Led by Vecdo Bot"]'))
  expect([marked('Checkout'), marked('ကိုယ်ပိုင် အလုပ်')]).toEqual([true, false])
  expect(holder.textContent).not.toContain('This computer')

  // An engine from before it: no row, and nothing is hidden.
  const older = await draw(sidebar({ ...data, bot: null }))
  expect(older.querySelector('button[aria-label^="Vecdo Bot."]')).toBeNull()
  expect(older.textContent).toContain('This computer')
})

const pageOf = (data: EngineData, client: EngineClient, more: Record<string, unknown> = {}) =>
  createElement(app.BotPage, {
    ...{ state: new EngineState(client), data, bot: data.bot as VecdoBot, board: true, room: true, busy: false },
    ...{ onRoom: () => {}, onResume: () => {}, onOpenTask: () => {}, onOpenSkill: () => {}, onSettings: () => {} },
    ...more,
  })

test('never turned on, its page says what it is and leads to its settings, with nothing to write in', async () => {
  const onSettings = vi.fn()
  const never = { on: false, projectId: null, workspaceId: null, chatId: null, worksOn: null }
  const holder = await draw(pageOf(world(never).data, engine().client, { onSettings }))
  expect(holder.textContent).toContain('One chat for all your projects')
  expect(holder.textContent).toContain('it answers no question in your place')
  expect(holder.querySelector('[contenteditable], textarea')).toBeNull()
  await click(button('Set it up', holder))
  expect(onSettings).toHaveBeenCalledOnce()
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
    'Vecdo Bot stopped by you · 2:02 pm2 tasks paused at a safe point · 1 question kept',
  )
  await click(button('Resume the bot and its tasks', banner))
  expect(onResume).toHaveBeenCalledOnce()

  const off = await draw(pageOf(world({ on: false, stopped }).data, engine().client))
  expect(off.querySelector('[data-bot="stopped"]')).toBeNull()
  expect(off.textContent).toContain('Vecdo Bot is off. Nothing wakes it, and its tasks work on as your own.')
  expect(off.querySelector('[contenteditable], textarea')).toBeNull()

  // It is on, but no login can carry it: said at the composer, with the way to its settings.
  const onSettings = vi.fn()
  const problem = 'No Claude login is ticked for it.'
  const stuck = await draw(pageOf(world({ problem, worksOn: null }).data, engine().client, { onSettings }))
  expect(stuck.textContent).toContain(problem)
  await click(button('Settings › Vecdo Bot', stuck))
  expect(onSettings).toHaveBeenCalledOnce()
  // It can open no files, so only pictures are offered.
  expect(stuck.querySelector('button[aria-label="Add pictures"]')).not.toBeNull()
  expect(stuck.querySelector('input[type="file"]')?.getAttribute('accept')).toBe('image/*')
})

test('the board opens its lines to the tasks, says a brake that holds, and can show the same goal twice', async () => {
  const { bot, started, mine, saya } = world()
  const opened: string[] = []
  const board: VecdoBot['board'] = {
    ...BOARD,
    working: [botTask(started, true), botTask(mine, false)],
    logins: [{ accountId: saya.id, label: 'Saya', family: 'claude', left: 12, closed: 'kept for the owner' }],
    goals: [
      { title: 'SIM', steps: [{ text: 'Sign-in', done: true, task: botTask(started, true) }] },
      { title: 'SIM', steps: [] },
    ],
  }
  const holder = await draw(
    createElement(app.Board, {
      ...{ bot: { ...bot, board }, keep: 20, onOpenLink: () => {} },
      onOpenTask: (id: string) => opened.push(id),
    }),
  )
  expect(holder.textContent).toContain('BOARD · 3 tasks in 1 projects')
  expect(button('Failed', holder).disabled).toBe(true)
  await click(button('Working', holder))
  const rows = [...holder.querySelectorAll<HTMLButtonElement>('button[title^="ဆိုင် · "]')]
  expect(rows.map((row) => [row.textContent, row.querySelector('[role="img"]') !== null])).toEqual([
    ['Checkout', true],
    ['ကိုယ်ပိုင် အလုပ်', false],
  ])
  if (rows[1]) await click(rows[1])
  expect(opened).toEqual([mine.workspace.id])
  // What is left of a login is kept for the user, in words to them.
  expect(holder.querySelector('[title*="kept for you"]')?.textContent).toContain('12% left')
  expect(holder.querySelector('[title="This brake holds it now"]')?.textContent).toBe('Tasks started40 / 40')
  expect(holder.textContent).toContain('Wake-ups31 · no limit')
  const goals = [...holder.querySelectorAll<HTMLButtonElement>('button[title="SIM"]')]
  expect(goals.map((goal) => goal.textContent)).toEqual(['SIM1/1', 'SIM'])
})

type Actions = ReturnType<typeof app.useBotActions>
/** The actions of the bot, as the window has them, with what they ask first. */
function ActionsWindow({ of, hand }: { of: Parameters<typeof app.useBotActions>[0]; hand: (now: Actions) => void }) {
  const now = app.useBotActions(of)
  hand(now)
  return now.dialog
}
async function actions(bot: VecdoBot | null, led: ReadonlySet<string>, client: EngineClient) {
  const held: { now: Actions | null } = { now: null }
  const problems: (string | null)[] = []
  const of = { client, bot, led, onProblem: (problem: string | null) => void problems.push(problem) }
  const hand = (now: Actions) => {
    held.now = now
  }
  await draw(createElement(ActionsWindow, { of, hand }))
  return { now: () => held.now as Actions, problems }
}

test('a task is handed to the bot and taken back in its menu, and what a task of it split off goes with that one', async () => {
  const { bot, own, started, split, mine } = world()
  const { client, of } = engine()
  const led = new Set([started.workspace.id, split.workspace.id])
  const { now } = await actions(bot, led, client)
  const names = (one: Task) =>
    now()
      .taskRows(one)
      .map(({ name }) => name)
  expect([names(mine), names(started), names(split), names(own)]).toEqual([
    ['Hand to Vecdo Bot'],
    ['Take back from Vecdo Bot'],
    [],
    [],
  ])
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

test('its settings tick only logins, send only what changed, and turn it on with ids of the window', async () => {
  const { data, saya, own } = world({ on: false, projectId: null, workspaceId: null, chatId: null, worksOn: null })
  const { client, of } = engine()
  const settings = { vecdoBot: BOT_DEFAULTS } as unknown as Settings
  const props = { state: new EngineState(client), busy: false, onOpen: () => {}, onStop: () => {}, onResume: () => {} }
  const page = (of: EngineData, vecdoBot: Settings['vecdoBot']) =>
    createElement(app.VecdoBotPage, { ...props, data: of, settings: { ...settings, vecdoBot } })
  const holder = await draw(page(data, BOT_DEFAULTS))
  expect(holder.textContent).toContain('0 of 1 ticked')
  expect(holder.textContent).not.toContain('Key of the shop')
  // Off: there is nothing to stop yet, and no notes.
  expect(has('Stop everything', holder)).toBe(false)
  expect(holder.textContent).not.toContain('Its notes')

  await click(holder.querySelector<HTMLElement>(`[id="bot-${saya.id}"]`) as HTMLElement)
  const unlimited = [...holder.querySelectorAll('label')].find((one) => one.textContent === 'Unlimited')
  await click(unlimited?.querySelector('input') as HTMLElement)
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
  expect(of('settings.set')).toEqual([
    { vecdoBot: { logins: [saya.id] } },
    { vecdoBot: { wakesADay: null } },
    { vecdoBot: { keep: 90 } },
  ])

  const toggle = holder.querySelector<HTMLElement>('[role="switch"]') as HTMLElement
  await click(toggle)
  await click(toggle)
  const turned = of('bot.switch')
  expect(turned[0]).toMatchObject({ on: true, chatId: expect.any(String) })
  // The same ids with every click of this page, so that a request sent twice makes one chat.
  expect(new Set(turned.map(({ chatId }) => chatId)).size).toBe(1)
  expect(own.chat.id).not.toBe(turned[0]?.chatId)
})

/** Its settings in a window that hears of what the engine keeps only when the test says so. */
function SettingsWindow({
  hear,
  ...props
}: Omit<ComponentProps<typeof app.VecdoBotPage>, 'settings'> & { hear: { now: (logins: string[]) => void } }) {
  const [logins, setLogins] = useState<string[]>([])
  hear.now = setLogins
  const settings = { vecdoBot: { ...BOT_DEFAULTS, logins } } as unknown as Settings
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
    createElement(app.BotLog, { state: new EngineState(client), data, onOpen: (id) => opened.push(id) }),
  )
  expect(holder.textContent).toContain('1 wake-up · 1 task started')
  await click(button('Checkout in ဆိုင်', holder))
  expect(opened).toEqual([started.workspace.id])
  expect(button('A task that was deleted', holder).disabled).toBe(true)
  const empty = await draw(
    createElement(app.BotLog, {
      ...{ state: new EngineState(engine({ 'bot.log': () => [] }).client), data, onOpen: () => {} },
    }),
  )
  expect(empty.textContent).toContain('Vecdo Bot has not done anything yet.')
})
