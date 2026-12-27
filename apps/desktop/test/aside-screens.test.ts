// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Aside,
  type BotAside,
  type Chat,
  type ChatEvent,
  type Decision,
  PERMISSION,
  type Project,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { act, type ComponentProps, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { SetAside } from '../src/renderer/bot/aside.ts'
import { HandedLine } from '../src/renderer/bot/HandedLine.tsx'
import { actionName, daySummary, logDetail, sideOf, whoAnswered } from '../src/renderer/bot/plan.ts'
import { resultOf } from '../src/renderer/decisions/plan.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { familyLines } from '../src/renderer/task/family.ts'
import { placeOf, quoteOfBlock } from '../src/renderer/task/replies.ts'
import { type Block, transcript } from '../src/renderer/task/transcript.ts'

// Where the window shows what is set aside for the user (aside-list.test.ts): the page of Vecdo Bot with its board, its
// row in the sidebar, the chat of a task and of its main chat, the Decision Box and the log. Nowhere does it look like
// an answer of the user or of the bot, because nobody answered.

const load = async () => ({
  ...(await import('../src/renderer/bot/BotPage.tsx')),
  ...(await import('../src/renderer/bot/BotRow.tsx')),
  ...(await import('../src/renderer/decisions/DecisionsPage.tsx')),
  ...(await import('../src/renderer/task/Conversation.tsx')),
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
  HTMLElement.prototype.scrollTo ??= () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(what))
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))
  return holder
}
const button = (words: string, within: ParentNode) => {
  const found = [...within.querySelectorAll('button')].find((one) => one.textContent?.includes(words))
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}

/** What is set aside is one line, and each of it another one, which open after a press. */
const openAside = async (within: ParentNode) => {
  for (let n = 0; n < 2; n++)
    await act(async () => {
      for (const one of within.querySelectorAll<HTMLButtonElement>(
        'section[aria-label="Set aside for you"] button[aria-expanded="false"]',
      ))
        one.click()
    })
}

const project = (name: string, computer = false): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: !computer, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer },
})
function task(of: Project, title: string, leadChatId: string | null = null): Task {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: of.id, name: title, branch: `vecdo/${title}`, path: `/tmp/${title}` },
    ...{ base: null, copy: false, repositories: [], leadChatId, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title, createdAt: 0, lastTurn: null, lastSeq: 4 },
    ...{ readSeq: 4, status: 'finished', waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  return { workspace, chat }
}

const DEPLOY = 'vercel deploy --prod'
const WHY = 'It changes what runs elsewhere, and no backup takes that back.'

