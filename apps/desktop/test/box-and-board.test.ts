// @vitest-environment jsdom
import { type BotAside, type Chat, type Decision, stateOf, type VecdoBot } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test } from 'vitest'
import { BESIDES, type BoardColumn, boardOf, DEFAULT_BOARD } from '../src/renderer/board/plan.ts'
import { setBoardView } from '../src/renderer/board/view.ts'
import { asideMeanwhile } from '../src/renderer/bot/plan.ts'
import { boxOf, foldedBox } from '../src/renderer/shell/lead.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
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
      .filter((group) => !/their tasks go on|Stopped by a problem/.test(group.getAttribute('aria-label') ?? ''))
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

  // And on the page that "Open" shows, which has the same list once more, with room for its words.
  await press('Open')
  const page = all('main section[aria-label="Needs you"] [class*="whatNeeds"]').map((one) => one.textContent)
  expect(page).toEqual(['Colours', 'Letters'])
  await press('Put away what Letters asks')
  expect(dropped()).toHaveLength(3)
  expect(box()).toEqual({ count: '1', tasks: ['Colours'] })
  await press('Board')
  expect(onBoard()).toEqual({ count: '1', tasks: ['Colours'] })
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
  expect(all('nav [class*="taskLine"] button[title]').map(({ title }) => title.split('\n')[0])).toEqual(['Sign-in'])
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
  const kinds: (() => Partial<Chat>)[] = [
    () => ({ status: 'waiting', state: stands('needs', { waitsFor: 'answer', at: at() }) }),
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
  return Array.from({ length: next(16) }, (_, n): Task => {
    const more = kinds[next(kinds.length)]?.() ?? {}
    const lead = n > 0 && next(4) === 0 ? `t${next(n)}` : null
    const waitingFor = { decisionId: `d-t${n}`, title: 'Which one?', category: 'question' as const }
    const chat = { updatedAt: more.state?.at ?? at(), ...(more.status === 'waiting' ? { waitingFor } : {}), ...more }
    const { workspace, chat: made } = taskOf(`t${n}`, `Task ${n}`, chat, lead)
    // An agent that waits is stopped before its task is archived.
    const isGone = made.status !== 'waiting' && next(8) === 0
    return { workspace: { ...workspace, archivedAt: isGone ? NOW : null }, chat: made }
  })
}

/** The tasks of the column that are in its number: what a problem stopped and what is set aside stands there too, and is not. */
const counted = ({ groups, older }: BoardColumn): string[] => [
  ...groups.filter(({ is }) => !BESIDES.includes(is)).flatMap(({ cards }) => cards.map(({ id }) => id)),
  ...older.filter(({ task, aside }) => !aside && stateOf(task.chat).is !== 'problem').map(({ id }) => id),
]
const allOf = ({ groups, older }: BoardColumn): string[] =>
  [...groups.flatMap(({ cards }) => cards), ...older].map(({ id }) => id)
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
    const tasks = worldOf(seed)
    const chats = tasks.map(({ chat }) => chat)
    const waiting = tasks.filter(({ chat }) => chat.status === 'waiting').map(questionOf)
    const box = boxOf({ chats, waiting, bot: null }, tasks)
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
  expect(under).toBeGreaterThan(20)
})
