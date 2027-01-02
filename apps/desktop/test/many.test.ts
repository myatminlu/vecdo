// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Family,
  type LeftAsItIs,
  type Model,
  type PauseLook,
  type Project,
  RequestError,
  type Resumed,
  type TaskLook,
  type Turn,
  type WasHidden,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { TaskSelection } from '../src/renderer/selection/store.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import type { WindowNote } from '../src/renderer/shell/WindowNote.tsx'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { NOW, over, task, works } from './board-tasks.ts'
import { stands } from './states.ts'

// What the user does to many tasks at once, as they do it: they tick them in a list, press a button of the bar and read
// one line afterwards. What the engine is asked, in how few requests, what is asked of the user first, what one Undo takes
// back, and that nothing is done to a task that they do not see. That the engine judges each task anew is in
// apps/engine/test/many.test.ts, what the bar offers in many-plan.test.ts, and how tasks are ticked in selection.test.ts.

const load = async () => ({
  ...(await import('../src/renderer/shell/manage.tsx')),
  ...(await import('../src/renderer/shell/Pause.tsx')),
  ...(await import('../src/renderer/shell/WindowNote.tsx')),
  ...(await import('../src/renderer/selection/Selection.tsx')),
  ...(await import('../src/renderer/selection/SelectionBar.tsx')),
  ...(await import('../src/renderer/selection/useMany.tsx')),
  ...(await import('../src/renderer/done/useMarkDone.tsx')),
  ...(await import('../src/renderer/composer/drafts.ts')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia ??= (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView ??= () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
  vi.useRealTimers()
})

const worked = (one: Task, turn: Partial<Turn> = {}): Task => ({
  ...one,
  chat: {
    ...one.chat,
    lastTurn: { id: 't', accountId: 'saya', model: 'opus', effort: 'high', status: 'finished', ...turn } as Turn,
  },
})
const done = (title: string, turn?: Partial<Turn>) => worked(over(title), turn)
const runs = (title: string, turn?: Partial<Turn>) => worked(works(title), turn)
const open = (title: string) => worked(task(title, stands('needs', { what: 'Asks something' })))
const below = (main: Task, one: Task): Task => ({ ...one, workspace: { ...one.workspace, leadChatId: main.chat.id } })
const idOf = (title: string) => `w-${title}`
const chatOf = (title: string) => `c-${title}`

const model = (id: string): Model => ({
  ...{ id, name: id.toUpperCase(), isDefault: false, efforts: ['low', 'high'], defaultEffort: 'low' },
})
const account = (id: string, family: Family, models: string[], more: Partial<Account> = {}): Account => ({
  ...{ id, family, label: id, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, checkedAt: 0, removedAt: null },
  info: { signedIn: true, email: null, plan: 'Max', models: models.map(model), limits: [] },
  ...more,
})
const ACCOUNTS = [
  account('saya', 'claude', ['opus', 'sonnet']),
  account('work', 'claude', ['opus', 'sonnet']),
  account('codex', 'codex', ['gpt']),
  account('key', 'claude', ['opus', 'sonnet'], { kind: 'key', budget: 25 }),
]

type Asked = [method: string, params: Record<string, unknown>]

/** An engine that has these tasks, does what it is asked to them, and says no where a test wants it to. */
class Engine {
  tasks: readonly Task[]
  readonly asked: Asked[] = []
  /** Why it leaves a task as it is, by the method and the title. Asked anew each time. */
  readonly leaves = new Map<string, Omit<LeftAsItIs, 'workspaceId'>>()
  /** Why it refuses a whole request, by its method. */
  readonly fails = new Map<string, string>()
  readonly looks = new Map<string, Partial<TaskLook>>()
  jobs: PauseLook[] = []
  resumes: Partial<Resumed> = {}
  /** The answer waits until this is done. */
  holds: (method: string) => Promise<void> = async () => {}
  /** What it answered, by what makes a request the same when it is asked once more. */
  readonly #answers = new Map<string, unknown>()
  /** What it gave a task to work with, by the chat. */
  readonly #has = new Map<string, string>()
  readonly #listeners = new Set<() => void>()

  constructor(tasks: Task[]) {
    this.tasks = tasks
  }
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }
  readonly now = () => this.tasks

  /** Something happened in the tasks meanwhile. */
  change(titles: readonly string[], to: (one: Task) => Task | null): void {
    this.tasks = this.tasks.flatMap((one) => (titles.includes(one.chat.title) ? (to(one) ?? []) : [one]))
    for (const listener of this.#listeners) listener()
  }
  #put(ids: readonly string[], fields: Partial<Task['workspace']> | null): void {
    const titles = this.tasks.flatMap(({ workspace, chat }) => (ids.includes(workspace.id) ? [chat.title] : []))
    this.change(titles, (one) => fields && { ...one, workspace: { ...one.workspace, ...fields } })
  }
  #status(chatIds: readonly string[], status: Task['chat']['status']): void {
    const titles = this.tasks.flatMap(({ chat }) => (chatIds.includes(chat.id) ? [chat.title] : []))
    this.change(titles, (one) => ({ ...one, chat: { ...one.chat, status } }))
  }

  /** The connection of the app, which has another one once this one is lost. */
  client = this.#connection()
  #connection() {
    const connection = {
      isClosed: false,
      request: async (method: string, params: Record<string, unknown>, { once = '' }: { once?: string } = {}) => {
        if (connection.isClosed) throw new Error('The connection to the engine is not open')
        this.asked.push([method, params])
        await this.holds(method)
        const failure = this.fails.get(method)
        if (failure) throw new RequestError('invalid', failure)
        const answer = this.#answers.get(once) ?? this.#answer(method, params)
        if (once) this.#answers.set(once, answer)
        if (connection.isClosed) throw new Error('The connection to the engine was closed')
        return answer
      },
    }
    return connection as unknown as EngineClient & { isClosed: boolean }
  }
  /** The connection is lost. The engine goes on with what it was asked for, and nobody hears of it. */
  loses(): void {
    this.client.isClosed = true
  }
  /** The app has connected again by itself, and asked for all tasks anew. */
  connects(): void {
    this.client = this.#connection()
    this.tasks = [...this.tasks]
    for (const listener of this.#listeners) listener()
  }

  #answer(method: string, params: Record<string, unknown>): unknown {
    const ids =
      (params.workspaceIds as string[] | undefined) ??
      (params.tasks as { workspaceId: string }[] | undefined)?.map(({ workspaceId }) => workspaceId) ??
      []
    const left = ids.flatMap((workspaceId): LeftAsItIs[] => {
      const why = this.leaves.get(`${method} ${workspaceId.slice(2)}`)
      const { losing } = (params.tasks as { workspaceId: string; losing?: string[] | null }[] | undefined)?.find(
        (one) => one.workspaceId === workspaceId,
      ) ?? { losing: undefined }
      return why && losing === undefined ? [{ workspaceId, ...why }] : []
    })
    const those = ids.filter((id) => !left.some(({ workspaceId }) => workspaceId === id))
    const chatIds = (params.chatIds as string[] | undefined) ?? []
    switch (method) {
      case 'workspace.hide': {
        // An Undo gives back how each was, and takes nothing along.
        const was = new Map((params.was as WasHidden[] | undefined)?.map((how) => [how.workspaceId, how]))
        const isOne = ({ workspace: { id } }: Task) => was.has(id) && ids.includes(id)
        if (was.size > 0) {
          const titles = this.tasks.filter(isOne).map(({ chat }) => chat.title)
          this.change(titles, ({ workspace, ...one }) => {
            const { hiddenAt, hiddenNeeds } = was.get(workspace.id) ?? { hiddenAt: null }
            return {
              ...one,
              workspace: { ...workspace, hiddenAt, ...(hiddenNeeds === undefined ? {} : { hiddenNeeds }) },
            }
          })
          return this.tasks.filter(isOne).map(({ workspace }) => workspace)
        }
        const mains = this.tasks.flatMap(({ workspace, chat }) => (ids.includes(workspace.id) ? [chat.id] : []))
        const all = this.tasks.filter(
          ({ workspace: { id, leadChatId } }) => ids.includes(id) || (leadChatId && mains.includes(leadChatId)),
        )
        this.#put(
          all.map(({ workspace }) => workspace.id),
          { hiddenAt: params.hidden ? NOW : null },
        )
        return all.map(({ workspace }) => workspace)
      }
      case 'workspace.archiveMany':
        this.#put(those, { archivedAt: NOW })
        return { done: those, left }
      case 'workspace.restoreMany':
        // Restoring shows a task, as the engine does it.
        this.#put(those, { archivedAt: null, hiddenAt: null })
        return { done: those, left }
      case 'workspace.look':
        return ids.flatMap((workspaceId) => {
          if (!this.tasks.some(({ workspace }) => workspace.id === workspaceId)) return []
          const look = this.looks.get(workspaceId.slice(2))
          return [
            {
              ...{ workspaceId, files: 0, onlyHere: [], commits: 0, branches: [], known: true },
              ...{ mark: `mark of ${workspaceId}`, ...look },
            },
          ]
        })
      case 'workspace.deleteMany':
        this.#put(those, null)
        return { done: those, left, kept: [] }
      case 'pause.look':
        return { tasks: this.jobs }
      case 'pause.start': {
        const except = (params.except as string[] | undefined) ?? []
        const paused = chatIds.filter((id) => !except.includes(id))
        this.#status(paused, 'paused')
        return { all: null, pausing: paused }
      }
      case 'pause.resume':
        this.#status(chatIds, 'running')
        return {
          ...{ pause: { all: null, pausing: [] }, resumed: chatIds, offline: false, keys: [], failed: [] },
          ...this.resumes,
        }
      case 'chat.switchMany': {
        const chats = params.chats as { chatId: string; to: unknown }[]
        const refused = chats.flatMap(({ chatId }) => {
          const why = this.leaves.get(`${method} ${chatId.slice(2)}`)?.why
          return why ? [{ chatId, why }] : []
        })
        const free = chats.filter(({ chatId }) => !refused.some((one) => one.chatId === chatId))
        const same = free.flatMap(({ chatId, to }) => (this.#has.get(chatId) === JSON.stringify(to) ? [chatId] : []))
        const switched = free.flatMap(({ chatId, to }) => {
          if (same.includes(chatId)) return []
          this.#has.set(chatId, JSON.stringify(to))
          const works = this.tasks.some(({ chat }) => chat.id === chatId && chat.status === 'running')
          return [{ chatId, when: works ? 'step' : 'next' }]
        })
        return { switched, same, left: refused, warning: null }
      }
      case 'chat.done': {
        const { ends = [] } = params as { ends?: string[] }
        const asks = this.tasks.flatMap(({ chat }) => {
          const turnId = chat.lastTurn?.id ?? null
          if (!chatIds.includes(chat.id) || chat.status !== 'running' || ends.includes(turnId ?? '')) return []
          return [{ id: chat.id, ends: ['Its agent, in the middle of its work'], turnId }]
        })
        // Nothing of it is done before the user knows what ends.
        if (asks.length > 0) return { done: [], left: [], asks }
        const gone = chatIds.flatMap((id) => {
          const why = this.leaves.get(`${method} ${id.slice(2)}`)?.why
          return why ? [{ id, why }] : []
        })
        const these = chatIds.filter((id) => !gone.some((one) => one.id === id))
        const titles = these.map((id) => id.slice(2))
        this.change(titles, (one) => ({
          ...one,
          chat: {
            ...{ ...one.chat, status: 'finished', enough: { at: NOW, left: [] } },
            state: stands('done', { byUser: true }),
          },
        }))
        return { done: these.map((id) => ({ id, at: NOW })), left: gone, asks: [] }
      }
      case 'chat.notDone': {
        const ids = (params.chats as { id: string }[]).map(({ id }) => id)
        this.change(
          ids.map((id) => id.slice(2)),
          ({ chat: { enough: _, ...chat }, ...one }) => ({ ...one, chat: { ...chat, state: stands('needs') } }),
        )
        return { left: [], done: ids }
      }
      default:
        throw new Error(`nobody asks for ${method}`)
    }
  }
}

