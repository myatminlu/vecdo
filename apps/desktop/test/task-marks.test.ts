// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Chat, Project, TaskState, Workspace } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import type { BotSide } from '../src/renderer/bot/plan.ts'
import { leftLine, type MarkIs, markOf, NAME_OF_MARK, notesOf, standsWords } from '../src/renderer/parts/task-marks.ts'
import { boxOf } from '../src/renderer/shell/lead.ts'
import { DEFAULT_VIEW, type Task, taskGroups } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { asking, stands, stood } from './states.ts'

// How a task stands, shown by a mark and its colour alone, as the owner chose on 2026-12-30, with what is left of it in a few
// words under its title: in the sidebar, in the Decision Box and on its page. What the engine says of tasks is in
// apps/engine/test/task-states.test.ts, and that the app follows it in done-and-left.test.ts.

const load = async () => ({
  ...(await import('../src/renderer/parts/TaskMark.tsx')),
  ...(await import('../src/renderer/shell/Sidebar.tsx')),
  ...(await import('../src/renderer/decisions/DecisionsPage.tsx')),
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
  HTMLElement.prototype.scrollIntoView ??= () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

async function draw(what: ReactNode): Promise<HTMLElement> {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return holder
}
const press = (element: Element | null | undefined) => act(async () => (element as HTMLElement).click())

const DAY = 24 * 60 * 60_000
const shop: Project = {
  ...{ id: 'shop', name: 'ဆိုင်', path: '/shop', git: true, branch: 'main', createdAt: 0, usedAt: 1, hiddenAt: null },
  ...{ repositories: [], access: 'guarded', computer: false },
}
function task(title: string, state: TaskState | undefined, fields: Partial<Chat> = {}): Task {
  const workspace: Workspace = {
    ...{ id: `w-${title}`, projectId: 'shop', name: title, branch: 'b', path: '/t', base: null, copy: false },
    ...{ repositories: [], leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: `c-${title}`, workspaceId: workspace.id, title, createdAt: 0, lastTurn: null, lastSeq: 8, readSeq: 8 },
    ...{ status: 'finished', waitingFor: null, updatedAt: state?.at ?? 0, context: null, continues: null },
    ...(state ? { state } : {}),
    ...fields,
  }
  return { workspace, chat }
}

const MARKS: MarkIs[] = [
  ...(['works', 'looks', 'next', 'needs', 'asks', 'later', 'watches', 'rests'] as const),
  ...(['problem', 'paused', 'stopped', 'done', 'marked'] as const),
]

test('each mark has a shape of its own and no word on it, and says what it is to the pointer and a screen reader', async () => {
  const shapes = new Set<string>()
  for (const is of MARKS) {
    const drawn = createElement(app.TaskMark, { is, colour: 'teal' })
    const mark = (await draw(drawn)).querySelector('[role="img"]')
    expect([mark?.getAttribute('aria-label'), mark?.getAttribute('title')]).toEqual([
      NAME_OF_MARK[is],
      NAME_OF_MARK[is],
    ])
    expect(mark?.textContent).toBe('')
    // What is drawn in it, without its name and its colours: nobody has to tell two apart by a colour alone.
    const inside = renderToStaticMarkup(drawn).replace(/^<span[^>]*>/, '')
    shapes.add(inside.replace(/(?:background(?:-color)?|color):[^;"]*|(?:fill|stroke)="[^"]*"/g, ''))
  }
  expect(shapes.size).toBe(MARKS.length)
  // Also those that show nothing, like of a task that has not begun, have a name of their own.
  expect(new Set(Object.values(NAME_OF_MARK)).size).toBe(MARKS.length + 1)
})

test('what is left of a task is one line under its title, and nothing where its mark says all', () => {
  const now = new Date(2026, 11, 30, 11).getTime()
  const line = (state: TaskState, status: Chat['status'] = 'finished') => leftLine(stood(status, { state }), now)
  // The question itself, in plain words and without its address, and how many more there are.
  const merge = asking('**PR** သေးသေး ဖွင့်မလား? https://github.com/x/y/pull/3', 1, 3)
  expect(line(merge)).toEqual({ text: 'PR သေးသေး ဖွင့်မလား?', more: 2 })
  const checks = stands('watches', { waitsFor: 'checks', what: 'Checks run on #12' })
  expect(line(checks)).toEqual({ text: 'Checks run on #12', more: 0 })
  const until = new Date(2026, 11, 30, 15, 1).getTime()
  const limit = stands('watches', { waitsFor: 'limit', what: 'At its limit', until })
  expect(line(limit, 'failed')?.text).toBe('Goes on at 3:01 pm · At its limit')
  expect(line(stands('problem', { detail: 'The build broke' }), 'failed')?.text).toBe('The build broke')
  for (const is of ['works', 'done', 'paused', 'stopped', 'new'] as const) expect(line(stands(is))).toBeNull()

  // Where no line has the room for it, like beside a task of a main chat, its mark says it.
  expect(standsWords(stood('finished', { state: merge }))).toBe('Needs you: PR သေးသေး ဖွင့်မလား? +2')
  expect(standsWords(stood('finished', { state: checks }))).toBe('Watching: Checks run on #12')
  expect(standsWords(stood('finished', { state: stands('done', { what: '#12 was merged' }) }))).toBe(
    'Done: #12 was merged',
  )
  expect(standsWords(stood('running'))).toBe('Working')
  // Nothing moves of a task whose agent does not work now: what waits for its turn, or for what Vecdo Bot says.
  const looks = stands('works', { waitsFor: 'bot', what: 'Vecdo Bot looks at what it asks', detail: 'Which green?' })
  const lined = { since: 1, before: 0, waitsFor: 'turn' as const }
  expect([markOf(stood('waiting', { state: looks })), markOf(stood('running', { lined }))]).toEqual(['looks', 'next'])
  expect(standsWords(stood('waiting', { state: looks }))).toBe('Vecdo Bot looks at what it asks')
  // Only what holds an agent up is a dot: a question at the end of an answer is a ring, and so is a step that waits.
  expect([markOf(stood('waiting')), markOf(stood('finished', { state: merge }))]).toEqual(['needs', 'asks'])
  expect(markOf(stood('finished', { state: stands('needs', { waitsFor: 'step' }) }))).toBe('asks')
  expect(markOf(stood('failed', { state: stands('needs', { waitsFor: 'you' }) }))).toBe('needs')
  // One that goes on by itself where nobody answers has another mark, and says when.
  const at = new Date(2026, 11, 30, 11, 12).getTime()
  const goes = (...asks: number[]) => stood('finished', { state: { ...merge, goesOn: { at, turnId: 't', asks } } })
  const later = goes(1, 2, 3)
  expect([markOf(later), leftLine(later, now)]).toEqual(['later', { text: 'PR သေးသေး ဖွင့်မလား?', more: 2 }])
  expect(standsWords(later, now)).toBe('Needs you, or goes on at 11:12 am: PR သေးသေး ဖွင့်မလား? +2')
  expect(standsWords(later, at)).toBe('Needs you, or goes on by itself: PR သေးသေး ဖွင့်မလား? +2')
  // Where something of it waits for them, a clock would say that nobody is needed. What goes on is only said.
  const [part, more] = [goes(1), goes(1, 2)]
  expect([markOf(part), markOf(more)]).toEqual(['asks', 'asks'])
  expect(standsWords(part, now)).toBe('Needs you: PR သေးသေး ဖွင့်မလား? +2 · 1 of 3 goes on at 11:12 am')
  expect(standsWords(more, now)).toBe('Needs you: PR သေးသေး ဖွင့်မလား? +2 · 2 of 3 go on at 11:12 am')
  expect(standsWords(part, at)).toBe('Needs you: PR သေးသေး ဖွင့်မလား? +2')
})

/** A sidebar with these tasks. `led`: those that Vecdo Bot leads. */
async function sidebar(tasks: Task[], { led = [] as string[] } = {}) {
  const [putAway, route] = [vi.fn(), vi.fn()]
  const bot: BotSide = {
    ...{ look: 'quiet', asks: 0, aside: 0, words: '', unread: false, everything: null, hides: null },
    led: led.map((title) => `w-${title}`),
  }
  const nothing = () => {}
  const holder = await draw(
    createElement(app.Sidebar, {
      data: { ...NO_DATA, projects: [shop], chats: tasks.map(({ chat }) => chat), bot },
      ...{
        tasks,
        route: { kind: 'new', projectId: null },
        macOS: true,
        onRoute: route,
        onOpenBeside: () => {},
        onPutAway: putAway,
      },
      ...{ onAddProject: nothing, onSearch: nothing, onKeepIdea: nothing, onHide: nothing, onShowProject: nothing },
      ...{ taskActions: () => [], projectActions: () => [] },
    }),
  )
  const box = holder.querySelector('[aria-label="Decision Box"]') as HTMLElement
  const inBox = () =>
    [...box.querySelectorAll('[class*="boxItem"]')].map((row) => [
      row.querySelector('[class*="boxTask"]')?.textContent,
      row.querySelector('[class*="boxText"]')?.lastElementChild?.textContent,
      row.querySelector('[role="img"]')?.getAttribute('aria-label'),
    ])
  /** A row of the list below the box. */
  const row = (title: string) =>
    [...holder.querySelectorAll<HTMLElement>('[class*="taskLine"]')].find(
      (one) => one.querySelector('[class*="taskTitle"]')?.textContent === title,
    )
  return { holder, box, inBox, row, putAway, route }
}

test('the Decision Box has all that need the user, also of those that Vecdo Bot leads, and its number is how many', async () => {
  const now = Date.now()
  const waits = { decisionId: 'd', title: 'Delete the old table?', category: 'data' as const }
  const tasks = [
    task('Colours', asking('Which green?', now - 60_000, 2)),
    task('Shop', asking('Merge #12?', now - 120_000)),
    task('Import', undefined, { status: 'waiting', waitingFor: waits, updatedAt: now - 180_000 }),
    task('Release', stands('watches', { waitsFor: 'checks', what: 'Checks run on #12', at: now })),
  ]
  const { box, inBox, row, putAway } = await sidebar(tasks, { led: ['Shop'] })
  expect(box.querySelector('[class*="boxCount"]')?.textContent).toBe('3')
  expect(box.querySelector('[class*="boxCount"]')?.getAttribute('title')).toBe('3 tasks need you')
  expect(inBox()).toEqual([
    ['Import', 'Delete the old table?', 'Needs you now'],
    ['Colours', 'Which green?+1', 'Needs you'],
    ['Shop', 'Merge #12?', 'Needs you'],
  ])
  // A question at the end of an answer can be put away, by the answer that asked it. What holds an agent up can not.
  const buttons = [...box.querySelectorAll('[aria-label^="Take "]')]
  expect(buttons.map((one) => one.getAttribute('aria-label'))).toEqual([
    'Take Colours out of the Decision Box',
    'Take Shop out of the Decision Box',
  ])
  await press(buttons[1])
  expect(putAway).toHaveBeenCalledExactlyOnceWith('c-Shop', now - 120_000)

  // Under its project only what holds an agent up is missing. The others say there too what is left of them.
  expect(row('Import')).toBeUndefined()
  const words = (title: string) => {
    const one = row(title)
    return [
      one?.querySelector('[class*="leftLine"]')?.textContent ?? null,
      one?.querySelector('[role="img"]')?.getAttribute('aria-label'),
    ]
  }
  expect(words('Colours')).toEqual(['Which green?+1', 'Needs you'])
  expect(words('Release')).toEqual(['Checks run on #12', 'Watching'])
  expect(row('Release')?.querySelector('button')?.title).toBe('Release\nWatching: Checks run on #12')
})

test('what asked something more than a week ago is folded in the Decision Box, is counted, and opens with a press', async () => {
  const now = Date.now()
  const asks = (title: string, days: number) => task(title, asking(`${title}?`, now - days * DAY - 60_000))
  const { box, inBox } = await sidebar([asks('Mon', 0), asks('Tue', 1), asks('Old', 9), asks('Older', 40)])
  const names = () => inBox().map(([title]) => title)
  expect(box.querySelector('[class*="boxCount"]')?.textContent).toBe('4')
  expect(names()).toEqual(['Mon', 'Tue'])
  const button = box.querySelector('[aria-expanded]')
  expect([button?.textContent, button?.getAttribute('aria-expanded'), button?.tagName]).toEqual([
    '2 older',
    'false',
    'BUTTON',
  ])
  await press(button)
  expect(button?.getAttribute('aria-expanded')).toBe('true')
  expect(names()).toEqual(['Mon', 'Tue', 'Old', 'Older'])
  await press(button)
  expect(names()).toEqual(['Mon', 'Tue'])
})

test('what an answer only mentions is a small mark on a task that is done, never a line and never in the Decision Box', async () => {
  const tasks = [
    task('Footer', stands('done', { notes: 3 })),
    task('Header', stands('done', { notes: 1 })),
    task('Plain', stands('done')),
    task('Asks', { ...asking('Which?', 1), notes: 2 }),
  ]
  const { inBox, row } = await sidebar(tasks)
  expect(inBox().map(([title]) => title)).toEqual(['Asks'])
  const notes = (title: string) => row(title)?.querySelector('[aria-label*="last answer"]')?.getAttribute('aria-label')
  expect(['Footer', 'Header', 'Plain', 'Asks'].map(notes)).toEqual([
    ...['3 notes in its last answer', '1 note in its last answer', undefined, undefined],
  ])
  expect(row('Footer')?.querySelector('[class*="leftLine"]')).toBeNull()
  // Where the mark says all, the pointer that rests on the row reads it in words too.
  expect(row('Footer')?.querySelector('button')?.title).toBe('Footer\nDone')
  expect(tasks.map(({ chat }) => notesOf(chat))).toEqual([3, 1, 0, 0])
})

test('by how they stand, each way has its heading, what went wrong first, and what needs the user is only in the box', () => {
  const lined = { since: 1, before: 0, waitsFor: 'turn' as const }
  const tasks = [
    task('works', undefined, { status: 'running' }),
    task('next', undefined, { status: 'interrupted', lined }),
    task('asks', asking('Which?')),
    task('step', stands('needs', { waitsFor: 'step', detail: 'Publish the page' })),
    task('waits', undefined, { status: 'waiting' }),
    task('watches', stands('watches', { waitsFor: 'pull', what: '#12 waits for its review' })),
    task('rests', stands('watches', { waitsFor: 'tasks', what: 'Of its 3 tasks, 1 needs you', rests: true })),
    // Its turn ended well, and its checks failed on GitHub: that is not done.
    task('red', stands('problem', { what: 'Checks failed on #12' })),
    task('failed', undefined, { status: 'failed' }),
    task('paused', undefined, { status: 'paused' }),
    task('stopped', undefined, { status: 'stopped' }),
    task('done', stands('done')),
    task('new', undefined, { status: 'new' }),
  ]
  const groups = taskGroups(tasks, { ...DEFAULT_VIEW, group: 'status', sort: 'name' })
  expect(groups.map(({ name, tasks: own }) => [name, own.map(({ chat }) => chat.title)])).toEqual([
    ['Stopped by a problem', ['failed', 'red']],
    ['Working', ['works']],
    ['Goes on soon', ['next']],
    ['Watching', ['watches']],
    // Nothing brings these on by itself: they have one heading, as they have one column on the Board.
    ['On hold', ['new', 'paused', 'rests', 'stopped']],
    ['Done', ['done']],
  ])
  const data = { ...NO_DATA, chats: tasks.map(({ chat }) => chat), bot: null }
  expect(boxOf(data, tasks).map(({ task: { chat } }) => chat.title)).toEqual(['waits', 'asks', 'step'])
})

test('the page of the Decision Box opens with what needs the user, each with its project, and puts one away', async () => {
  const now = Date.now()
  const tasks = [
    ...['Mon', 'Tue', 'Wed'].map((title) => task(title, asking(`${title}?`, now - 60_000, 2))),
    task('Old', asking('Old?', now - 30 * DAY)),
    task('Step', stands('needs', { waitsFor: 'step', detail: 'Publish the page', at: now - 30_000 })),
  ]
  const data: EngineData = {
    ...{ ...NO_DATA, projects: [shop], loaded: true, workspaces: tasks.map(({ workspace }) => workspace) },
    chats: tasks.map(({ chat }) => chat),
  }
  const client = {
    ...{ onTerminal: () => {}, onDecision: () => () => {} },
    // Its chats are not read here: what stands on the page of each is in needs-you-page.test.ts.
    ...{ request: async () => [], part: async () => null, watch: async () => {}, unwatch: async () => {} },
  } as unknown as EngineClient
  const [putAway, opened] = [vi.fn(), vi.fn()]
  const page = (some: Task[]) =>
    draw(
      createElement(app.DecisionsPage, {
        ...{ state: new EngineState(client), data, onOpen: opened, onPutAway: putAway },
        box: boxOf({ ...data, bot: null }, some),
      }),
    )
  const holder = await page(tasks)
  const selected = () => holder.querySelector('[role="tab"][aria-selected="true"]')?.textContent
  expect(selected()).toBe('Needs you 5')
  const rows = [...holder.querySelectorAll('section[data-needs]')]
  // All of them, also the one that the sidebar folds.
  expect(rows.map((row) => row.querySelector('h3')?.textContent)).toEqual(['Step', 'Mon', 'Tue', 'Wed', 'Old'])
  expect(rows[1]?.textContent).toContain('Mon? +1')
  expect(rows[1]?.textContent).toContain('ဆိုင်')
  await press(rows[1]?.querySelector('h3 button'))
  expect(opened).toHaveBeenCalledExactlyOnceWith('w-Mon')
  // A step is let or dropped where it stands, so it cannot be put away here.
  expect(rows.map((row) => !!row.querySelector('[aria-label^="Put away"]'))).toEqual([false, true, true, true, true])
  await press(rows[4]?.querySelector('[aria-label="Put away what Old asks"]'))
  expect(putAway).toHaveBeenCalledExactlyOnceWith('c-Old', now - 30 * DAY)
  // Without a list of what is set aside, only the chat has more.
  expect(rows[0]?.textContent).toContain('Publish the page')
  await press([...(rows[0]?.querySelectorAll('button') ?? [])].find((one) => one.textContent === 'Open its chat'))
  expect(opened).toHaveBeenLastCalledWith('w-Step')

  // With nothing that needs them it opens as before.
  const empty = await page([])
  expect(empty.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Decided 0')
  await press(empty.querySelector('[role="tab"]'))
  expect(empty.textContent).toContain('Nothing needs you.')
})
