// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { MOST_HANDED_MS, type Project, type VecdoBot, type Workspace } from '@vecdo/protocol'
import { act, type ContextType, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { type BotActions, useBotActions } from '../src/renderer/bot/actions.tsx'
import { HandedLine } from '../src/renderer/bot/HandedLine.tsx'
import {
  backNote,
  type HandedProject,
  HandOvers,
  handedRows,
  howLongs,
  morningWord,
  nextMorning,
  untilOf,
} from '../src/renderer/bot/hand-overs.ts'
import type { MenuRow } from '../src/renderer/parts/Menu.tsx'
import { Menu } from '../src/renderer/parts/Menu.tsx'
import type { Task } from '../src/renderer/shell/plan.ts'

// A whole project for Vecdo Bot, until a time or until the user takes it back (part 4 of the owner's choice of
// 2026-12-23): what the menus offer, what the dialog says before, and what is asked of the engine then.

const HOUR = 60 * 60_000
/** Late in the evening, on the clock of the user. */
const EVENING = new Date(2026, 11, 23, 22, 50).getTime()
const MORNING = new Date(2026, 11, 24, 8).getTime()

const BOT = { on: true, answering: true, chatId: 'bot', workspaceId: 'bot-place', board: {} } as VecdoBot

const project = (more: Partial<Project> = {}): Project => ({
  ...{ id: 'shop', name: 'Shop', path: '/code/shop', git: true, branch: 'main', usedAt: 0, createdAt: 0 },
  ...{ repositories: [], hiddenAt: null, access: 'guarded', computer: false },
  ...more,
})
const place = (id: string, more: Partial<Workspace> = {}): Workspace => ({
  ...{ id, projectId: 'shop', name: `Task ${id}`, branch: id, path: `/tmp/${id}`, base: null, copy: false },
  ...{ repositories: [], leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
  ...more,
})
const taskOf = (workspace: Workspace) => ({ workspace, chat: { id: `chat-${workspace.id}` } }) as Task

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = () => {}
})
beforeEach(() => void vi.useFakeTimers({ now: EVENING, toFake: ['Date', 'setInterval', 'clearInterval'] }))
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return { holder, again: (next: ReactNode) => act(async () => root.render(next)) }
}
const named = (words: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll('button')].find((one) => one.textContent === words)
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const press = (words: string, within?: ParentNode) => act(async () => named(words, within).click())
const choose = (words: string) =>
  act(async () => {
    const label = [...document.querySelectorAll('label')].find((one) => one.textContent === words)
    label?.querySelector('input')?.click()
  })
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]')

type Given = Parameters<typeof useBotActions>[0]
/** The actions of the bot, as the window has them, with what they ask first. */
function ActionsWindow({ of, hand }: { of: Given; hand: (now: BotActions) => void }) {
  const now = useBotActions(of)
  hand(now)
  return now.dialog
}

/** The actions of the bot over a project and its tasks, with what they ask of the engine. */
async function actions(
  given: {
    projects?: Project[]
    workspaces?: Workspace[]
    led?: string[]
    bot?: Partial<VecdoBot>
    fails?: string
  } = {},
) {
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const problems: (string | null)[] = []
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push({ method, params })
      if (given.fails) throw new Error(given.fails)
      return null
    },
  } as unknown as EngineClient
  const of: Given = {
    ...{ client, bot: { ...BOT, ...given.bot }, led: new Set(given.led) },
    ...{ projects: given.projects ?? [project()], workspaces: given.workspaces ?? [] },
    onProblem: (problem) => void problems.push(problem),
  }
  const held: { now: BotActions | null } = { now: null }
  const hand = (now: BotActions) => {
    held.now = now
  }
  const { again } = await draw(createElement(ActionsWindow, { of, hand }))
  return {
    asked,
    problems,
    now: () => held.now as BotActions,
    /** The engine says that something changed. */
    changed: (more: Partial<Given>) => again(createElement(ActionsWindow, { of: { ...of, ...more }, hand })),
  }
}
const words = (rows: MenuRow[]) => rows.map(({ name, note }) => [name, note])
const pick = (rows: MenuRow[], key: string) => act(async () => rows.find((row) => row.key === key)?.onPick?.())