type Many = ReturnType<Awaited<ReturnType<typeof load>>['useMany']>

const PROJECT: Project = {
  ...{ id: 'shop', name: 'ဆိုင်', path: '/shop', git: true, branch: 'main', createdAt: 0, usedAt: 1, hiddenAt: null },
  ...{ repositories: [], access: 'guarded', computer: false },
}

/** What the window of a test is made of, and what it hands out. */
interface Stage {
  engine: Engine
  selection: TaskSelection
  problems: string[]
  gone: (...ids: string[]) => void
  opened: (id: string) => void
  openId: string | null
  /** What the list shows, like after a press on a filter. */
  shows: (one: Task) => boolean
  filter: (only: (one: Task) => boolean) => void
  many: Many | null
}

function List({ rows }: { rows: Task[] }) {
  const place = app.usePlace('list')
  const line = ({ workspace: { id }, chat: { title } }: Task) =>
    createElement(
      'div',
      { key: id, className: app.SELECT_LINE },
      createElement(app.SelectBox, { id, title }),
      createElement('button', { type: 'button', 'data-select': id }, title),
    )
  return createElement('div', place, rows.map(line))
}

/** All that has to do with choosing tasks, put together as in the window of the app. */
function Window({ stage }: { stage: Stage }): ReactNode {
  const { engine, selection, openId, opened } = stage
  const tasks = useSyncExternalStore(engine.subscribe, engine.now)
  const [note, onNote] = useState<WindowNote | null>(null)
  const [shows, setShows] = useState(() => stage.shows)
  stage.filter = (only) => setShows(() => only)
  const onProblem = (problem: string | null) => void (problem && stage.problems.push(problem))
  const onTaskGone = (...ids: string[]) => {
    stage.gone(...ids)
    selection.drop(ids)
  }
  const own = { client: engine.client, tasks, onProblem }
  const goes = { onNote, onTaskGone, openId, onOpen: opened }
  const manage = app.useManage({
    ...{ ...own, ...goes, projects: [PROJECT], unreadTasks: [], seeingChatId: null },
    ...{ onMarkRead: () => {}, onMarkUnread: () => {}, onMarkAllRead: () => {}, onProjectGone: () => {} },
    ...{ onCleanUp: () => {}, onDelete: (one) => stage.many?.askDelete(one, []) },
  })
  const pausing = app.usePause({ ...own, pause: { all: null, pausing: [], kept: 0 } })
  const marking = app.useMarkDone({ ...own, onNote })
  const many = app.useMany({ ...own, ...goes, selection, manage, pausing, marking })
  stage.many = many
  const now = { tasks, chats: tasks.map(({ chat }) => chat), pausing: [] }
  return createElement(
    app.SelectionContext.Provider,
    { value: selection },
    note && createElement('div', { id: 'note' }, createElement(app.NoteLine, { note, onClose: () => onNote(null) })),
    createElement(List, { rows: tasks.filter(shows) }),
    createElement(app.SelectionBar, { selection, many, now, accounts: ACCOUNTS, settings: null }),
    ...[manage.dialog, pausing.dialog, marking.dialog, many.dialog].map((dialog, at) =>
      createElement('div', { key: String(at) }, dialog),
    ),
  )
}