/** The chat of the bot, a task that it leads, and what is set aside for the user of it. */
function world(more: Partial<VecdoBot> = {}, count = 1) {
  const [computer, shop] = [project('This computer', true), project('Shop')]
  const own = task(computer, 'Vecdo Bot')
  const led = task(shop, 'Checkout', own.chat.id)
  const aside = Array.from(
    { length: count },
    (_, n): BotAside => ({
      ...{ decisionId: `d${n}`, workspaceId: led.workspace.id, chatId: led.chat.id, name: 'Checkout', project: 'Shop' },
      ...{ category: 'deploy', title: 'Deploy?', detail: `${DEPLOY} ${n}`, why: WHY, times: 1, at: 1_000 - n },
    }),
  )
  const bot: VecdoBot = {
    ...{ on: true, projectId: computer.id, workspaceId: own.workspace.id, chatId: own.chat.id, stopped: null },
    ...{ worksOn: null, problem: null },
    board: {
      ...{ at: 0, tasks: 1, projects: 1, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
      ...{ logins: [], goals: [], aside },
      brakes: { agents: { used: 0, of: 6 }, tasks: { used: 0, of: 40 }, wakes: { used: 0, of: null } },
    },
    ...more,
  }
  const all = [own, led]
  const data: EngineData = {
    ...NO_DATA,
    ...{ loaded: true, projects: [computer, shop], workspaces: all.map(({ workspace }) => workspace) },
    ...{ chats: all.map(({ chat }) => chat), bot },
  }
  return { own, led, data, bot, aside }
}

const setAside = (chat: Chat, state: Aside['state'] = 'open', more: Partial<Decision> = {}): Decision => ({
  ...{ id: 'd0', chatId: chat.id, turnId: 't', accountId: 'a', category: 'deploy', title: 'Deploy?' },
  ...{ detail: `${DEPLOY} 0`, about: null, options: [], multiple: false, status: 'answered', answer: PERMISSION.no },
  ...{ createdAt: 0, answeredAt: 0, byVecdo: false, byDecider: false, deciding: false, trash: null, also: [] },
  ...{
    consequence: null,
    byBot: true,
    aside: { state, at: 0, times: 1, ...(state === 'used' ? { ended: 'well' } : {}) },
  },
  bot: {
    ...{ did: 'answered', answer: PERMISSION.no, why: null, left: WHY, changes: null, back: null },
    ...{ check: null, backup: null, at: 0 },
  },
  ...more,
})

const engine = (answers: Record<string, unknown> = {}) =>
  ({
    onTerminal: () => {},
    watch: async () => {},
    unwatch: async () => {},
    request: async (method: string) => answers[method] ?? null,
  }) as unknown as EngineClient

/** What Shell gives to the parts that decide it. */
const deciding = (list: BotAside[] | null, known: Decision[], what: ReactNode) =>
  createElement(
    SetAside,
    {
      value: {
        ...{ list, folderOf: () => null, letDo: async () => {}, drop: async () => {}, openTask: () => {} },
        decisionOf: (id) => known.find((each) => each.id === id) ?? null,
      },
    },
    what,
  )

test('the chat of the bot ends with the list, also while the bot is off, and its board leads to each task', async () => {
  // Where nobody has written to the bot yet, and no login was free to wake it, there is nothing else in its chat.
  for (const [on, lastSeq] of [
    [true, 4],
    [false, 4],
    [true, 0],
  ] as const) {
    // As an app that nobody opened the list in: how they left it is kept (aside-list.test.ts).
    localStorage.clear()
    const { data: all, bot, aside, led } = world({ on })
    const data = { ...all, chats: all.chats.map((chat) => (chat.id === bot.chatId ? { ...chat, lastSeq } : chat)) }
    const opened: string[] = []
    const nothing = () => {}
    const holder = await draw(
      deciding(
        aside,
        [setAside(led.chat)],
        createElement(app.BotPage, {
          ...{ state: new EngineState(engine()), data, bot, board: true, room: true, busy: false, onRoom: nothing },
          ...{
            onResume: nothing,
            onManage: nothing,
            onOpenSkill: nothing,
            onOpenProject: nothing,
            onSettings: nothing,
          },
          onOpenTask: (id: string) => opened.push(id),
        } as ComponentProps<typeof app.BotPage>),
      ),
    )
    const card = holder.querySelector('section[aria-label="Set aside for you"]')
    expect(card?.textContent).toContain('Set aside · 1')
    expect(card?.textContent).not.toContain(`${DEPLOY} 0`)
    await openAside(holder)
    expect(card?.textContent).toContain(`${DEPLOY} 0`)
    expect(button('Do it', holder).getAttribute('aria-label')).toBe('Do it: Deploy')
    const part = holder.querySelector('section[aria-label="SET ASIDE · 1"]')
    if (!part) throw new Error('The board has no part of it')
    expect(part.textContent).toContain(`Deploy · ${DEPLOY} 0Shop · Checkout`)
    // From the board nothing is decided: it opens the task, where its whole command stands.
    expect([...part.querySelectorAll('button')]).toHaveLength(1)
    await act(async () => button('Deploy', part).click())
    expect(opened).toEqual([led.workspace.id])
  }
})

const STATE = new EngineState(engine())
/** The page of the bot over the engine: one that is decided, here or somewhere else, does not wait any more. */
function Decides({ world: { data, bot, aside, led } }: { world: ReturnType<typeof world> }) {
  const [state, setState] = useState<Aside['state']>('open')
  const list = state === 'open' ? aside : []
  const now = { ...bot, board: bot.board && { ...bot.board, aside: list } }
  const drop = async () => setState('dropped')
  const nothing = () => {}
  const page = createElement(app.BotPage, {
    ...{ state: STATE, data: { ...data, bot: now }, bot: now, board: true, room: true, busy: false, onRoom: nothing },
    ...{ onResume: nothing, onManage: nothing, onOpenSkill: nothing, onOpenProject: nothing, onSettings: nothing },
    onOpenTask: nothing,
  } as ComponentProps<typeof app.BotPage>)
  const value = { list, folderOf: () => null, letDo: async () => {}, drop, openTask: nothing }
  return createElement(
    SetAside,
    { value: { ...value, decisionOf: () => setAside(led.chat, state) } },
    page,
    createElement('button', { type: 'button', onClick: drop }, 'In another window'),
  )
}

test('in a chat that nobody wrote to, the last one that the user decides says there what became of it', async () => {
  const here = world()
  for (const chat of here.data.chats) chat.lastSeq = 0
  const pressed = async (name: string) => {
    const holder = await draw(createElement(Decides, { world: here }))
    await openAside(holder)
    // After the time to read it.
    const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 60_000)
    await act(async () => button(name, holder).click())
    clock.mockRestore()
    return holder.textContent
  }
  const said = await pressed('Drop')
  expect(said).toContain('Deploy · Dropped. Its task does not do it.')
  expect(said).not.toContain('What should get done?')
  // The list has nothing to say of one that was decided somewhere else.
  expect(await pressed('In another window')).toContain('What should get done?')
})

