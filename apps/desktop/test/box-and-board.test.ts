// @vitest-environment jsdom
import {
  type BotAside,
  type Chat,
  type Decision,
  isOnHold,
  type PullIs,
  stateOf,
  type TaskState,
  type VecdoBot,
} from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test } from 'vitest'
import {
  BESIDES,
  type BoardColumn,
  boardOf,
  type ColumnIs,
  DEFAULT_BOARD,
  numberOf,
} from '../src/renderer/board/plan.ts'
import { setBoardView } from '../src/renderer/board/view.ts'
import { asideMeanwhile, whileLookedFirst } from '../src/renderer/bot/plan.ts'
import { markOf, toneOfMark } from '../src/renderer/parts/task-marks.ts'
import { isAway, seenOf } from '../src/renderer/shell/hiding.ts'
import { boxOf, foldedBox, leadOf } from '../src/renderer/shell/lead.ts'
import {
  DEFAULT_VIEW,
  filteredOut,
  filteredTasks,
  type SidebarView,
  sidebarProjects,
  type Task,
  taskGroups,
} from '../src/renderer/shell/plan.ts'
import { type EngineData, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { listsOf } from '../src/renderer/state/same.ts'
import {
  account,
  botTask,
  engineOf,
  fillPage,
  openWindow,
  type PlayedEngine,
  project,
  reads,
  settle,
  taskOf,
} from './chat-window.ts'
import { asking, stands } from './states.ts'

// The Decision Box of the sidebar and the Board. The owner asked on 2026-12-31 to have the Decision Box back, and both stay,
// each for its own: the box says at any moment, from any chat, what the user has to answer, and the Board is the picture of
// all the work. So what needs them is one list, with one number, and what goes from one is gone from the other.

const NOW = Date.now()
const HOUR = 60 * 60_000
const DAY = 24 * HOUR

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterEach(() => {
  setBoardView(DEFAULT_BOARD)
  localStorage.clear()
})

const ends = (id: string, title: string, asks: string, more: Partial<Chat> = {}, projectId = project.id) =>
  taskOf(id, title, { state: asking(asks, NOW - HOUR), updatedAt: NOW - HOUR, ...more }, null, projectId)
const works = (id: string, title: string) =>
  taskOf(id, title, { status: 'running', state: stands('works', { at: NOW }) })
/** One whose agent waits, for the user or first for its main chat `lead`. */
const waits = (id: string, title: string, lead: string | null = null) => {
  const state = stands('needs', { waitsFor: 'answer', what: 'Waits for your answer', at: NOW })
  const waitingFor = { decisionId: `d-${id}`, title: `${title}: which?`, category: 'question' as const }
  return taskOf(id, title, { status: 'waiting', state, waitingFor, updatedAt: NOW }, lead)
}
const questionOf = ({ chat }: Task): Decision => ({
  ...{ id: `d-${chat.id}`, chatId: chat.id, turnId: 't', accountId: account.id, category: 'question' },
  ...{ title: chat.waitingFor?.title ?? '', detail: null, about: null, options: [], multiple: false },
  ...{ status: 'waiting', answer: null, createdAt: NOW, answeredAt: null, byVecdo: false, byDecider: false },
  ...{ deciding: false, trash: null, also: [], consequence: null },
})

/** What Vecdo Bot did with a question: it looks at it first, or leaves it to the user. */
const byBot = (did: 'looks' | 'left') => ({
  bot: { did, answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: NOW },
})

/** The window over these tasks, with what its Decision Box and its Board say. `first`: what Vecdo Bot looks at first. */
async function open(tasks: Task[], { projects = [project], first = [] as Task[] } = {}) {
  const hidden = { id: 'computer', name: 'This computer', git: false, branch: null, computer: true }
  const engine: PlayedEngine = engineOf({
    tasks: [botTask(), ...tasks],
    answers: {
      'project.list': () => [...projects, { ...project, ...hidden }],
      'decision.list': ({ status }) =>
        status === 'answered'
          ? []
          : tasks.flatMap((task) =>
              task.chat.status === 'waiting'
                ? [{ ...questionOf(task), ...(first.includes(task) ? byBot('looks') : {}) }]
                : [],
            ),
      // The engine takes off what a task asked and tells every device how the task stands then.
      'bot.dropLeft': ({ chatId }) => engine.chat(String(chatId), { state: stands('done', { at: NOW }) }),
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const { holder } = window
  const all = (selector: string, within: ParentNode | null = holder) => [
    ...(within?.querySelectorAll<HTMLElement>(selector) ?? []),
  ]
  const decisionBox = () => holder.querySelector<HTMLElement>('nav section[aria-label="Decision Box"]')
  const column = () => holder.querySelector<HTMLElement>('[data-column="needs"]')
  const titleOf = (one: Element) => one.querySelector('[class*="title"]')?.textContent ?? ''
  /** What the box says: its number, and the tasks in it. */
  const box = () => ({
    count: decisionBox()?.querySelector('[class*="boxCount"]')?.textContent,
    tasks: all('[class*="boxTask"]', decisionBox())
      .map((one) => one.textContent ?? '')
      .toSorted(),
  })
  /** The same of the column: not what stands under it because its task goes on or a problem stopped it. */
  const onBoard = () => ({
    count: column()?.querySelector('h2 button')?.textContent?.replace('Needs you', ''),
    tasks: all('section', column())
      .filter((group) => !/no task waits for|Stopped by a problem/.test(group.getAttribute('aria-label') ?? ''))
      .flatMap((group) => all('[data-card]', group).map(titleOf))
      .toSorted(),
  })
  const press = async (words: string, within?: ParentNode) => {
    await window.press(words, within)
    await settle()
  }
  const key = async (letter: string) => {
    const pressed = { key: letter, code: `Key${letter.toUpperCase()}`, metaKey: true, bubbles: true, cancelable: true }
    act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', pressed)))
    await settle()
  }
  return { ...window, engine, all, decisionBox, column, box, onBoard, press, key }
}

test('the Decision Box and the column "Needs you" have the same tasks and one number, whatever it is that they need', async () => {
  const old = { ...project, id: 'old', name: 'old shop', hiddenAt: 5 }
  const step = stands('needs', { waitsFor: 'step', what: 'A step waits for your yes', detail: 'Push', at: NOW })
  const { box, onBoard, press, holder } = await open(
    [
      waits('a', 'Colours'),
      ends('b', 'Footer', 'Merge #12?'),
      taskOf('c', 'Release', { state: step, updatedAt: NOW }),
      // Of a project that the user hid from the sidebar.
      ends('d', 'Old prices', 'Which year?', {}, old.id),
      // A main chat stands there once for what its tasks ask, which stand nowhere by themselves.
      taskOf('e', 'Checkout', { state: stands('watches', { waitsFor: 'tasks', at: NOW }) }),
      waits('f', 'Payment page', 'e'),
      // These do not need them: one works, one a problem stopped, and one is done.
      works('g', 'Login'),
      taskOf('h', 'Search', { state: stands('problem', { what: 'Failed', at: NOW }) }),
      taskOf('i', 'Icons', { state: stands('done', { at: NOW }) }),
    ],
    { projects: [project, old] },
  )
  const needs = { count: '5', tasks: ['Checkout', 'Colours', 'Footer', 'Old prices', 'Release'] }
  expect(box()).toEqual(needs)
  await press('Board')
  // The box stays open there too: folded, the list below it would move under the pointer each time that the Board comes or
  // goes, and a second press on the same place would open another task.
  expect([box(), onBoard()]).toEqual([needs, needs])
  expect(holder.querySelector('[data-column="needs"]')?.textContent).toContain('Search')
})

test('what is answered is gone from both at once, and what comes stands in both', async () => {
  const { engine, box, onBoard, press } = await open([
    waits('a', 'Colours'),
    ends('b', 'Footer', 'Merge #12?'),
    works('c', 'Login'),
  ])
  await press('Board')
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '2', tasks: ['Colours', 'Footer'] }))
  engine.chat('a', { status: 'running', state: stands('works', { at: NOW }), waitingFor: null })
  await settle()
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '1', tasks: ['Footer'] }))
  engine.chat('b', { status: 'running', state: stands('works', { at: NOW }) })
  await settle()
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '0', tasks: [] }))
  engine.chat('c', { status: 'finished', state: asking('Which name?', NOW) })
  await settle()
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '1', tasks: ['Login'] }))
})