const isListed = ({ workspace }: Task) => workspace.archivedAt === null && !workspace.hiddenAt

/** A window with one list of all tasks that are not put away, or of what `shows` says, and with the bar under it. */
async function windowOf(tasks: Task[], { shows = isListed }: { shows?: (one: Task) => boolean } = {}) {
  const engine = new Engine(tasks)
  const selection = app.createSelection()
  const problems: string[] = []
  const [gone, opened] = [vi.fn(), vi.fn()]
  const stage: Stage = {
    ...{ engine, selection, problems, gone, opened, openId: null, shows },
    ...{ filter: () => {}, many: null },
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(createElement(Window, { stage })))
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0))
    })
  const bar = () => document.querySelector<HTMLElement>('section[aria-label="Selected tasks"]')
  const buttonIn = (within: ParentNode | null | undefined, words: string) =>
    [...(within?.querySelectorAll<HTMLElement>('button') ?? [])].find(({ textContent }) => textContent === words)
  const press = async (within: ParentNode | null | undefined, words: string) => {
    const found = buttonIn(within, words)
    if (!found) throw new Error(`no "${words}" in: ${(within ?? document.body).textContent}`)
    await act(async () => found.click())
    await settle()
  }
  const row = (title: string) => document.querySelector<HTMLElement>(`[data-select="w-${title}"]`)
  return {
    ...{ engine, selection, problems, gone, opened, bar, settle, row, buttonIn },
    tick: async (...titles: string[]) => {
      for (const title of titles) {
        const box = row(title)?.parentElement?.querySelector<HTMLElement>('[role="checkbox"]')
        if (!box) throw new Error(`no row ${title}`)
        await act(async () => box.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })))
      }
    },
    /** What the bar says, a button after the other. */
    says: () =>
      [...(bar()?.querySelectorAll('button, label') ?? [])].flatMap(({ textContent }) =>
        textContent ? [textContent] : [],
      ),
    about: () => bar()?.firstElementChild?.textContent ?? null,
    press: (words: string) => press(bar(), words),
    answer: (words: string) => press(document.querySelector('[role="alertdialog"]'), words),
    onNote: (words: string) => press(document.querySelector('#note'), words),
    choose: async (words: string) => {
      const rows = [...document.querySelectorAll<HTMLElement>('[role="menu"] button')]
      const found = rows.find((one) => one.textContent?.includes(words))
      if (!found) throw new Error(`no "${words}" in ${rows.map((one) => one.textContent)}`)
      await act(async () => found.click())
      await settle()
    },
    menu: () => [...document.querySelectorAll('[role="menu"]')].map(({ textContent }) => textContent),
    dialog: () => document.querySelector('[role="alertdialog"]')?.textContent ?? null,
    note: () => document.querySelector('#note [role="status"]')?.textContent ?? null,
    /** Another filter of the list. */
    filter: async (only: (one: Task) => boolean) => {
      await act(async () => stage.filter(only))
      await settle()
    },
    many: () => {
      if (!stage.many) throw new Error('no window')
      return stage.many
    },
    connect: async () => {
      await act(async () => engine.connects())
      await settle()
    },
    /** What was asked of the engine, by its method. */
    sent: (method: string) => engine.asked.flatMap(([name, params]) => (name === method ? [params] : [])),
    idsSent: (method: string) =>
      engine.asked.flatMap(([name, params]) =>
        name === method
          ? [(params.tasks as { workspaceId: string }[]).map(({ workspaceId }) => workspaceId.slice(2)).join()]
          : [],
      ),
  }
}

describe('Done', () => {
  test('is one request for ten, without a question where nothing runs, and one Undo brings all of them back', async () => {
    const titles = Array.from({ length: 10 }, (_, n) => `T${n}`)
    const window = await windowOf(titles.map(open))
    await window.tick(...titles)
    await window.press('Done')
    expect(window.engine.asked).toEqual([['chat.done', { chatIds: titles.map(chatOf) }]])
    expect([window.dialog(), window.note()]).toEqual([null, '10 tasks are marked as done. UndoOK'])
    expect(window.engine.tasks.every(({ chat }) => chat.state?.byUser)).toBe(true)
    // They stay in the list and chosen, like for Archive, but there is nothing to mark any more.
    expect([window.about(), window.says().includes('Done')]).toEqual(['10 selected', false])
    await window.onNote('Undo')
    expect(window.sent('chat.notDone')).toEqual([{ chats: titles.map((title) => ({ id: chatOf(title), at: NOW })) }])
    expect(window.note()).toBe('All of it is as it was before. OK')
    expect(window.engine.tasks.every(({ chat }) => chat.state?.is === 'needs')).toBe(true)
  })

  test('a double click does nothing more: the second half comes onto the button that stands there then', async () => {
    const window = await windowOf([open('A'), open('B')])
    await window.tick('A', 'B')
    const clicks = async (words: string, detail: number) => {
      const found = window.buttonIn(window.bar(), words)
      await act(async () => void found?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })))
      await window.settle()
    }
    await clicks('Done', 1)
    // Nothing is left to mark, so "Hide" stands in its place.
    expect(window.says()[0]).toBe('Hide')
    await clicks('Hide', 2)
    expect(window.engine.asked.map(([method]) => method)).toEqual(['chat.done'])
    await clicks('Hide', 1)
    expect(window.engine.asked.map(([method]) => method)).toEqual(['chat.done', 'workspace.hide'])
  })

  test('asks once where something runs in some of them, and leaves these as they are where the user wants that', async () => {
    const window = await windowOf([open('A'), runs('B'), open('C'), runs('D')])
    await window.tick('A', 'B', 'C', 'D')
    await window.press('Done')
    expect(window.dialog()).toContain('Mark 4 tasks as done?')
    expect(window.dialog()).toContain('Something runs in 2 of them. It ends now, and Undo does not start it again:')
    await window.answer('Only the other 2')
    expect(window.sent('chat.done').at(-1)).toEqual({ chatIds: ['c-A', 'c-C'] })
    expect([window.dialog(), window.note()]).toEqual([null, '2 tasks are marked as done. UndoOK'])
    expect(window.engine.tasks.map(({ chat }) => chat.status)).toEqual(['finished', 'running', 'finished', 'running'])

    await window.press('Done2')
    // What ends cannot be taken back, so a press that came too early to be meant for it does nothing.
    await window.answer('Mark all 2 as done')
    expect(window.dialog()).toContain('Mark 2 tasks as done?')
    await act(() => new Promise((resolve) => setTimeout(resolve, MEANT_MS)))
    await window.answer('Mark all 2 as done')
    expect(window.sent('chat.done').at(-1)).toEqual({ chatIds: ['c-B', 'c-D'], ends: ['t', 't'] })
    expect(window.engine.tasks.every(({ chat }) => chat.state?.byUser)).toBe(true)
  })
})