test('"until the morning" is the next 8 o’clock that is more than an hour away, and the longest time is a week', () => {
  expect(nextMorning(EVENING)).toBe(MORNING)
  expect(morningWord(EVENING)).toBe('tomorrow morning')
  const night = new Date(2026, 11, 24, 2).getTime()
  expect([nextMorning(night), morningWord(night)]).toEqual([MORNING, 'this morning'])
  // Within the hour nobody means the one that is almost there.
  const early = new Date(2026, 11, 24, 7, 30).getTime()
  expect(nextMorning(early)).toBe(new Date(2026, 11, 25, 8).getTime())
  expect(nextMorning(MORNING - HOUR)).toBe(MORNING)
  expect(untilOf('morning', EVENING)).toBe(MORNING)
  expect(untilOf('day', EVENING)).toBe(EVENING + 24 * HOUR)
  expect(untilOf('week', EVENING)).toBe(EVENING + MOST_HANDED_MS)
  expect(untilOf('open', EVENING)).toBeNull()
  expect(howLongs(EVENING).map(({ label }) => label)).toEqual([
    'Until 8:00 am',
    '24 hours',
    '7 days',
    'Until I take it back',
  ])
})

test('the menu of a task hands over it, it until the morning, or its whole project, and no more than that', async () => {
  const mine = place('a')
  const elsewhere = [place('b'), place('gone', { archivedAt: 1 }), place('other', { projectId: 'else' })]
  const { now, asked } = await actions({ workspaces: [mine, ...elsewhere] })
  const rows = now().taskRows(taskOf(mine))
  expect(words(rows)).toEqual([
    ['Hand to Vecdo Bot', 'This task, until I take it back'],
    ['Hand over until 8:00 am', 'Until tomorrow morning'],
    ['All tasks of Shop…', '2 now, and those that begin later'],
  ])
  await pick(rows, 'bot')
  await pick(rows, 'bot-morning')
  expect(asked).toEqual([
    { method: 'bot.hand', params: { workspaceId: 'a', to: true } },
    { method: 'bot.hand', params: { workspaceId: 'a', to: true, until: MORNING } },
  ])
  // A project is asked first, in a dialog.
  await pick(rows, 'bot-project')
  expect(asked).toHaveLength(2)
  expect(dialog()?.textContent).toContain('Hand Shop to Vecdo Bot?')
  await press('Not now')
  expect(dialog()).toBeNull()
  expect(asked).toHaveLength(2)
})

test('chats of This computer, and a task of a project that the bot leads already, are handed over one by one', async () => {
  const computer = project({ id: 'computer', name: 'This computer', computer: true })
  const led = project({ handedAt: 1 })
  const { now } = await actions({ projects: [computer, led] })
  const keys = (of: Workspace) =>
    now()
      .taskRows(taskOf(of))
      .map(({ key }) => key)
  expect(keys(place('a', { projectId: 'computer' }))).toEqual(['bot', 'bot-morning'])
  expect(keys(place('kept', { keptAt: 1 }))).toEqual(['bot', 'bot-morning'])
  expect(now().projectRows(computer)).toEqual([])
})

test('taking one task back says what stays with the bot, or until when it would have had it', async () => {
  const [led, own] = [project({ handedAt: 1 }), project()]
  const until = { handedAt: 1, handedUntil: MORNING, keptAt: MORNING }
  expect(backNote(place('a', until), led, 'bot', EVENING)).toBe('Handed over until Dec 24, 8:00 am')
  // Its project was handed over after it, so it stays the bot's when its own time is over.
  expect(backNote(place('a', { ...until, keptAt: null }), led, 'bot', EVENING)).toBe(
    'Only this one. Shop stays with it',
  )
  expect(backNote(place('a'), led, 'bot')).toBe('Only this one. Shop stays with it')
  expect(backNote(place('a', { handedAt: 1 }), own, 'bot')).toBe('It works on as your own task')
  expect(backNote(place('a', { leadChatId: 'bot' }), own, 'bot')).toBe('It works on as your own task')
  expect(backNote(place('a', { leadChatId: 'main' }), own, 'bot')).toBe('Only this one. Its main chat stays with it')
  const task = place('a')
  const { now, asked } = await actions({ projects: [led], workspaces: [task], led: ['a'] })
  const rows = now().taskRows(taskOf(task))
  expect(words(rows)).toEqual([['Take back from Vecdo Bot', 'Only this one. Shop stays with it']])
  await pick(rows, 'bot')
  expect(asked).toEqual([{ method: 'bot.hand', params: { workspaceId: 'a', to: false } }])
})