test('what is put away in one is gone from the other, by the engine, so that it is gone on every device', async () => {
  const { engine, box, onBoard, press, decisionBox, column, all } = await open([
    waits('a', 'Colours'),
    ends('b', 'Footer', 'Merge #12?'),
    ends('c', 'Prices', 'With tax?'),
    ends('d', 'Letters', 'Which name?'),
  ])
  const dropped = () => engine.asked.filter(({ method }) => method === 'bot.dropLeft').map(({ params }) => params)
  await press('Board')
  // An agent that waits needs an answer: it cannot be put away in either.
  const offers = (within: HTMLElement | null) => all('[aria-label^="Take "]', within).length
  expect([offers(decisionBox()), offers(column())]).toEqual([3, 3])

  await press('Take Footer out of the Decision Box')
  expect(dropped()).toEqual([{ chatId: 'b', at: NOW - HOUR }])
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '3', tasks: ['Colours', 'Letters', 'Prices'] }))

  await press('Take Prices out of “Needs you”')
  expect(dropped()).toHaveLength(2)
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '2', tasks: ['Colours', 'Letters'] }))

  // And on the page that "Open" shows, which has the same tasks once more, with their cards.
  await press('Open')
  const page = () => all('main [data-needs]').map((one) => one.getAttribute('aria-label'))
  expect(page()).toEqual(['Colours', 'Letters'])
  await press('Put away what Letters asks')
  expect(dropped()).toHaveLength(3)
  expect(page()).toEqual(['Colours'])
  expect(box()).toEqual({ count: '1', tasks: ['Colours'] })
  await press('Board')
  expect(onBoard()).toEqual({ count: '1', tasks: ['Colours'] })
})

