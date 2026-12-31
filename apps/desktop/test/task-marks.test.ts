// @vitest-environment jsdom
import type { Chat, Project, TaskState, Workspace } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, expect, test } from 'vitest'
import type { BotSide } from '../src/renderer/bot/plan.ts'
import { leftLine, type MarkIs, markOf, NAME_OF_MARK, notesOf, standsWords } from '../src/renderer/parts/task-marks.ts'
import { boxOf } from '../src/renderer/shell/lead.ts'
import { DEFAULT_VIEW, type Task, taskGroups } from '../src/renderer/shell/plan.ts'
import { NO_DATA } from '../src/renderer/state/engine-state.ts'
import { asking, stands, stood } from './states.ts'

// How a task stands, shown by a mark and its colour alone, as the owner chose on 2026-12-30, with what is left of it in a few
// words under its title, in the sidebar. The Board is in board.test.ts. What the engine says of tasks is in
// apps/engine/test/task-states.test.ts, and that the app follows it in done-and-left.test.ts.

const load = async () => ({
  ...(await import('../src/renderer/parts/TaskMark.tsx')),
  ...(await import('../src/renderer/shell/Sidebar.tsx')),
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

const MARKS: MarkIs[] = ['works', 'next', 'needs', 'asks', 'watches', 'problem', 'paused', 'stopped', 'done']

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
  // Only what holds an agent up is a dot: a question at the end of an answer is a ring, and so is a step that waits.
  expect([markOf(stood('waiting')), markOf(stood('finished', { state: merge }))]).toEqual(['needs', 'asks'])
  expect(markOf(stood('finished', { state: stands('needs', { waitsFor: 'step' }) }))).toBe('asks')
  expect(markOf(stood('failed', { state: stands('needs', { waitsFor: 'you' }) }))).toBe('needs')
})

/** A sidebar with these tasks. `led`: those that Vecdo Bot leads. */
async function sidebar(tasks: Task[], { led = [] as string[] } = {}) {
  const bot: BotSide = {
    ...{ look: 'quiet', asks: 0, aside: 0, words: '', unread: false, everything: null, hides: null },
    led: led.map((title) => `w-${title}`),
  }
  const nothing = () => {}
  const holder = await draw(
    createElement(app.Sidebar, {
      data: { ...NO_DATA, projects: [shop], chats: tasks.map(({ chat }) => chat), bot },
      ...{ tasks, route: { kind: 'new', projectId: null }, macOS: true, onRoute: nothing },
      ...{ onAddProject: nothing, onSearch: nothing, onKeepIdea: nothing, onHide: nothing, onShowProject: nothing },
      ...{ taskActions: () => [], projectActions: () => [] },
    }),
  )
  /** The row of the Board, with how many need the user. */
  const board = [...holder.querySelectorAll('button')].find(({ textContent }) => textContent?.startsWith('Board'))
  const row = (title: string) =>
    [...holder.querySelectorAll<HTMLElement>('[class*="taskLine"]')].find(
      (one) => one.querySelector('[class*="taskTitle"]')?.textContent === title,
    )
  /** What is left of a task, under its title, and what its mark is called. */
  const says = (title: string) => [
    row(title)?.querySelector('[class*="leftLine"]')?.textContent ?? null,
    row(title)?.querySelector('[role="img"]')?.getAttribute('aria-label'),
  ]
  return { board, row, says }
}

test('all that need the user are in the number beside "Board", and each says in the list what it needs', async () => {
  const now = Date.now()
  const waits = { decisionId: 'd', title: 'Delete the old table?', category: 'data' as const }
  const tasks = [
    task('Colours', asking('Which green?', now - 60_000, 2)),
    task('Shop', asking('Merge #12?', now - 120_000)),
    task('Import', undefined, { status: 'waiting', waitingFor: waits, updatedAt: now - 180_000 }),
    task('Release', stands('watches', { waitsFor: 'checks', what: 'Checks run on #12', at: now })),
  ]
  const { board, row, says } = await sidebar(tasks, { led: ['Shop'] })
  expect([board?.textContent, board?.title]).toEqual(['Board3', '3 tasks need you'])
  expect(['Import', 'Colours', 'Shop', 'Release'].map(says)).toEqual([
    ['Delete the old table?', 'Needs you now'],
    ['Which green?+1', 'Needs you'],
    ['Merge #12?', 'Needs you'],
    ['Checks run on #12', 'Watching'],
  ])
  // The pointer that rests on the row reads its whole name and the same words.
  expect(row('Release')?.querySelector('button')?.title).toBe('Release\nWatching: Checks run on #12')
  // With nothing that needs them there is no number to look at.
  const quiet = await sidebar(tasks.slice(3))
  expect([quiet.board?.textContent, quiet.board?.title]).toEqual(['Board', 'Nothing needs you now'])
})

test('what an answer only mentions is a small mark on a task that is done, never a line and never counted', async () => {
  const tasks = [
    task('Footer', stands('done', { notes: 3 })),
    task('Header', stands('done', { notes: 1 })),
    task('Plain', stands('done')),
    task('Asks', { ...asking('Which?', 1), notes: 2 }),
  ]
  const { board, row } = await sidebar(tasks)
  expect(board?.textContent).toBe('Board1')
  const notes = (title: string) => row(title)?.querySelector('[aria-label*="last answer"]')?.getAttribute('aria-label')
  expect(['Footer', 'Header', 'Plain', 'Asks'].map(notes)).toEqual([
    ...['3 notes in its last answer', '1 note in its last answer', undefined, undefined],
  ])
  expect(row('Footer')?.querySelector('[class*="leftLine"]')).toBeNull()
  // Where the mark says all, the pointer that rests on the row reads it in words too.
  expect(row('Footer')?.querySelector('button')?.title).toBe('Footer\nDone')
  expect(tasks.map(({ chat }) => notesOf(chat))).toEqual([3, 1, 0, 0])
})

test('by how they stand, each way has its heading, what needs the user first, whatever it needs', () => {
  const lined = { since: 1, before: 0, waitsFor: 'turn' as const }
  const tasks = [
    task('works', undefined, { status: 'running' }),
    task('next', undefined, { status: 'interrupted', lined }),
    task('asks', asking('Which?')),
    task('step', stands('needs', { waitsFor: 'step', detail: 'Publish the page' })),
    task('waits', undefined, { status: 'waiting' }),
    task('watches', stands('watches', { waitsFor: 'pull', what: '#12 is not merged yet' })),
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
    ['Needs you', ['asks', 'step', 'waits']],
    ['Stopped by a problem', ['failed', 'red']],
    ['Working', ['works']],
    ['Goes on soon', ['next']],
    ['Watching', ['watches']],
    ['Paused', ['paused']],
    ['Done', ['done']],
    ['Stopped', ['stopped']],
    ['Not started', ['new']],
  ])
  const data = { ...NO_DATA, chats: tasks.map(({ chat }) => chat), bot: null }
  expect(boxOf(data, tasks).map(({ task: { chat } }) => chat.title)).toEqual(['waits', 'asks', 'step'])
})