describe('Hide and Show', () => {
  test('are one request for all, one line and one Undo', async () => {
    const window = await windowOf([done('A'), runs('B'), done('C')])
    await window.tick('A', 'B', 'C')
    expect(window.says().slice(0, 4)).toEqual(['Done1', 'Hide', 'Archive2', 'Pause1'])
    await window.press('Hide')
    expect(window.engine.asked).toEqual([['workspace.hide', { workspaceIds: ['w-A', 'w-B', 'w-C'], hidden: true }]])
    expect(window.note()).toBe('3 tasks are hidden. UndoOK')
    // All are out of the list, so nothing is chosen any more and the bar is gone.
    expect([window.bar(), window.selection.now().all.size]).toEqual([null, 0])
    await window.onNote('Undo')
    const ids = ['w-A', 'w-B', 'w-C']
    const was = ids.map((workspaceId) => ({ workspaceId, hiddenAt: null }))
    expect(window.sent('workspace.hide').at(-1)).toEqual({ workspaceIds: ids, hidden: false, was })
    expect(window.note()).toBe('All of it is as it was before. OK')
  })

  test('take the tasks of a main chat along, which the button counts', async () => {
    const main = done('Main')
    const window = await windowOf([main, below(main, done('One')), done('Other')])
    await window.tick('Main')
    expect(window.says()).toEqual(expect.arrayContaining(['Hide2', 'Archive', 'With its 1 task']))
    await window.press('Hide2')
    expect(window.sent('workspace.hide')).toEqual([{ workspaceIds: ['w-Main'], hidden: true }])
    expect(window.gone).toHaveBeenCalledExactlyOnceWith('w-Main', 'w-One')
  })

  test('of more tasks than one request takes are as few requests as that needs, and still one Undo', async () => {
    const all = Array.from({ length: 1_001 }, (_, at) => done(`T${at}`))
    // No row is drawn for them here, which only takes long.
    const window = await windowOf(all, { shows: () => false })
    const sizes = () => window.sent('workspace.hide').map(({ workspaceIds }) => (workspaceIds as string[]).length)
    await act(async () => {
      const what = { act: 'hide' as const, tasks: all, count: null, title: '' }
      window.many().act(what, { ticked: all, own: [], tasks: all })
    })
    await window.settle()
    expect(sizes()).toEqual([1_000, 1])
    expect(window.note()).toBe('1001 tasks are hidden. UndoOK')
    await window.onNote('Undo')
    expect(sizes()).toEqual([1_000, 1, 1_000, 1])
    expect(window.engine.tasks.filter(({ workspace }) => workspace.hiddenAt)).toEqual([])
  })

  test('hide each again as it was, so that one hidden by itself does not come back with its main chat', async () => {
    const main = done('Main')
    const at = (one: Task, hiddenAt: number): Task => ({ ...one, workspace: { ...one.workspace, hiddenAt } })
    const all = [at(main, NOW), at(below(main, done('Alone')), NOW - 1_000), at(below(main, done('Along')), NOW)]
    const window = await windowOf(all, { shows: () => true })
    await window.tick('Main', 'Alone')
    await window.press('Show3')
    expect(window.note()).toBe('3 tasks are in the lists again. UndoOK')
    await window.onNote('Undo')
    expect(window.sent('workspace.hide')).toHaveLength(2)
    expect(window.engine.tasks.map(({ workspace }) => workspace.hiddenAt)).toEqual([NOW, NOW - 1_000, NOW])
  })

  test('say that nothing was changed when all of them were gone by then', async () => {
    const hidden = (title: string): Task => {
      const one = done(title)
      return { ...one, workspace: { ...one.workspace, hiddenAt: NOW } }
    }
    const window = await windowOf([hidden('A'), hidden('B')], { shows: () => true })
    await window.tick('A', 'B')
    // Somebody deletes them in another window while this is on its way.
    window.engine.holds = async () => window.engine.change(['A', 'B'], () => null)
    await window.press('Show')
    expect(window.note()).toBe('Nothing was changed. OK')
  })

  test('say that it could not be taken back when it could not, and offer it again', async () => {
    const window = await windowOf([done('A'), done('B')])
    await window.tick('A', 'B')
    await window.press('Hide')
    window.engine.fails.set('workspace.hide', 'The disk is full')
    await window.onNote('Undo')
    expect(window.note()).toBe('It could not be taken back. The disk is full. UndoOK')
    window.engine.fails.clear()
    await window.onNote('Undo')
    expect(window.note()).toBe('All of it is as it was before. OK')
    expect(window.engine.tasks.filter(({ workspace }) => workspace.hiddenAt)).toEqual([])
  })
})