test('a task has one time in the sidebar and on the Board, and both have the newest first', async () => {
  localStorage.setItem('vecdo.sidebar.view', JSON.stringify({ ...DEFAULT_VIEW, group: 'status' }))
  const hoursAgo = (hours: number) => NOW - hours * HOUR
  /** It has waited for its command `since` then, and a turn or a question of it last began or ended at `updatedAt`. */
  const rests = (id: string, title: string, since: number, updatedAt: number) =>
    taskOf(id, title, { state: stands('watches', { waitsFor: 'command', at: since }), updatedAt })
  const { engine, all, press } = await open([
    rests('a', 'Search', hoursAgo(7), hoursAgo(5)),
    rests('b', 'Footer', hoursAgo(1), hoursAgo(4)),
    rests('c', 'Prices', hoursAgo(6), hoursAgo(6)),
    rests('d', 'Letters', hoursAgo(9), hoursAgo(2)),
  ])
  await press('Board')
  const words = (row: Element, part: string) => row.querySelector(`[class*="${part}"]`)?.textContent
  const inSidebar = () => all('nav button[data-select]').map((row) => [words(row, 'taskTitle'), words(row, 'time')])
  const onTheBoard = () => all('main [data-card]').map((card) => [words(card, 'title'), words(card, 'time')])
  const newest = [
    ['Footer', '1h'],
    ['Letters', '2h'],
    ['Search', '5h'],
    ['Prices', '6h'],
  ]
  expect([inSidebar(), onTheBoard()]).toEqual([newest, newest])
  // Something happens in the last one: it is the first in both.
  engine.chat('c', { updatedAt: NOW })
  await settle()
  const then = [['Prices', '0m'], ...newest.slice(0, 3)]
  expect([inSidebar(), onTheBoard()]).toEqual([then, then])
  // And one that has asked for long, and once more in a newer answer: in the Decision Box, on the Board, and on the page of
  // all that needs the user.
  engine.chat('d', { state: asking('Which name?', hoursAgo(9)) })
  await settle()
  const times = (where: string, title: string) =>
    all(`${where} button`)
      .filter((one) => words(one, title) === 'Letters')
      .map((one) => words(one, 'time'))
  expect([times('nav', 'boxTask'), times('main', 'title')]).toEqual([['2h'], ['2h']])
  await press('Open')
  expect(words(all('main [data-needs]')[0] as Element, 'time')).toBe('2h')
})

test('a double click puts away the one that it was for, and not the next one, which comes into its place', async () => {
  const titles = ['Footer', 'Prices', 'Letters', 'Colours', 'Sign-in']
  const { engine, box, press, decisionBox, column, all, holder } = await open(
    titles.map((title, n) => ends(`t${n}`, title, 'Which one?', { updatedAt: NOW - n * HOUR })),
  )
  const dropped = () =>
    engine.asked.filter(({ method }) => method === 'bot.dropLeft').map(({ params }) => params.chatId)
  /** Two quick presses at one place, each on what stands there by then, as the system counts them. */
  const twice = async (label: string, within: ParentNode | null, counts = [1, 2]) => {
    reads()
    for (const detail of counts) {
      const [first] = all(`button[aria-label^="${label}"]`, within)
      const tell = (name: string) => new MouseEvent(name, { bubbles: true, cancelable: true, detail })
      await act(async () => {
        if (detail > 0) first?.dispatchEvent(tell('pointerdown'))
        first?.dispatchEvent(tell('click'))
      })
      await settle()
    }
  }
  await press('Board')
  await twice('Take ', decisionBox())
  expect(dropped()).toEqual(['t0'])
  await twice('Take ', column())
  expect(dropped()).toEqual(['t0', 't1'])
  await press('Open')
  await twice('Put away ', holder.querySelector('main'))
  expect(dropped()).toEqual(['t0', 't1', 't2'])
  expect(box()).toEqual({ count: '2', tasks: ['Colours', 'Sign-in'] })
  // The keys are not counted: each press of theirs is one by itself.
  await twice('Put away ', holder.querySelector('main'), [0, 0])
  expect(dropped()).toEqual(['t0', 't1', 't2', 't3', 't4'])
})

test('what Vecdo Bot looks at first is in neither, and in both once it is the user who has to answer', async () => {
  const theirs = waits('a', 'Colours')
  // As the engine says it meanwhile.
  const looks = stands('works', { waitsFor: 'bot', what: 'Vecdo Bot looks at what it asks', detail: 'Which?', at: NOW })
  const asks = { ...theirs, chat: { ...theirs.chat, state: looks } }
  const { engine, box, onBoard, press, holder } = await open([asks, ends('b', 'Footer', 'Merge #12?')], {
    first: [asks],
  })
  await press('Board')
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '1', tasks: ['Footer'] }))
  expect(holder.querySelector('[data-column="works"]')?.textContent).toContain('Colours')
  act(() => {
    engine.decides({ ...questionOf(asks), ...byBot('left') })
    engine.chat('a', { state: theirs.chat.state })
  })
  await settle()
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '2', tasks: ['Colours', 'Footer'] }))
})