test('before a project is handed over, the user reads what comes with it, how long, and what stays theirs', async () => {
  const workspaces = [place('a'), place('b', { keptAt: 5 }), place('c', { keptAt: 5, handedAt: 5 }), place('d')]
  const { now, asked } = await actions({ projects: [project({ access: 'full' })], workspaces })
  const rows = now().projectRows(project({ access: 'full' }))
  expect(words(rows)).toEqual([['Hand to Vecdo Bot…', '4 tasks, and those that begin later']])
  await pick(rows, 'bot')
  const said = dialog()?.textContent
  expect(said).toContain('4 tasks, and those that begin later, also the one that you keep for yourself until now.')
  expect(said).toContain('It watches them, writes to them and answers what can be undone.')
  expect(said).toContain(
    'Money, passwords, sign-ins, production, releases and the main branch, but for what you let go without a question before.',
  )
  expect(said).toContain('Docker and simulators are closed to them, and they ask you for what needs those.')
  // It has no end unless the user chooses one, as the owner chose it, and says so.
  expect(said).toContain('It has no end. Every seven days the chat of the bot says that it is still handed over.')
  await choose('24 hours')
  expect(dialog()?.textContent).toContain('Until Dec 24, 10:50 pm. Then it is yours again by itself.')
  await press('Hand over')
  expect(asked).toEqual([
    { method: 'bot.handProject', params: { projectId: 'shop', to: true, until: EVENING + 24 * HOUR } },
  ])
  expect(dialog()).toBeNull()
})

test('a project without an end is asked for as that, and what goes wrong stays in the dialog', async () => {
  const { now, asked } = await actions({ bot: { answering: false }, fails: 'This app is not known.' })
  await pick(now().projectRows(project()), 'bot')
  expect(dialog()?.textContent).toContain('None yet, and those that begin later.')
  expect(dialog()?.textContent).toContain('What they ask stays yours.')
  expect(dialog()?.textContent).not.toContain('Full access')
  await press('Hand over')
  expect(asked).toEqual([{ method: 'bot.handProject', params: { projectId: 'shop', to: true, until: null } }])
  expect(dialog()?.textContent).toContain('This app is not known.')
})

test('a project that is handed over is taken back at once, and its time is changed only to one that was chosen', async () => {
  const handed = project({ handedAt: 1, handedUntil: MORNING })
  const { now, asked, changed } = await actions({ projects: [handed] })
  const rows = now().projectRows(handed)
  expect(words(rows)).toEqual([
    ['Take back from Vecdo Bot', 'All tasks of Shop are yours again'],
    ['Change how long…', 'Until Dec 24, 8:00 am'],
  ])
  await pick(rows, 'bot')
  expect(asked).toEqual([{ method: 'bot.handProject', params: { projectId: 'shop', to: false } }])

  await pick(rows, 'bot-until')
  expect(dialog()?.textContent).toContain('How long does Vecdo Bot lead Shop?')
  expect(dialog()?.textContent).toContain('Now until Dec 24, 8:00 am.')
  // Nothing is chosen, so Enter on the button changes nothing.
  expect(document.querySelector('input:checked')).toBeNull()
  expect(named('Change').disabled).toBe(true)
  await choose('7 days')
  await press('Change')
  expect(asked.at(-1)?.params).toEqual({ projectId: 'shop', to: true, until: EVENING + MOST_HANDED_MS })

  const open = project({ handedAt: 1 })
  await changed({ projects: [open] })
  expect(words(now().projectRows(open)).at(-1)).toEqual(['Change how long…', 'It has no end'])
})

test('while the bot is off, neither a task nor a project is offered to it', async () => {
  const { now } = await actions({ bot: { on: false } })
  expect([now().projectRows(project()), now().taskRows(taskOf(place('a')))]).toEqual([[], []])
})