describe('Archive', () => {
  test('asks once about those that are not done, and takes the others without them', async () => {
    const window = await windowOf([done('A'), open('B'), done('C')])
    await window.tick('A', 'B', 'C')
    await window.press('Archive')
    expect(window.dialog()).toContain('1 of these 3 tasks is not done')
    expect(window.dialog()).toContain('Asks something')
    await window.answer('Archive the 2 that are')
    expect(window.sent('workspace.archiveMany')).toEqual([{ tasks: [{ workspaceId: 'w-A' }, { workspaceId: 'w-C' }] }])
    expect(window.note()).toBe('2 tasks are archived. UndoOK')
    // The one that stays is still chosen, for whatever the user does with it.
    expect(window.selection.now().ids).toEqual(['w-B'])
    await window.onNote('Undo')
    expect(window.sent('workspace.restoreMany')).toEqual([{ workspaceIds: ['w-A', 'w-C'] }])
  })

  test('takes one that is not done only when the user said it of that one', async () => {
    const window = await windowOf([done('A'), open('B')])
    await window.tick('A', 'B')
    await window.press('Archive')
    await window.answer('Archive all 2')
    expect(window.sent('workspace.archiveMany')).toEqual([
      { tasks: [{ workspaceId: 'w-A' }, { workspaceId: 'w-B', open: true }] },
    ])
  })

  test('offers to hide them when none is done, and leaves hidden ones as they are', async () => {
    const window = await windowOf([open('A'), open('B')])
    await window.tick('A', 'B')
    await window.press('Archive')
    await window.answer('Hide instead')
    expect(window.engine.asked.map(([method]) => method)).toEqual(['workspace.hide'])
    const away = await windowOf(
      [open('C'), open('D')].map((one) => ({ ...one, workspace: { ...one.workspace, hiddenAt: NOW } })),
      { shows: () => true },
    )
    await away.tick('C', 'D')
    await away.press('Archive')
    await away.answer('Keep them hidden')
    expect(away.engine.asked).toEqual([])
  })

  test('goes on when one cannot go, says why in one line for each reason, and takes back all with one Undo', async () => {
    const names = ['.env', 'data/']
    const window = await windowOf(['A', 'B', 'C', 'D', 'E'].map((title) => done(title)))
    const losses = (title: string) => ({ workspaceId: idOf(title), names, known: true })
    window.engine.leaves.set('workspace.archiveMany B', { why: 'Files.', for: 'loses', losses: losses('B') })
    window.engine.leaves.set('workspace.archiveMany C', { why: 'It works again.' })
    window.engine.leaves.set('workspace.archiveMany D', { why: 'It works again.' })
    await window.tick('A', 'B', 'C', 'D', 'E')
    await window.press('Archive')
    expect(window.note()).toBe(
      '2 tasks are archived. UndoOK' +
        '“B”: Only its folder has files that would go for good. See the files…' +
        '“C”, “D”: It works again. ',
    )
    await window.onNote('See the files…')
    expect(window.dialog()).toContain('Archive “B” without these files?')
    expect(window.dialog()).toContain('.envdata/')
    await window.answer('Archive anyway')
    // Exactly the files that stood there may go, and nothing that came since.
    expect(window.sent('workspace.archiveMany').at(-1)).toEqual({ tasks: [{ workspaceId: 'w-B', losing: names }] })
    expect(window.note()).toBe(
      '2 tasks are archived. “B” is archived, without the files that only its folder had. RestoreOK' +
        '“C”, “D”: It works again. ',
    )
    expect(window.selection.now().ids).toEqual(['w-C', 'w-D'])
    await window.onNote('Restore')
    expect(window.sent('workspace.restoreMany').map(({ workspaceIds }) => workspaceIds)).toEqual([
      ['w-B'],
      ['w-A', 'w-E'],
    ])
  })

  test('of hidden tasks is taken back to how they were: hidden again, and the others in the lists', async () => {
    const hidden = (title: string): Task => {
      const one = done(title)
      return { ...one, workspace: { ...one.workspace, hiddenAt: NOW } }
    }
    const window = await windowOf([hidden('A'), done('B'), hidden('C')], {
      shows: ({ workspace }) => workspace.archivedAt === null,
    })
    await window.tick('A', 'B', 'C')
    await window.press('Archive')
    await window.onNote('Undo')
    expect(window.engine.asked.map(([method]) => method)).toEqual([
      'workspace.archiveMany',
      'workspace.restoreMany',
      'workspace.hide',
    ])
    const hiddenNow = window.engine.tasks.filter(({ workspace }) => workspace.hiddenAt).map(({ chat }) => chat.title)
    expect(hiddenNow).toEqual(['A', 'C'])
    expect(window.note()).toBe('All of it is as it was before. OK')
  })

  test('of many goes in parts, which can be stopped between two of them', async () => {
    const titles = Array.from({ length: 30 }, (_, n) => `T${n}`)
    const window = await windowOf(titles.map((title) => done(title)))
    await window.tick('T0')
    await window.press('Select all 30')
    const gates: (() => void)[] = []
    window.engine.holds = () => new Promise((resolve) => gates.push(resolve))
    await window.press('Archive')
    expect(window.about()).toBe('Archiving 0 of 30…Stop')
    // What was pressed cannot be pressed a second time meanwhile.
    expect(window.buttonIn(window.bar(), 'Archive')?.getAttribute('aria-disabled')).toBe('true')
    await window.press('Archive')
    expect(gates).toHaveLength(1)
    // Those that are archived count as they go, before the whole part is through.
    await act(async () =>
      window.engine.change(['T0', 'T1'], (one) => ({ ...one, workspace: { ...one.workspace, archivedAt: NOW } })),
    )
    expect(window.about()).toBe('Archiving 2 of 30…Stop')
    await window.press('Stop')
    expect(window.about()).toBe('Archiving 2 of 30…Stopping…')
    gates[0]?.()
    await window.settle()
    expect(window.sent('workspace.archiveMany')).toHaveLength(1)
    expect(window.note()).toMatch(
      /^12 tasks are archived\. UndoOK“T12”, .*“T29”: You stopped it before its turn came\. $/,
    )
    expect(window.selection.now().ids).toHaveLength(18)
  })

  test('says what was done when the engine refuses a whole request in the middle', async () => {
    const window = await windowOf(Array.from({ length: 14 }, (_, n) => done(`T${n}`)))
    await window.tick('T0')
    await window.press('Select all 14')
    window.engine.holds = async () => {
      if (window.sent('workspace.archiveMany').length === 2)
        window.engine.fails.set('workspace.archiveMany', 'The disk is full')
    }
    await window.press('Archive')
    expect(window.note()).toBe('12 tasks are archived. UndoOK“T12”, “T13”: The disk is full. ')
    expect(window.problems).toEqual([])
  })

  test('is taken back for the rest with one more press, when that was refused in the middle or stopped', async () => {
    const window = await windowOf(Array.from({ length: 30 }, (_, n) => done(`T${n}`)))
    await window.tick('T0')
    await window.press('Select all 30')
    await window.press('Archive')
    const now = () => [window.note(), window.engine.tasks.filter(({ workspace }) => workspace.archivedAt).length]
    window.engine.holds = async () => {
      if (window.sent('workspace.restoreMany').length === 2)
        window.engine.fails.set('workspace.restoreMany', 'The disk is full')
    }
    await window.onNote('Undo')
    expect(now()).toEqual(['Not all of it could be taken back. The disk is full. UndoOK', 18])
    // Nothing more of it this time.
    await window.onNote('Undo')
    expect(now()).toEqual(['It could not be taken back. The disk is full. UndoOK', 18])
    window.engine.fails.clear()
    const gates: (() => void)[] = []
    window.engine.holds = () => new Promise((resolve) => gates.push(resolve))
    await window.onNote('Undo')
    await window.press('Stop')
    gates[0]?.()
    await window.settle()
    expect(now()).toEqual(['Not all of it could be taken back. You stopped it. UndoOK', 6])
    window.engine.holds = async () => {}
    await window.onNote('Undo')
    expect(now()).toEqual(['All of it is as it was before. OK', 0])
  })

  test('goes on over the next connection when one is lost in the middle, and so does an Undo of before', async () => {
    const window = await windowOf(Array.from({ length: 14 }, (_, n) => done(`T${n}`)))
    await window.tick('T0')
    await window.press('Select all 14')
    window.engine.holds = async () => {
      if (window.sent('workspace.archiveMany').length === 2) window.engine.loses()
    }
    await window.press('Archive')
    // The engine may have done it, so nobody says that they stayed.
    expect([window.note(), window.about()]).toEqual([null, 'Archiving 14 of 14…'])
    await window.connect()
    expect(window.idsSent('workspace.archiveMany').slice(1)).toEqual(['T12,T13', 'T12,T13'])
    expect(window.note()).toBe('14 tasks are archived. UndoOK')
    // The connection that was there when the Undo was offered is gone by the time it is pressed, and the next one is lost
    // in the middle of it.
    window.engine.loses()
    await window.connect()
    window.engine.holds = async () => {
      if (window.sent('workspace.restoreMany').length === 1) window.engine.loses()
    }
    await window.onNote('Undo')
    await window.connect()
    expect(window.note()).toBe('All of it is as it was before. OK')
    expect(window.engine.tasks.filter(({ workspace }) => workspace.archivedAt)).toEqual([])
    expect(window.problems).toEqual([])
  })

  test('says of those that no answer came for that they may be done, when the next connection is lost too', async () => {
    const window = await windowOf(Array.from({ length: 14 }, (_, n) => done(`T${n}`)))
    await window.tick('T0')
    await window.press('Select all 14')
    window.engine.holds = async () => window.engine.loses()
    await window.press('Archive')
    await window.connect()
    expect(window.sent('workspace.archiveMany')).toHaveLength(2)
    expect(window.note()).toMatch(
      /“T11”: The connection to the engine was closed\. It may be done all the same: the lists show how it is\. “T12”, “T13”: The connection to the engine was closed\. $/,
    )
  })

  test('is taken back with what was done to those that had stayed, and only what failed is tried again', async () => {
    const window = await windowOf([done('A'), done('B'), done('C')])
    const losses = { workspaceId: idOf('B'), names: ['.env'], known: true }
    window.engine.leaves.set('workspace.archiveMany B', { why: 'Files.', for: 'loses', losses })
    await window.tick('A', 'B', 'C')
    await window.press('Archive')
    await window.onNote('See the files…')
    await window.answer('Hide instead')
    expect(window.note()).toBe('2 tasks are archived. “B” is hidden. UndoOK')
    window.engine.fails.set('workspace.hide', 'The disk is full')
    await window.onNote('Undo')
    expect(window.note()).toBe('Not all of it could be taken back. The disk is full. UndoOK')
    window.engine.fails.clear()
    await window.onNote('Undo')
    expect(window.note()).toBe('All of it is as it was before. OK')
    expect(window.sent('workspace.restoreMany')).toEqual([{ workspaceIds: ['w-A', 'w-C'] }])
    expect(window.sent('workspace.hide').map(({ hidden }) => hidden)).toEqual([true, false, false])
  })

  test('of one asks in the same words as the menu of its row', async () => {
    const window = await windowOf([open('A')])
    await window.tick('A')
    window.engine.fails.set('workspace.archive', 'No')
    await window.press('Archive')
    expect(window.sent('workspace.archive')).toEqual([{ id: 'w-A' }])
    expect(window.problems).toEqual(['No'])
  })
})