test('a filter of the sidebar takes nothing out of either', async () => {
  const app = { ...project, id: 'app', name: 'mobile-app' }
  localStorage.setItem('vecdo.sidebar.view', JSON.stringify({ projects: [app.id] }))
  const { all, box, onBoard, press } = await open(
    [ends('a', 'Footer', 'Merge #12?'), ends('b', 'Sign-in', 'Which text?', {}, app.id)],
    { projects: [project, app] },
  )
  await press('Board')
  // Only the list below the box is filtered.
  expect(all('nav [class*="taskLine"] [data-select]').map(({ title }) => title.split('\n')[0])).toEqual(['Sign-in'])
  expect([box(), onBoard()]).toEqual(Array(2).fill({ count: '2', tasks: ['Footer', 'Sign-in'] }))
})

test('a filter of the Board takes nothing out of the Decision Box, and the Board says how many there are in all', async () => {
  const app = { ...project, id: 'app', name: 'mobile-app' }
  const { box, onBoard, press, holder } = await open(
    [ends('a', 'Footer', 'Merge #12?'), ends('b', 'Sign-in', 'Which text?', {}, app.id)],
    { projects: [project, app] },
  )
  await press('Board')
  await act(async () => setBoardView({ ...DEFAULT_BOARD, projects: [app.id] }))
  expect(box()).toEqual({ count: '2', tasks: ['Footer', 'Sign-in'] })
  expect(onBoard()).toEqual({ count: '1 of 2', tasks: ['Sign-in'] })
  expect(holder.querySelector('[data-column="needs"]')?.textContent).toContain('1 more outside the filters')
})

test('how many need the user stands once in the sidebar, at the Decision Box, and its keys and "Open" lead there', async () => {
  const { holder, decisionBox, all, press, key } = await open([
    waits('a', 'Colours'),
    ends('b', 'Footer', 'Merge #12?'),
  ])
  const row = () => all('nav button').find(({ textContent }) => textContent?.startsWith('Board'))
  const selected = () => holder.querySelector('main [role="tab"][aria-selected="true"]')?.textContent
  expect(decisionBox()?.firstElementChild?.textContent).toBe('Decision Box2Open')
  expect([row()?.textContent, row()?.title]).toEqual(['Board', 'Every task once, by whose turn it is'])
  await key('i')
  expect(selected()).toBe('Needs you 2')
  await press('Board')
  expect([holder.querySelector('[data-column="needs"]') !== null, row()?.textContent]).toEqual([true, 'Board'])
  await press('Open')
  expect(selected()).toBe('Needs you 2')
})

test('its tasks are chosen with the same boxes as in the list below, and each of the two is a list by itself', async () => {
  const app = { ...project, id: 'app', name: 'mobile-app' }
  // The list below has only the tasks of one project, and the box what needs the user in every one.
  localStorage.setItem('vecdo.sidebar.view', JSON.stringify({ projects: [app.id] }))
  const { all, box, decisionBox, holder, press } = await open(
    [
      ends('a', 'Footer', 'Merge #12?'),
      ends('b', 'Prices', 'With tax?', { updatedAt: NOW - 2 * HOUR }),
      ends('c', 'Sign-in', 'Which text?', { updatedAt: NOW - 3 * HOUR }, app.id),
      ends('d', 'Letters', 'Which name?', { updatedAt: NOW - 4 * HOUR }),
      taskOf('e', 'Icons', { state: stands('done', { at: NOW - HOUR }) }, null, app.id),
    ],
    { projects: [project, app] },
  )
  const { onMac } = await import('../src/renderer/where.ts')
  const more = onMac ? { metaKey: true } : { ctrlKey: true }
  const list = () => holder.querySelector('nav section[aria-label="Projects"]')
  const rowIn = (within: ParentNode | null, title: string) => {
    const found = all('[data-select]', within).find((one) => one.title.split('\n')[0] === title)
    if (!found) throw new Error(`no row ${title}`)
    return found
  }
  const boxesIn = (within: ParentNode | null) => all('[role="checkbox"]', within)
  const click = async (on: HTMLElement | undefined, keys: MouseEventInit = {}) => {
    const pressed = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...keys })
    await act(async () => void on?.dispatchEvent(pressed))
  }
  /** What is ticked in each of the two, by the name that a screen reader hears. */
  const ticked = () =>
    [decisionBox(), list()].map((within) =>
      boxesIn(within)
        .filter((one) => one.getAttribute('aria-checked') === 'true')
        .map((one) => one.getAttribute('aria-label')?.replace('Select ', '')),
    )
  const bar = () => holder.querySelector('section[aria-label="Selected tasks"]')

  // A box for each, before the row, so that its text stays where it was.
  expect(boxesIn(decisionBox()).map((one) => one.getAttribute('aria-label'))).toEqual(
    ['Footer', 'Prices', 'Sign-in', 'Letters'].map((title) => `Select ${title}`),
  )
  await click(boxesIn(decisionBox())[0])
  await click(rowIn(decisionBox(), 'Sign-in'), { shiftKey: true })
  // All up to there as they stand in the box, and the same task is ticked wherever else it stands.
  expect(ticked()).toEqual([['Footer', 'Prices', 'Sign-in'], ['Sign-in']])
  expect(bar()?.textContent).toContain('3')
  // None of these presses opened a task.
  expect(holder.querySelector('section[aria-label="Message"] [data-chat]')).toBeNull()

  await press('Select all 4', bar() ?? undefined)
  expect(ticked()).toEqual([['Footer', 'Prices', 'Sign-in', 'Letters'], ['Sign-in']])
  // From a press in the list below, "Select all" is about that one.
  await click(rowIn(list(), 'Sign-in'), more)
  await press('Select all 2', bar() ?? undefined)
  expect(ticked()[1]?.toSorted()).toEqual(['Icons', 'Sign-in'])

  // What stands beside a row is for what it was, while some are chosen. A plain press on the row itself chooses too: its
  // chat would come in over the others that are chosen.
  await press('Take Letters out of the Decision Box')
  expect(box()).toEqual({ count: '3', tasks: ['Footer', 'Prices', 'Sign-in'] })
  await click(rowIn(decisionBox(), 'Prices'))
  await settle()
  expect(holder.querySelector('section[aria-label="Message"] [data-chat]')).toBeNull()
  expect(ticked()[0]).toEqual(['Footer', 'Sign-in'])
})