test('a row of a menu shows its quiet words under its name, and is picked as before', async () => {
  const picked = vi.fn()
  const anchor = { current: document.body }
  const rows: MenuRow[] = [{ key: 'bot', name: 'Hand to Vecdo Bot', note: 'This task', onPick: picked }]
  const sections = [{ key: 'actions', searched: false, rows }]
  await draw(createElement(Menu, { anchor, sections, onClose: () => {} }))
  const row = document.querySelector<HTMLButtonElement>('[role="menuitem"]')
  expect(row?.textContent).toBe('Hand to Vecdo BotThis task')
  await act(async () => row?.click())
  expect(picked).toHaveBeenCalledOnce()
})

test('the board lists what is handed over: whole projects first, then tasks one by one, with their time', () => {
  const projects = [project(), project({ id: 'web', name: 'Web', handedAt: 5, handedUntil: MORNING })]
  const tasks = [
    ...[place('a', { handedAt: 1 }), place('b', { handedAt: 9, handedUntil: MORNING }), place('c')],
    place('gone', { handedAt: 3, archivedAt: 4 }),
    // Before its project, with which it goes on when its own time is over.
    place('d', { projectId: 'web', handedAt: 4, handedUntil: MORNING - HOUR }),
  ]
  expect(handedRows(projects, tasks, (id) => (id === 'a' ? 'The title of a' : undefined))).toEqual([
    { kind: 'project', id: 'web', name: 'Web', until: MORNING },
    { kind: 'task', id: 'b', name: 'Task b', until: MORNING },
    { kind: 'task', id: 'd', name: 'Task d', until: MORNING },
    { kind: 'task', id: 'a', name: 'The title of a', until: null },
  ])
})

/** A project as a line of its chat knows it. */
const known = (name: string, led = true): HandedProject => ({
  ...{ id: name.toLowerCase(), name, full: false, led, tasks: 1, kept: 0 },
})
/** A line in the chat of the bot, over projects as they stand now. */
async function line(props: Parameters<typeof HandedLine>[0], projects: HandedProject[], fails = false) {
  const asked: unknown[] = []
  const value: NonNullable<ContextType<typeof HandOvers>> = {
    ...{ task: () => null, on: true, answering: true, hand: async () => {} },
    project: (id) => projects.find((one) => one.id === id) ?? null,
    handProject: async (id, to) => {
      asked.push([id, to])
      if (fails) throw new Error('The engine is not there.')
    },
  }
  const { holder } = await draw(createElement(HandOvers, { value }, createElement(HandedLine, props)))
  return { holder, asked }
}

test('every seven days its chat names the projects without an end, and each is taken back there', async () => {
  const [shop, web] = [known('Shop'), known('Web')]
  const week = { did: 'week' as const, text: 'Vecdo Bot still leads for you: …', projectIds: ['shop', 'web', 'gone'] }
  const both = await line({ ...week, last: ['shop', 'web', 'gone'] }, [shop, web])
  await press('Take back Web', both.holder)
  expect(both.asked).toEqual([['web', false]])
  // Named again in a later line, it is taken back there.
  const earlier = await line({ ...week, last: ['web'] }, [shop, web])
  expect([...earlier.holder.querySelectorAll('button')].map((one) => one.textContent)).toEqual(['Take back Web'])
  // What is the user's again has no button and says so.
  const over = await line({ ...week, last: ['shop', 'web'] }, [known('Shop', false), known('Web', false)])
  expect(over.holder.querySelector('button')).toBeNull()
  expect(over.holder.textContent).toContain('Not any more: they are yours again.')
  const one = await line({ ...week, projectIds: ['shop'], last: ['shop'] }, [known('Shop', false)])
  expect(one.holder.textContent).toContain('Not any more: it is yours again.')
  const failed = await line({ ...week, projectIds: ['shop'], last: ['shop'] }, [shop], true)
  await press('Take back', failed.holder)
  expect(named('Try again', failed.holder).title).toBe('The engine is not there.')
})

test('that a time is over is only said: what it was about is the user’s already', async () => {
  const text = 'The time is over for which you handed the project “Shop” to Vecdo Bot. It is yours again.'
  const { holder } = await line({ did: 'ended', text, projectIds: ['shop'], last: [] }, [known('Shop')])
  expect(holder.textContent).toBe(`handed over${text}`)
  expect(holder.querySelector('button')).toBeNull()
})