describe('Restore', () => {
  test('brings many back at once, tells which could not come, and Undo archives those again', async () => {
    const archived = (title: string) => {
      const one = done(title)
      return { ...one, workspace: { ...one.workspace, archivedAt: NOW } }
    }
    const window = await windowOf([archived('A'), archived('B'), archived('C')], { shows: () => true })
    window.engine.leaves.set('workspace.restoreMany B', { why: 'Its branch vecdo/b is gone.' })
    await window.tick('A', 'B', 'C')
    expect(window.says()).toEqual(['Restore', 'Delete…'])
    await window.press('Restore')
    expect(window.note()).toBe('2 tasks are restored. UndoOK“B”: Its branch vecdo/b is gone. ')
    expect(window.selection.now().ids).toEqual(['w-B'])
    window.engine.fails.set('workspace.archiveMany', 'The disk is full')
    await window.onNote('Undo')
    expect(window.note()).toBe('It could not be taken back. The disk is full. UndoOK')
    window.engine.fails.clear()
    window.engine.asked.length = 0
    await window.onNote('Undo')
    expect(window.note()).toBe('All of it is as it was before. OK')
    // The user had them archived as they were, so nothing is asked about them again.
    expect(window.sent('workspace.archiveMany')).toEqual([
      {
        tasks: [
          { workspaceId: 'w-A', open: true },
          { workspaceId: 'w-C', open: true },
        ],
      },
    ])
  })
})

describe('Delete', () => {
  test('can be pressed once all of them were looked at, says what would be lost, and starts on the way out', async () => {
    const window = await windowOf([done('A'), done('B'), runs('C')])
    window.engine.looks.set('B', {
      files: 2,
      commits: 1,
      branches: [{ name: 'vecdo/b', becomes: 'stays', commits: 3 }],
    })
    let look = () => {}
    window.engine.holds = () => new Promise((resolve) => (look = resolve))
    await window.tick('A', 'B', 'C')
    await window.press('Delete…2')
    const dialog = () => document.querySelector('[role="alertdialog"]')
    const remove = () => window.buttonIn(dialog(), 'Delete 2 tasks') as HTMLButtonElement
    expect([window.dialog()?.includes('0 of 2'), remove().disabled]).toEqual([true, true])
    expect(document.activeElement?.textContent).toBe('Cancel')
    look()
    await window.settle()
    expect(remove().disabled).toBe(false)
    expect(window.dialog()).toContain('1 task with work that nothing else has')
    expect(window.dialog()).toContain('Goes for good: 2 files that are not committed; 1 commit that is on no branch.')
    expect(window.dialog()).toContain('Branch vecdo/b stays, because 3 commits are not merged.')
    expect(window.dialog()).toContain('“C” stays: it works or waits for you now.')
    await window.answer('Cancel')
    expect(window.engine.asked.map(([method]) => method)).toEqual(['workspace.look'])
    expect(window.selection.now().ids).toHaveLength(3)
  })

  test('takes only what was looked at, as it was then, and has no Undo', async () => {
    const window = await windowOf([done('A'), done('B'), done('C')])
    window.engine.leaves.set('workspace.deleteMany B', { why: 'Something changed in it.', for: 'changed' })
    await window.tick('A', 'B', 'C')
    await window.press('Delete…')
    // Somebody else deletes one while the user reads.
    await act(async () => window.engine.change(['C'], () => null))
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 10_000)
    await window.answer('Delete 3 tasks')
    vi.restoreAllMocks()
    expect(window.sent('workspace.deleteMany')[0]).toEqual({
      tasks: ['A', 'B', 'C'].map((title) => ({ workspaceId: idOf(title), mark: `mark of w-${title}` })),
    })
    expect(window.note()).toContain('“B”: Something changed in it. Look again…')
    expect(window.note()).not.toContain('Undo')
    await window.onNote('Look again…')
    expect(window.dialog()).toContain('Delete “B”?')
    expect(window.sent('workspace.look').at(-1)).toEqual({ workspaceIds: ['w-B'] })
  })

  test('has archiving beside it, which asks about nothing but what an archive asks', async () => {
    const window = await windowOf([done('A'), done('B')])
    await window.tick('A', 'B')
    await window.press('Delete…')
    await window.answer('Archive instead')
    expect(window.sent('workspace.deleteMany')).toEqual([])
    expect(window.idsSent('workspace.archiveMany')).toEqual(['A,B'])
  })

  test('cannot be pressed when Vecdo could not look, and looks again', async () => {
    const window = await windowOf([done('A'), done('B')])
    window.engine.fails.set('workspace.look', 'The disk is asleep')
    await window.tick('A', 'B')
    await window.press('Delete…')
    expect(window.dialog()).toContain('nothing can be deleted: The disk is asleep')
    const remove = window.buttonIn(document.querySelector('[role="alertdialog"]'), 'Delete 2 tasks')
    expect((remove as HTMLButtonElement).disabled).toBe(true)
    window.engine.fails.clear()
    await window.answer('Look again')
    expect((remove as HTMLButtonElement).disabled).toBe(false)
  })

  test('is not done to what a filter took out of sight after it was ticked', async () => {
    const window = await windowOf([done('Shop'), done('Pay'), done('Map')])
    await window.tick('Shop')
    await window.press('Select all 3')
    await window.filter(({ chat }) => chat.title !== 'Pay')
    expect(window.about()).toBe('2 selected1 not shown')
    await window.press('Delete…')
    expect(window.dialog()).toContain('Delete 2 tasks?')
    expect(window.dialog()).not.toContain('Pay')
    expect(window.sent('workspace.look')).toEqual([{ workspaceIds: ['w-Shop', 'w-Map'] }])
    await window.answer('Cancel')
    await window.filter(() => true)
    expect(window.about()).toBe('3 selected')
  })

  test('says that the tasks of a main chat stay, and takes them along only when the user ticked that', async () => {
    const main = done('Main')
    const window = await windowOf([main, below(main, done('One')), below(main, runs('Two'))])
    await window.tick('Main')
    await window.press('Delete…')
    expect(window.dialog()).toContain('Delete “Main”?')
    expect(window.dialog()).toContain('2 tasks that it split off stay.')
    await window.answer('Cancel')
    await act(async () => window.selection.take(true))
    expect(window.about()).toContain('3 selected')
    await window.press('Delete…2')
    expect(window.dialog()).toContain('Delete 2 tasks?')
    expect(window.dialog()).toContain('“Two” stays: it works or waits for you now.')
  })
})