/** The same numbers for the same seed, so that a world that fails can be looked at again. */
function numbers(seed: number) {
  let last = seed + 1
  return (below: number) => {
    last = (last * 48_271) % 2_147_483_647
    return last % below
  }
}

/** Some tasks of any kind that the engine may tell of, also of main chats, archived ones and ones that asked long ago. */
function worldOf(seed: number): Task[] {
  const next = numbers(seed)
  const at = () => NOW - next(14) * DAY - next(20) * HOUR
  /** One that stands so by its pull request. */
  const ofPull = (is: PullIs, state: (name: string) => TaskState): Partial<Chat> => {
    const number = 1 + next(90)
    const pull = { number, url: `https://github.com/me/shop/pull/${number}`, title: 'It', is, at: at() }
    return { state: state(`#${number}`), pulls: [pull] }
  }
  const needsFor = (what: string) => stands('needs', { waitsFor: 'pull', what, at: at() })
  const kinds: (() => Partial<Chat>)[] = [
    () => ({ status: 'waiting', state: stands('needs', { waitsFor: 'answer', at: at() }) }),
    // Somebody looks at what they ask before the user does.
    ...(['bot', 'decider'] as const).map((waitsFor) => () => ({
      ...{ status: 'waiting' as const, state: stands('works', { waitsFor, at: at() }) },
    })),
    () => ofPull('green', (name) => needsFor(`Merge ${name}`)),
    () => ofPull('draft', (name) => needsFor(`${name} is a draft`)),
    () => ofPull('running', () => stands('watches', { waitsFor: 'checks', at: at() })),
    () =>
      ofPull('green', (name) => stands('watches', { waitsFor: 'pull', what: `${name} waits`, rests: true, at: at() })),
    () => ({ state: stands('watches', { waitsFor: 'tasks', rests: true, at: at() }) }),
    () => ({ status: 'interrupted', lined: { since: at(), before: 0, waitsFor: 'turn' } }),
    () => ({ state: asking('Which one?', at(), 1 + next(3)) }),
    () => ({ state: stands('needs', { waitsFor: 'you', detail: 'Sign in', at: at() }) }),
    () => ({ state: stands('needs', { waitsFor: 'step', detail: 'Push', at: at() }) }),
    () => ({ state: stands('problem', { what: 'Failed', at: at() }) }),
    () => ({ status: 'running', state: stands('works', { at: at() }) }),
    ...(['watches', 'done', 'paused', 'stopped', 'new'] as const).map((is) => () => ({
      state: stands(is, { at: at() }),
    })),
    // As an older engine says it, without a state.
    () => ({ status: 'waiting' }),
    () => ({ status: 'interrupted' }),
  ]
  const made = Array.from({ length: next(16) }, (_, n): Task => {
    const more = kinds[next(kinds.length)]?.() ?? {}
    const lead = n > 0 && next(4) === 0 ? `t${next(n)}` : null
    const waitingFor = { decisionId: `d-t${n}`, title: 'Which one?', category: 'question' as const }
    const chat = { updatedAt: more.state?.at ?? at(), ...(more.status === 'waiting' ? { waitingFor } : {}), ...more }
    const { workspace, chat: own } = taskOf(`t${n}`, `Task ${n}`, chat, lead)
    // An agent that waits is stopped before its task is archived.
    const isGone = own.status !== 'waiting' && next(8) === 0
    return { workspace: { ...workspace, archivedAt: isGone ? NOW : null }, chat: own }
  })
  // A main chat stands as what its tasks ask in the middle of their work, whatever it does itself.
  const isAsking = ({ chat }: Task) => chat.status === 'waiting' && stateOf(chat).is === 'needs'
  const asked = new Set(made.filter(isAsking).map(({ workspace }) => workspace.leadChatId))
  const asks = stands('needs', { waitsFor: 'answer', what: 'A question from one of its tasks', at: NOW - HOUR })
  return made.map((task) => (asked.has(task.chat.id) ? { ...task, chat: { ...task.chat, state: asks } } : task))
}