test('its row in the sidebar says quietly how much there is, and first what holds a task up', async () => {
  const row = async (data: EngineData, left?: number) => {
    const bot = sideOf(data, false, left)
    if (!bot) throw new Error('No row')
    const holder = await draw(createElement(app.BotRow, { bot, selected: false, onOpen: () => {} }))
    return [holder.textContent, bot.look, bot.words]
  }
  const { data, led } = world({}, 3)
  // Nothing waits for them: no dot, no colour of waiting, only the number.
  expect(await row(data)).toEqual(['Vecdo Bot3', 'quiet', '3 set aside for you'])
  // With what tasks asked at the end of an answer and the bot left to them.
  expect(await row(data, 2)).toEqual(['Vecdo Bot5', 'quiet', '5 set aside for you'])
  const question = setAside(led.chat, 'open', { status: 'waiting', aside: null, byBot: false, bot: null })
  expect(await row({ ...data, waiting: [question] })).toEqual([
    'Vecdo Bot1',
    'asking',
    '1 question of its tasks waits for you · 3 set aside for you',
  ])
  expect(await row(world({ on: false }, 3).data)).toEqual([
    'Vecdo BotOff',
    'off',
    'Off. Turn it on in Settings › Vecdo Bot.',
  ])
  expect(await row(world({}, 0).data)).toEqual(['Vecdo Bot', 'quiet', 'Nothing to do now'])
})

const at = (seq: number, event: unknown): ChatEvent =>
  ({ chatId: 'c', turnId: 't', seq, at: seq, event }) as unknown as ChatEvent