describe('Pause and Resume', () => {
  const held = (title: string) => worked(task(title, stands('paused'), { status: 'paused' }))

  test('are for the chosen tasks alone, and Undo is the other one', async () => {
    const window = await windowOf([runs('A'), runs('B'), runs('C'), done('D')])
    await window.tick('A', 'B', 'D')
    await window.press('Pause2')
    expect(window.sent('pause.start')).toMatchObject([{ chatIds: ['c-A', 'c-B'] }])
    expect(window.note()).toBe('2 tasks pause, each once its step is done. UndoOK')
    // They stay chosen, for what comes next.
    expect(window.selection.now().ids).toHaveLength(3)
    await window.onNote('Undo')
    expect(window.sent('pause.resume')).toMatchObject([{ chatIds: ['c-A', 'c-B'] }])
  })

  test('ask about a command that would end, and leave out those that have one', async () => {
    const window = await windowOf([runs('A'), runs('B')])
    window.engine.jobs = [
      { chatId: 'c-B', title: 'B', jobs: [{ id: 'j', command: 'pnpm dev' }] },
    ] as unknown as PauseLook[]
    await window.tick('A', 'B')
    await window.press('Pause')
    await window.answer('Leave it out')
    expect(window.sent('pause.start')).toMatchObject([{ chatIds: ['c-A', 'c-B'], except: ['c-B'] }])
    expect(window.note()).toBe('“A” pauses once its step is done. UndoOK')
  })

  test('says of a task at its limit when it goes on, and of one that cannot why', async () => {
    const window = await windowOf([held('A'), held('B'), held('C')])
    window.engine.resumes = {
      resumed: ['c-A', 'c-B'],
      waits: [
        { chatId: 'c-B', title: 'B', reason: 'limit', why: 'Saya is at its limit', until: NOW + 3 * 60 * 60_000 },
      ],
      failed: [{ chatId: 'c-C', title: 'C', why: 'Its account was removed' }],
    }
    await window.tick('A', 'B', 'C')
    await window.press('Resume')
    expect(window.sent('pause.resume')).toMatchObject([{ chatIds: ['c-A', 'c-B', 'c-C'] }])
    expect(window.note()).toMatch(
      /^“A” goes on\. “B” goes on later\. UndoOK“B”: Saya is at its limit\. It goes on by itself .*\d (am|pm)\. “C”: Its account was removed\. $/,
    )
  })
})