/** What waits in these tasks, as the engine says it: also what somebody looks at first. */
const askedIn = (tasks: readonly Task[]): Decision[] =>
  tasks.flatMap((task) => {
    if (task.chat.status !== 'waiting') return []
    const { waitsFor } = stateOf(task.chat)
    const first = waitsFor === 'decider' ? { deciding: true } : waitsFor === 'bot' ? byBot('looks') : {}
    return [{ ...questionOf(task), ...first }]
  })

/** The lists as the window makes them from what the engine says, before it draws any of them. */
function inWindow(tasks: Task[]) {
  const data: EngineData = { ...NO_DATA, loaded: true, chats: tasks.map(({ chat }) => chat), waiting: askedIn(tasks) }
  const { sidebar, tasks: listed } = listsOf(undefined, whileLookedFirst(data), tasks)
  return { data: sidebar, tasks: listed, box: boxOf(sidebar, listed) }
}

/** The tasks of the column that are in its number: what a problem stopped and what is set aside stands there too, and is not. */
const counted = ({ groups, older }: BoardColumn): string[] => [
  ...groups.filter(({ is }) => !BESIDES.includes(is)).flatMap(({ cards }) => cards.map(({ id }) => id)),
  ...older.filter(({ task, aside }) => !aside && stateOf(task.chat).is !== 'problem').map(({ id }) => id),
]
const allOf = ({ groups, older }: BoardColumn): string[] =>
  [...groups.flatMap(({ cards, older: folded }) => [...cards, ...folded]), ...older].map(({ id }) => id)
/** A step that is set aside for the user in a task, whatever that task does meanwhile. */
const stepIn = ({ workspace, chat }: Task, n: number): BotAside => ({
  ...{ decisionId: `step-${n}`, workspaceId: workspace.id, chatId: chat.id, name: chat.title, project: project.name },
  ...{ category: 'push', title: 'Push to the server?', detail: 'git push', about: null, also: [], consequence: null },
  // One of more than a week ago is folded on the Board, and still one of them.
  ...{ why: null, times: 1, at: NOW - n * 2 * DAY },
})

test('whatever tasks there are, the two have the same ones, and none of these stands anywhere else on the Board', () => {
  let most = 0
  /** Tasks with a step that ask as well, and stand in the box only by their main chat. */
  let under = 0
  for (let seed = 0; seed < 400; seed++) {
    const { tasks, box } = inWindow(worldOf(seed))
    const inBox = box.map(({ task }) => task.workspace.id).toSorted()
    expect(new Set(inBox).size, `one twice in the box, seed ${seed}`).toBe(inBox.length)
    // What is folded away in the box is still in it.
    const { open: shown, older } = foldedBox(box)
    expect(shown.length + older.length, `folded, seed ${seed}`).toBe(box.length)

    const having = tasks.filter((_, n) => (seed + n) % 3 === 0)
    const aside = having.map(stepIn)
    const board = boardOf({ tasks, box, aside })
    const [needs, ...others] = board.columns as [BoardColumn, ...BoardColumn[]]
    expect([needs.count, board.needs], `the numbers, seed ${seed}`).toEqual([box.length, box.length])
    const [steps, own] = [counted(needs), allOf(needs)].map((ids) => ids.filter((id) => id.startsWith('step-')))
    expect(steps, `a step in the number, seed ${seed}`).toEqual([])
    // What stands beside the number of the box is what the Board has below its own.
    expect(asideMeanwhile({ board: { aside } } as unknown as VecdoBot, box), `aside, seed ${seed}`).toBe(own?.length)
    under += having.filter(({ workspace, chat }) => chat.status === 'waiting' && !inBox.includes(workspace.id)).length
    expect(counted(needs).toSorted(), `the tasks, seed ${seed}`).toEqual(inBox)
    const elsewhere = new Set([...others.flatMap(allOf), ...allOf(needs).filter((id) => !counted(needs).includes(id))])
    expect(
      inBox.filter((id) => elsewhere.has(id)),
      `elsewhere too, seed ${seed}`,
    ).toEqual([])

    // What a filter leaves out is told beside the column, so that the two never differ without a word.
    const some = boardOf({ tasks, box, isShown: ({ workspace }) => Number(workspace.id.slice(3)) % 2 === 0 })
    const [left] = some.columns as [BoardColumn]
    expect(left.count + some.beyond.length, `with a filter, seed ${seed}`).toBe(box.length)
    most = Math.max(most, box.length)
  }
  // It proves nothing where nothing needs anybody.
  expect(most).toBeGreaterThan(6)
  expect(under).toBeGreaterThan(10)
})