const LET_DO = { decisionId: 'd0', what: `${DEPLOY} 0`, asks: false }
const EVENTS = [
  at(1, { type: 'turn.started', text: 'Put it live', accountId: 'a', model: 'opus' }),
  at(2, { type: 'decision.asked', decisionId: 'd0', title: 'Deploy?' }),
  at(3, { type: 'decision.answered', decisionId: 'd0', answer: PERMISSION.no, byBot: true, instead: 'aside' }),
  at(4, { type: 'decision.asked', decisionId: 'q', title: 'Which region?' }),
  at(5, { type: 'decision.answered', decisionId: 'q', answer: 'Frankfurt', byBot: true, instead: 'chose' }),
  at(6, { type: 'text.delta', text: 'Everything but the deploy is done.' }),
  at(7, { type: 'turn.finished' }),
  at(8, {
    ...{ type: 'turn.started', text: 'This is from Vecdo, the app: do it.', accountId: 'a', model: 'opus' },
    ...{ byVecdo: true, letDo: LET_DO },
  }),
  at(9, { type: 'decision.asked', decisionId: 'd1', title: 'Deploy?' }),
  at(10, { type: 'decision.answered', decisionId: 'd1', answer: PERMISSION.once, instead: 'let' }),
  at(11, { type: 'text.delta', text: 'It is live.' }),
  at(12, { type: 'turn.finished' }),
]

test('the chat of a task tells what nobody answered as lines of Vecdo, and what the user let it do as no message of theirs', async () => {
  const { led } = world()
  const answered = new Map([
    ['d0', setAside(led.chat, 'used')],
    ['d1', setAside(led.chat, 'used', { id: 'd1', byBot: false, answer: PERMISSION.once })],
  ])
  const blocks = transcript(EVENTS)
  const holder = await draw(
    createElement(app.Conversation, {
      ...{ blocks, turn: null, folder: null, onContinue: null, answered, chatId: 'c', onReplyTo: () => {} },
      nameOf: () => ({ name: 'Saya', account: null }),
    }),
  )
  const said = holder.textContent ?? ''
  expect(said).toContain('Deploy · It was set aside for you, and is done since.')
  expect(said).toContain('Which region? · Vecdo answered for you: Frankfurt')
  expect(said).toContain(`You let this task do this, once: ${DEPLOY} 0`)
  expect(said).toContain('Deploy · It goes on, as you let it do this from your list.')
  // The words of Vecdo for the agent are nobody's message, and no answer has the name of the bot.
  expect(said).not.toContain('This is from Vecdo')
  expect(said).not.toContain('by the bot')
  // One message of the user, to which a reply goes, and the two answers of the agent.
  expect(holder.querySelectorAll('[data-message]')).toHaveLength(3)
  const lets = blocks.find((block) => block.type === 'user' && block.letDo) as Block
  expect(quoteOfBlock(lets, 'c')).toBeNull()
  expect(placeOf({ chatId: 'c', seq: 8 }, blocks, 'c')).not.toBe(lets.key)
})

test('its main chat tells the same, in lines of the task', async () => {
  const { led } = world()
  const lines = familyLines({ number: 2, task: led, waiting: [] } as never, EVENTS, new Map())
  expect(lines.map(({ kind }) => kind)).toEqual(['answered', 'answered', 'said', 'letDo', 'answered', 'said'])
  const blocks = lines.map((line): Block => ({ type: 'member', key: `member:${line.seq}`, line }))
  const holder = await draw(
    createElement(app.Conversation, {
      ...{ blocks, turn: null, folder: null, onContinue: null, answered: new Map([['d0', setAside(led.chat)]]) },
      nameOf: () => ({ name: 'Saya', account: null }),
    }),
  )
  const said = holder.textContent ?? ''
  expect(said).toContain('Deploy→Set aside for you to decide. The task goes on with the rest.')
  expect(said).toContain('Which region?→Vecdo answered for you: Frankfurt')
  expect(said).toContain(`You let this task do this, once: ${DEPLOY} 0`)
  expect(said).not.toContain('This is from Vecdo')
  expect(said).not.toContain('by the bot')
})