describe('Account, Model and Effort', () => {
  test('are given to all at once: those at work after their step, and none that rests starts', async () => {
    const window = await windowOf([runs('A'), done('B', { accountId: 'work' }), over('New')])
    await window.tick('A', 'B', 'New')
    // Nobody wrote in the third one yet, so there is nothing to change.
    await window.press('Account2')
    expect(window.menu()[0]).toContain(
      '1 works now and changes after the step that runs. 1 has it from its next message on.',
    )
    expect(window.menu()[0]).toContain('Costs money, as far as its budget for the month.')
    await window.choose('work')
    const from = { accountId: 'saya', model: 'opus', effort: 'high' }
    expect(window.engine.asked).toEqual([
      ['chat.switchMany', { chats: [{ chatId: 'c-A', from, to: { ...from, accountId: 'work' } }] }],
    ])
    expect(window.note()).toBe('“A” goes on with work once the step that runs is done. 1 had it already. UndoOK')
    await window.onNote('Undo')
    expect(window.sent('chat.switchMany').at(-1)).toEqual({
      chats: [{ chatId: 'c-A', from: { ...from, accountId: 'work' }, to: from }],
    })
  })

  test('asked once more over the next connection say what they did, and are taken back', async () => {
    const window = await windowOf([done('A'), done('B')])
    await window.tick('A', 'B')
    await window.press('Effort')
    window.engine.holds = async () => {
      if (window.sent('chat.switchMany').length === 1) window.engine.loses()
    }
    await window.choose('Low')
    // It was done, and nobody heard of it yet.
    expect(window.note()).toBeNull()
    await window.connect()
    expect(window.sent('chat.switchMany')).toHaveLength(2)
    expect(window.note()).toBe('2 tasks go on with the effort Low when they work again. UndoOK')
    await window.onNote('Undo')
    expect(window.sent('chat.switchMany')).toHaveLength(3)
    expect(window.note()).toBe('All of it is as it was before. OK')
  })

  test('ask with which model a task goes on where the account does not have its own', async () => {
    const window = await windowOf([done('A'), done('B', { accountId: 'codex', model: 'gpt', effort: 'low' })])
    await window.tick('A', 'B')
    await window.press('Account')
    await window.choose('codex')
    // Nothing went to an account without the model that a task has.
    expect(window.engine.asked).toEqual([])
    expect(window.menu()[1]).toContain('This account does not have the model of one of them. That one goes on with:')
    await window.choose('Only the one whose model it has')
    expect(window.engine.asked).toEqual([])
    expect(window.note()).toBe('It has it already. OK')
    await window.press('Account')
    await window.choose('codex')
    await window.choose('GPT')
    expect(window.sent('chat.switchMany')).toMatchObject([
      { chats: [{ chatId: 'c-A', to: { accountId: 'codex', model: 'gpt', effort: 'high' } }] },
    ])
  })

  test('say for how many of them a model or an effort is, and what could not change', async () => {
    const window = await windowOf([done('A'), done('B'), done('C', { accountId: 'codex', model: 'gpt' })])
    window.engine.leaves.set('chat.switchMany B', { why: 'It was given another model meanwhile.' })
    await window.tick('A', 'B', 'C')
    await window.press('Model')
    expect(window.menu()[0]).toMatch(/Claude.*OPUS2 of 3.*SONNET2 of 3.*Codex.*GPT1 of 3/)
    await window.choose('SONNET')
    expect(window.note()).toBe(
      '“A” goes on with SONNET when it works again. UndoOK“B”: It was given another model meanwhile. ',
    )
    await window.press('Effort')
    await window.choose('Low')
    expect(window.sent('chat.switchMany').at(-1)).toMatchObject({
      chats: [
        { chatId: 'c-A', to: { model: 'opus', effort: 'low' } },
        { chatId: 'c-B', to: { model: 'opus', effort: 'low' } },
        { chatId: 'c-C', to: { model: 'gpt', effort: 'low' } },
      ],
    })
  })

  test('count more than what was picked in a message box before, which Undo brings back', async () => {
    const window = await windowOf([done('A')])
    const picked = { accountId: 'work', model: 'sonnet', effort: 'low' as const }
    app.savePick(`chat:${chatOf('A')}`, picked)
    await window.tick('A')
    await window.press('Effort')
    await window.choose('High')
    // The rest is as its box shows it.
    expect(window.sent('chat.switchMany')).toMatchObject([
      { chats: [{ from: { accountId: 'saya', model: 'opus' }, to: { ...picked, effort: 'high' } }] },
    ])
    expect(app.readPick(`chat:${chatOf('A')}`)).toBeNull()
    await window.onNote('Undo')
    expect(app.readPick(`chat:${chatOf('A')}`)).toEqual(picked)
  })

  test('leave what the user chose since, in a message box or for a task, when they are taken back', async () => {
    const window = await windowOf([done('A'), done('B'), done('C')])
    const boxes = ['A', 'B', 'C'].map((title) => `chat:${chatOf(title)}`)
    const picked = { accountId: 'work', model: 'sonnet', effort: 'low' as const }
    for (const box of boxes) app.savePick(box, picked)
    await window.tick('A', 'B', 'C')
    await window.press('Effort')
    await window.choose('High')
    expect(boxes.map(app.readPick)).toEqual([null, null, null])
    const newer = { accountId: 'saya', model: 'opus', effort: 'low' as const }
    app.savePick(`chat:${chatOf('A')}`, newer)
    window.engine.leaves.set('chat.switchMany B', { why: 'It was given another model meanwhile.' })
    await window.onNote('Undo')
    expect(window.note()).toBe('The others are as they were before. OK“B”: It was given another model meanwhile. ')
    expect(boxes.map(app.readPick)).toEqual([newer, null, picked])
  })
})

describe('the bar', () => {
  test('says how many are chosen, also to a screen reader, and has a way to let all go', async () => {
    const window = await windowOf([done('A'), done('B')])
    const spoken = () => document.querySelector('body > div > span[role="status"]')?.textContent
    expect([window.bar(), spoken()]).toEqual([null, ''])
    await window.tick('A')
    expect([window.about(), spoken()]).toEqual(['1 selectedSelect all 2', '1 task selected'])
    await window.press('Select all 2')
    expect(spoken()).toBe('2 tasks selected')
    const clear = window.bar()?.querySelector<HTMLElement>('[aria-label="Clear the selection"]')
    await act(async () => clear?.click())
    expect([window.bar(), window.selection.now().all.size]).toEqual([null, 0])
  })

  test('keeps the keys while something is done, and gives them back to the list at the end', async () => {
    const window = await windowOf([done('A'), done('B'), done('C')])
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    window.row('C')?.focus()
    await window.tick('A', 'B')
    const [first, second] = [window.row('C'), window.buttonIn(window.bar(), 'Hide')]
    await act(async () => first?.focus())
    await act(async () => second?.focus())
    let hidden = () => {}
    window.engine.holds = () => new Promise((resolve) => (hidden = resolve))
    await window.press('Hide')
    expect(window.bar()?.contains(document.activeElement)).toBe(true)
    hidden()
    await window.settle()
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))))
    expect(window.bar()).toBeNull()
    expect(document.activeElement).toBe(window.row('C'))
    vi.restoreAllMocks()
  })

  test('cannot be used for what is in the way, and says that in its tooltip', async () => {
    const window = await windowOf([runs('A')])
    await window.tick('A')
    const archive = window.buttonIn(window.bar(), 'Archive')
    expect(archive?.getAttribute('aria-disabled')).toBe('true')
    expect(archive?.title).toContain('It is at work or waiting for you: stop or pause it first.')
    await window.press('Archive')
    expect([window.dialog(), window.engine.asked]).toEqual([null, []])
  })

  test('lets go of a task that somebody deleted', async () => {
    const window = await windowOf([done('A'), done('B')])
    await window.tick('A', 'B')
    await act(async () => window.engine.change(['A'], () => null))
    await window.settle()
    expect([window.about(), window.selection.now().all.size]).toEqual(['1 selected', 1])
  })

  test('is in the menu of a task that is chosen with others, for all of them, and else is a way to choose it', async () => {
    const window = await windowOf([done('A'), runs('B'), done('C')])
    const rows = (title: string) => {
      const tasks = window.engine.tasks
      const one = tasks.find(({ chat }) => chat.title === title)
      if (!one) throw new Error(title)
      const now = { tasks, chats: tasks.map(({ chat }) => chat), pausing: [] }
      return app.chosenRows(one, { selection: window.selection, many: window.many(), now })
    }
    expect([rows('A').whole, rows('A').rows.map(({ name }) => name)]).toEqual([false, ['Select']])
    await window.tick('A', 'B')
    expect(rows('C').rows.map(({ name }) => name)).toEqual(['Select'])
    expect([rows('A').whole, rows('A').rows.map(({ name }) => name)]).toEqual([
      true,
      [
        ...['Mark 1 task as done', 'Hide 2 tasks', 'Archive 1 task', 'Pause 1 task'],
        ...['Change account of 2 tasks…', 'Change model of 2 tasks…', 'Change effort of 2 tasks…', 'Delete 1 task…'],
      ],
    ])
    await act(async () =>
      rows('A')
        .rows.find(({ key }) => key === 'effort')
        ?.onPick?.(),
    )
    expect(window.menu()[0]).toContain('More effort gives better answers')
  })
})