/** Which heading of the sidebar, where its tasks are sorted by how they stand, has those of which column of the Board. */
const COLUMN_OF: Record<string, ColumnIs> = {
  ...{ works: 'works', next: 'works', watches: 'watches', rests: 'holds', done: 'done' },
}

test('whatever tasks there are, each stands in one column, every number is how many stand there, and the sidebar has the same ones', () => {
  /** How many were seen in each column, and how many only their main chat has. */
  const seen = new Map<string, number>()
  const sees = (what: string, more: number) => seen.set(what, (seen.get(what) ?? 0) + more)
  for (let seed = 0; seed < 400; seed++) {
    const { data, tasks, box } = inWindow(worldOf(seed))
    const there = tasks.filter(({ workspace }) => workspace.archivedAt === null)
    const board = boardOf({ tasks, box, aside: there.filter((_, n) => (seed + n) % 3 === 0).map(stepIn) })
    const says = `seed ${seed}`

    /** Where each task stands: not what is set aside in one that goes on meanwhile, which stands by itself. */
    const places = new Map<string, ColumnIs[]>()
    for (const column of board.columns) {
      const ids = allOf(column).filter((id) => !id.startsWith('step-'))
      for (const id of ids) places.set(id, [...(places.get(id) ?? []), column.is])
      sees(column.is, ids.length)
      // Its number is how many its rows are, and those that it leaves out have a number of their own.
      const beside = column.groups.filter(({ is }) => BESIDES.includes(is))
      const rows = beside.reduce((sum, group) => sum + (numberOf(group) ?? 0), column.count)
      expect(rows, `the number of ${column.name}, ${says}`).toBe(allOf(column).length)
      for (const group of column.groups)
        expect(numberOf(group) ?? 1, `the number of ${group.name}, ${says}`).toBe(
          group.cards.length + group.older.length,
        )
    }
    expect(
      [...places].filter(([, all]) => all.length > 1),
      `in two places, ${says}`,
    ).toEqual([])
    for (const task of there) {
      if (places.has(task.workspace.id)) continue
      // What one of the tasks of a main chat asks stands there by that, and nowhere else.
      sees('asked by its main chat', 1)
      const main = leadOf(task, data.chats)
      expect([task.chat.status, main !== null && places.get(main)], `${task.chat.title}, ${says}`).toEqual([
        ...['waiting', ['needs']],
      ])
    }
    expect(
      [...places.keys()].filter((id) => !there.some(({ workspace }) => workspace.id === id)),
      says,
    ).toEqual([])

    // The sidebar has the same tasks under the same names, and those that need the user only in the box above.
    const problems = board.columns.flatMap(({ groups }) => groups).filter(({ is }) => is === 'problem')
    const inColumn = (is: ColumnIs) =>
      [...places]
        .filter(([, [place]]) => place === is)
        .map(([id]) => id)
        .toSorted()
    const bySidebar = new Map<string, string[]>()
    for (const { key, tasks: own } of taskGroups(there, { ...DEFAULT_VIEW, group: 'status' })) {
      const where = COLUMN_OF[key] ?? key
      bySidebar.set(where, [...(bySidebar.get(where) ?? []), ...own.map(({ workspace }) => workspace.id)])
    }
    for (const is of ['works', 'watches', 'holds', 'done'] as const)
      expect(bySidebar.get(is)?.toSorted() ?? [], `${is} in the sidebar, ${says}`).toEqual(inColumn(is))
    expect(bySidebar.get('problem')?.toSorted() ?? [], `stopped by a problem, ${says}`).toEqual(
      problems.flatMap(({ cards, older }) => [...cards, ...older].map(({ id }) => id)).toSorted(),
    )
    expect(bySidebar.has('asks'), `what needs the user in the list below the box, ${says}`).toBe(false)

    // And the mark of each says the same as its place, wherever that mark stands.
    for (const { workspace, chat } of there) {
      const [place] = places.get(workspace.id) ?? []
      const [state, tone] = [stateOf(chat), toneOfMark(markOf(chat))]
      const isNeed = tone === 'waiting' || tone === 'failed'
      if (place === 'needs' && !isNeed)
        expect(
          box.map(({ task }) => task.workspace.id),
          says,
        ).toContain(workspace.id)
      else if (place) expect(isNeed, `the mark of ${chat.title}, ${says}`).toBe(place === 'needs')
      expect(place === 'holds', `on hold, ${chat.title}, ${says}`).toBe(place !== 'needs' && isOnHold(state))
      expect(place === 'works', `at work, ${chat.title}, ${says}`).toBe(place !== 'needs' && state.is === 'works')
    }
  }
  // It proves nothing of what was never there.
  for (const is of ['needs', 'works', 'watches', 'holds', 'done', 'asked by its main chat'])
    expect(seen.get(is) ?? 0, is).toBeGreaterThan(40)
})