test('the Decision Box says how it stands, and by whom nobody was asked', async () => {
  const { led, data } = world()
  const way = setAside(led.chat, 'open', { id: 'd2', title: 'Run a script?', aside: null })
  const decisions = [
    setAside(led.chat),
    { ...way, bot: { ...way.bot, way: 'plain' } } as Decision,
    setAside(led.chat, 'open', { id: 'q', category: 'question', title: 'Which?', answer: 'Frankfurt', aside: null }),
  ]
  const client = engine({ 'decision.list': decisions, 'allowed.list': [] })
  const holder = await draw(
    createElement(app.DecisionsPage, { state: new EngineState(client), data, onOpen: () => {} }),
  )
  const rows = [...holder.querySelectorAll('section button')].map((one) => one.textContent)
  expect(rows.map((words) => words?.replace(/\d+:\d+ .m$/, ''))).toEqual([
    'Deploy?set asideWaits on your list',
    'Run a script?by VecdoTold another way',
    'Which?by VecdoAnswered “Frankfurt”',
  ])
  expect([
    resultOf(setAside(led.chat, 'dropped')),
    resultOf(setAside(led.chat, 'used')),
    resultOf(setAside(led.chat, 'used', { aside: { state: 'used', at: 0, times: 1, ended: 'failed' } })),
    resultOf(setAside(led.chat, 'used', { aside: { state: 'used', at: 0, times: 1 } })),
    // The user was asked about it then, and answered: what they said counts.
    resultOf(setAside(led.chat, 'allowed', { aside: { state: 'allowed', at: 0, times: 1, of: 'd9' }, byBot: false })),
  ]).toEqual(['You dropped it', 'Done, as you let it', 'It ran and failed', 'Its task came to it', 'Not allowed'])
  // What the bot answered itself is still its own.
  const own = setAside(led.chat, 'open', { aside: null, answer: PERMISSION.once })
  expect(whoAnswered(own)).toBe('by the bot')
})

test('the Decision Box leaves the list when it ends, like when full permission is turned on while it is open', async () => {
  const { led, data, aside } = world({}, 3)
  const client = engine({ 'decision.list': [setAside(led.chat, 'left')], 'allowed.list': [] })
  const state = new EngineState(client)
  const page = (full: boolean) => {
    const settings = { fullPermission: full } as EngineData['settings']
    const now = { ...data, settings }
    return deciding(full ? [] : aside, [], createElement(app.DecisionsPage, { state, data: now, onOpen: () => {} }))
  }
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(page(false)))
  const tab = () => holder.querySelector('[role="tab"][aria-selected="true"]')?.textContent
  expect(tab()).toBe('Set aside 3')
  await act(async () => root.render(page(true)))
  expect(tab()).toBe('Decided 1')
  expect(holder.textContent).toContain('Left out')
  expect(holder.textContent).not.toContain('Set aside')
})

test('that the list ended is one quiet line in the chat of the bot', async () => {
  const text = 'Full permission has no list to press, so 85 steps of 2 tasks that stood on it were left out.'
  const holder = await draw(
    createElement(HandedLine, { did: 'left', text, projectIds: [], last: [] } as ComponentProps<typeof HandedLine>),
  )
  expect(holder.textContent).toBe(`left out${text}`)
  expect(holder.querySelectorAll('button')).toHaveLength(0)
})

test('the log has a name for all that happens while the user is not asked, and says how each stands', () => {
  const kinds = [
    ...['soon', 'chose', 'way', 'aside', 'unseen', 'unwanted', 'flood', 'letDo', 'done', 'notDone', 'dropped'],
    ...['closed', 'leftOut'],
    ...['lent', 'unlent'],
  ]
  expect(kinds.map(actionName)).not.toContain('Did')
  // The column of the names is 96 pixels wide.
  expect(kinds.map(actionName).filter((name) => name.length > 13)).toEqual([])
  expect(daySummary([{ kind: 'aside' }, { kind: 'unseen' }, { kind: 'allow' }])).toBe('1 answer · 2 not done')
  const { led } = world()
  expect(logDetail(setAside(led.chat), null)).toBe(`${WHY} · waits on your list`)
  expect(logDetail(setAside(led.chat, 'dropped'), null)).toBe(`${WHY} · you dropped it`)
  // Told another way, or answered by Vecdo: why it was the user's.
  expect(logDetail(setAside(led.chat, 'open', { aside: null }), null)).toBe(WHY)
})