/** The same where the user hid every third one, at some time, and knew of half of these that they needed them. */
const partlyHidden = (seed: number): Task[] =>
  worldOf(seed).map((task, n): Task => {
    if ((seed + n) % 3 > 0) return task
    const hidden = { hiddenAt: NOW - ((seed * 5 + n) % 14) * DAY, hiddenNeeds: (seed + n) % 2 === 0 }
    return { ...task, workspace: { ...task.workspace, ...hidden } }
  })

test('what the user hid is in neither, until something new in it needs them, and then in both', () => {
  /** Tasks that would need them and are out of sight, and those that came back by themselves. */
  let [away, back] = [0, 0]
  for (let seed = 0; seed < 400; seed++) {
    // As the window does it: the sidebar goes by all tasks, the Board by those in sight.
    const { data, tasks, box } = inWindow(partlyHidden(seed))
    const aside = tasks.filter((_, n) => (seed + n) % 2 === 0).map(stepIn)
    const { tasks: seen } = seenOf(tasks, [])
    const board = boardOf({ tasks: seen, box: boxOf(data, seen), aside })
    const [needs] = board.columns as [BoardColumn]
    const inBox = box.map(({ task }) => task.workspace.id).toSorted()
    expect(counted(needs).toSorted(), `the tasks, seed ${seed}`).toEqual(inBox)
    expect(needs.count, `the number, seed ${seed}`).toBe(box.length)
    expect(box.filter(({ task }) => isAway(task)).length, `one out of sight, seed ${seed}`).toBe(0)
    const gone = new Set(tasks.filter(isAway).map(({ workspace }) => workspace.id))
    const beside = asideMeanwhile({ board: { aside } } as unknown as VecdoBot, box, gone)
    expect(beside, `aside, seed ${seed}`).toBe(allOf(needs).filter((id) => id.startsWith('step-')).length)
    away += boxOf(data, tasks, true).length - box.length
    back += box.filter(({ task }) => task.workspace.hiddenAt).length
  }
  expect(away).toBeGreaterThan(20)
  expect(back).toBeGreaterThan(20)
})

test('no task is lost in the sidebar: it is in the Decision Box or in the list, also one that waited when the user hid it', () => {
  const groups = ['project', 'date', 'status', 'none'] as const
  const shows = [[], ['hidden'], ['shown'], ['hidden', 'shown']]
  /** Those that only the filter of the hidden finds, although their agents wait for the user. */
  let found = 0
  for (let seed = 0; seed < 400; seed++) {
    const {
      data: { chats },
      tasks: all,
      box,
    } = inWindow(partlyHidden(seed))
    const inBox = new Set(box.map(({ task }) => task.workspace.id))
    // What a task of a main chat waits for stands there under the name of that.
    const isInBox = (task: Task) =>
      inBox.has(task.workspace.id) ||
      (task.chat.status === 'waiting' && !isAway(task) && inBox.has(leadOf(task, chats) ?? ''))
    const there = all.filter(({ workspace }) => workspace.archivedAt === null)
    for (const group of groups)
      for (const chosen of shows) {
        const { tasks, visibility } = seenOf(there, chosen)
        const view: SidebarView = { ...DEFAULT_VIEW, group, visibility }
        const mine = filteredTasks(tasks, view)
        const listed =
          group === 'project'
            ? sidebarProjects([project], mine, view, chats).flatMap(({ tasks: own, members }) =>
                own.flatMap((task) => [task, ...(members.get(task.workspace.id) ?? []).map((member) => member.task)]),
              )
            : taskGroups(mine, view).flatMap(({ tasks: own }) => own)
        const says = `${group}, ${chosen.join(' and ') || 'as always'}, seed ${seed}`
        const isListed = new Set(listed)
        expect(isListed.size, `one twice, ${says}`).toBe(listed.length)
        expect(
          mine.filter((task) => !isListed.has(task) && !isInBox(task)).map(({ chat }) => chat.title),
          `lost, ${says}`,
        ).toEqual([])
        // What the filter leaves out is counted under the list, but for what needs them and is in the box all the same.
        const out = tasks.filter((task) => !isListed.has(task) && !(stateOf(task.chat).is === 'needs' && isInBox(task)))
        expect(filteredOut(tasks, listed), `counted, ${says}`).toEqual(
          new Set(out.map(({ workspace }) => workspace.id)),
        )
        if (group === 'status') found += listed.filter(({ chat }) => chat.status === 'waiting').length
      }
  }
  expect(found).toBeGreaterThan(20)
})
