// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { type Chat, type DoneAsk, MARK_DONE, type MarkedDone, RequestError, type TakenBackDone } from '@vecdo/protocol'
import { act, createElement, type ReactNode, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import type { Look } from '../src/renderer/done/DoneButton.tsx'
import type { Task } from '../src/renderer/shell/plan.ts'
import type { WindowNote } from '../src/renderer/shell/WindowNote.tsx'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { NOW, pull, task } from './board-tasks.ts'
import { stands } from './states.ts'

// "Done", as the user presses it wherever a task is shown: a quiet task is over at once and the window says so with Undo,
// one in which something runs asks once first, and no press counts that was meant for something else. What it asks of the
// engine after each answer is in done-plan.test.ts, the bar for many tasks in many.test.ts, and the chat in
// done-in-chat.test.ts. That no agent starts by any of it is the engine's (apps/engine/test/done.test.ts).

const load = async () => ({
  ...(await import('../src/renderer/done/useMarkDone.tsx')),
  ...(await import('../src/renderer/done/DoneButton.tsx')),
  ...(await import('../src/renderer/shell/WindowNote.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

/** How late it is: the user reads before they press, and the time goes on only with this. */
let now = 10_000
const later = (ms: number) => {
  now += ms
}
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  app = await load()
}, 60_000)
afterEach(() => document.body.replaceChildren())

const one = (title: string, more: Partial<Chat> = {}, state = stands('needs')): Task =>
  task(title, state, { lastTurn: { id: `t-${title}`, status: 'finished' } as Chat['lastTurn'], ...more })
const below = (main: Task, own: Task): Task => ({
  ...own,
  workspace: { ...own.workspace, leadChatId: main.chat.id },
})
const idOf = (title: string) => `c-${title}`

/** An engine with these tasks, in which something runs in those of `runs`, by their titles. */
class Engine {
  tasks: readonly Task[]
  readonly asked: [method: string, params: Record<string, unknown>][] = []
  /** What ends in a task, and with which turn. */
  readonly runs = new Map<string, Pick<DoneAsk, 'ends' | 'turnId'>>()
  readonly leaves = new Map<string, string>()
  fails: string | null = null
  /** The answer waits until this is done. */
  holds: () => Promise<void> = async () => {}
  #at = NOW
  readonly #listeners = new Set<() => void>()

  constructor(tasks: Task[]) {
    this.tasks = tasks
  }
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }
  readonly now = () => this.tasks
  change(chatId: string, fields: Partial<Chat>): void {
    this.tasks = this.tasks.map((each) =>
      each.chat.id === chatId ? { ...each, chat: { ...each.chat, ...fields } } : each,
    )
    for (const listener of this.#listeners) listener()
  }
  /** Another window of theirs, or words of theirs, mark it. */
  marks(chatId: string): number {
    this.#at += 1
    this.change(chatId, { enough: { at: this.#at, left: [] }, state: stands('done', { byUser: true }) })
    return this.#at
  }
  readonly client = {
    request: async (method: string, params: Record<string, unknown>) => {
      this.asked.push([method, params])
      await this.holds()
      if (this.fails) throw new RequestError('invalid', this.fails)
      return method === 'chat.done' ? this.#done(params) : this.#notDone(params)
    },
  } as unknown as EngineClient

  #done({ chatIds, ends = [], goOnChatIds = [] }: Record<string, unknown>): MarkedDone {
    const [ids, told, goOn] = [chatIds as string[], ends as string[], goOnChatIds as string[]]
    const asks = ids.flatMap((id): DoneAsk[] => {
      const main = this.tasks.find(({ chat }) => chat.id === id)
      const own = this.tasks.filter(({ workspace, chat }) => workspace.leadChatId === id && !ids.includes(chat.id))
      const runs = this.runs.get(id)
      return [
        ...(main && runs && !told.includes(runs.turnId ?? '') ? [{ id, ...runs }] : []),
        ...own
          .filter(({ chat }) => !goOn.includes(chat.id) && !chat.enough)
          .map(({ chat }) => ({ id: chat.id, ends: [], turnId: null, ...this.runs.get(chat.id), below: id })),
      ]
    })
    if (asks.length > 0) return { done: [], left: [], asks }
    const left = ids.flatMap((id) => {
      const why = this.leaves.get(id)
      return why ? [{ id, why }] : []
    })
    const open = ids.filter((id) => !left.some((one) => one.id === id))
    const these = open.filter((id) => !this.tasks.find(({ chat }) => chat.id === id)?.chat.enough)
    return { done: these.map((id) => ({ id, at: this.marks(id) })), left, asks: [] }
  }
  #notDone({ chats }: Record<string, unknown>): TakenBackDone {
    const all = (chats as { id: string; at: number }[]).map(({ id }) => ({ id, why: this.leaves.get(id) }))
    const done = all.flatMap(({ id, why }) => (why ? [] : [id]))
    for (const id of done) this.change(id, { enough: undefined, state: stands('needs') })
    return { left: all.flatMap(({ id, why }) => (why ? [{ id, why }] : [])), done }
  }
}

/** A list of tasks with the button in each row, as another part of the window has it, and the line at the top. */
function Window({ engine, how, problems }: { engine: Engine; how: Look; problems: string[] }): ReactNode {
  const tasks = useSyncExternalStore(engine.subscribe, engine.now)
  const [note, onNote] = useState<WindowNote | null>(null)
  const marking = app.useMarkDone({
    ...{ client: engine.client, tasks, onNote },
    onProblem: (problem) => void (problem && problems.push(problem)),
  })
  const rows = tasks.map((each) =>
    createElement(
      'div',
      { key: each.chat.id, id: each.chat.id },
      createElement(app.DoneButton, { task: each, look: 'icon', ...how }),
      ...marking
        .taskRows(each)
        .map(({ name, onPick }) =>
          createElement('button', { key: name, type: 'button', className: 'menu', onClick: () => onPick?.() }, name),
        ),
    ),
  )
  return createElement(
    app.MarksDone.Provider,
    { value: marking.marks },
    note && createElement('div', { id: 'note' }, createElement(app.NoteLine, { note, onClose: () => onNote(null) })),
    rows,
    marking.dialog,
  )
}

async function windowOf(tasks: Task[], how: Look = {}) {
  const engine = new Engine(tasks)
  const problems: string[] = []
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  onTestFinished(() => act(() => root.unmount()))
  await act(async () => root.render(createElement(Window, { engine, how, problems })))
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0))
    })
  const find = (within: ParentNode | null, words: string) =>
    [...(within?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === words || button.getAttribute('aria-label') === words,
    )
  /** One click of the mouse, or of the keys where `detail` is 0. */
  const click = async (button: Element | undefined, detail = 1) => {
    if (!button) throw new Error(`no such button in: ${document.body.textContent}`)
    await act(async () => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    })
    await settle()
  }
  const dialog = () => document.querySelector('[role="alertdialog"]')
  const note = () => document.querySelector('#note')
  const of = (title: string) => find(document.getElementById(idOf(title)), `Mark “${title}” as done`)
  return {
    ...{ engine, problems, settle, click, of },
    /** After the user had the time to look. */
    press: async (title: string) => {
      later(MEANT_MS + 1)
      await click(of(title))
    },
    answer: async (words: string) => {
      later(MEANT_MS + 1)
      await click(find(dialog(), words))
    },
    onNote: (words: string) => click(find(note(), words)),
    menu: (title: string) =>
      [...document.querySelectorAll(`#${idOf(title)} .menu`)].map(({ textContent }) => textContent),
    pick: (title: string, words: string) => click(find(document.getElementById(idOf(title)), words)),
    asks: () => dialog()?.textContent ?? null,
    says: () => note()?.querySelector('[role="status"]')?.textContent ?? null,
    sent: (method: string) => engine.asked.flatMap(([name, params]) => (name === method ? [params] : [])),
  }
}

test('a quiet task is done with one press, without a question, and Undo gives it back with what it asked', async () => {
  const window = await windowOf([one('Filter'), one('Search')])
  await window.press('Filter')
  expect(window.engine.asked).toEqual([['chat.done', { chatIds: ['c-Filter'] }]])
  expect([window.asks(), window.says()]).toEqual([null, '“Filter” is marked as done. UndoOK'])
  // Its button is gone with it, and the menu has the way back.
  expect([window.of('Filter'), window.menu('Filter')]).toEqual([undefined, ['Mark as not done']])
  const { at } = window.engine.tasks[0]?.chat.enough ?? { at: 0 }
  await window.onNote('Undo')
  expect(window.sent('chat.notDone')).toEqual([{ chats: [{ id: 'c-Filter', at }] }])
  expect(window.says()).toBe('“Filter” is as it was before. OK')
  expect([window.of('Filter') !== undefined, window.menu('Filter')]).toEqual([true, [MARK_DONE]])
  expect(window.problems).toEqual([])
})

test('where something runs it asks once what ends, and nothing is done by closing that', async () => {
  const window = await windowOf([one('Slides')])
  window.engine.runs.set('c-Slides', { ends: ['“Render the video”, for which its agent waits'], turnId: 't-9' })
  await window.press('Slides')
  expect(window.asks()).toContain('Mark “Slides” as done?')
  expect(window.asks()).toContain('This ends now, and Undo does not start it again:')
  expect(window.asks()).toContain('“Render the video”, for which its agent waits')
  // The keys are on the way out: an Enter that was meant for something else ends nothing.
  expect(document.activeElement?.textContent).toBe('Cancel')
  await window.answer('Cancel')
  expect([window.asks(), window.says(), window.sent('chat.done').length]).toEqual([null, null, 1])

  await window.press('Slides')
  await window.answer(MARK_DONE)
  expect(window.sent('chat.done').at(-1)).toEqual({ chatIds: ['c-Slides'], ends: ['t-9'] })
  expect([window.asks(), window.says()]).toEqual([null, '“Slides” is marked as done. UndoOK'])
  await window.onNote('Undo')
  expect(window.says()).toBe('“Slides” is as it was before. What ended with it starts when you write there. OK')
})

test('it asks again only where something else runs by then', async () => {
  const window = await windowOf([one('Slides')])
  window.engine.runs.set('c-Slides', { ends: ['Its checks'], turnId: 't-1' })
  await window.press('Slides')
  // Meanwhile its checks ended, and its agent began with something else.
  window.engine.runs.set('c-Slides', { ends: ['Its agent, in the middle of its work'], turnId: 't-2' })
  await window.answer(MARK_DONE)
  expect(window.asks()).toContain('Its agent, in the middle of its work')
  expect(window.says()).toBeNull()
  await window.answer(MARK_DONE)
  expect(window.sent('chat.done').at(-1)).toEqual({ chatIds: ['c-Slides'], ends: ['t-1', 't-2'] })
  expect([window.asks(), window.says()]).toEqual([null, '“Slides” is marked as done. UndoOK'])
})

const family = () => {
  const main = one('Shop')
  return [main, below(main, one('Filter')), below(main, one('Search'))]
}

test('a main chat says which of its tasks are not done, and these go on where the user wants that', async () => {
  const window = await windowOf(family())
  await window.press('Shop')
  expect(window.asks()).toContain('2 tasks that it split off are not done yet:')
  expect(window.asks()).toContain('“Only this one” leaves those as they are.')
  await window.answer('Only this one')
  const only = { chatIds: ['c-Shop'], ends: [], goOnChatIds: ['c-Filter', 'c-Search'] }
  expect(window.sent('chat.done').at(-1)).toEqual(only)
  expect(window.says()).toBe('“Shop” is marked as done. UndoOK')
  expect(window.engine.tasks.map(({ chat }) => chat.enough !== undefined)).toEqual([true, false, false])
})

test('or they are done with it, and one Undo brings back all of them', async () => {
  const window = await windowOf(family())
  await window.press('Shop')
  await window.answer('Mark all 3 as done')
  expect(window.sent('chat.done').at(-1)).toEqual({ chatIds: ['c-Shop', 'c-Filter', 'c-Search'], ends: [] })
  expect(window.says()).toBe('3 tasks are marked as done. UndoOK')
  await window.onNote('Undo')
  expect(window.sent('chat.notDone')).toMatchObject([
    { chats: [{ id: 'c-Shop' }, { id: 'c-Filter' }, { id: 'c-Search' }] },
  ])
  expect(window.engine.tasks.every(({ chat }) => chat.enough === undefined)).toBe(true)
})

test('one that stays done after an Undo of several is named, and nobody reads that all of it is back', async () => {
  const window = await windowOf(family())
  await window.press('Shop')
  await window.answer('Mark all 3 as done')
  window.engine.leaves.set('c-Search', 'You went on there since')
  await window.onNote('Undo')
  expect(window.says()).toContain('The others are as they were before.')
  expect(window.says()).not.toContain('All of it')
  expect(document.querySelector('#note')?.textContent).toContain('Search')
})

test('a main chat that is done has only the way back, also while one of its tasks needs them', async () => {
  const [main, own] = family()
  if (!main || !own) throw new Error('no family')
  const marked = { ...main, chat: { ...main.chat, enough: { at: NOW, left: [] } } }
  const window = await windowOf([marked, own])
  expect([window.of('Shop'), window.menu('Shop')]).toEqual([undefined, ['Mark as not done']])
  expect([window.of('Filter') !== undefined, window.menu('Filter')]).toEqual([true, [MARK_DONE]])
})

test('a double click is one press, and its second half is none for the row that came into that place', async () => {
  const window = await windowOf([one('A'), one('B'), one('C')])
  let goes = () => {}
  window.engine.holds = () =>
    new Promise((resolve) => {
      goes = resolve
    })
  later(MEANT_MS + 1)
  await window.click(window.of('A'), 1)
  // While it is on its way a second press asks for nothing, and the button keeps the keys: one that is off loses them.
  const button = window.of('A') as HTMLButtonElement
  expect([button.disabled, button.getAttribute('aria-busy')]).toEqual([false, 'true'])
  await window.click(button, 2)
  later(MEANT_MS + 1)
  await window.click(button, 1)
  await window.click(button, 0)
  await window.click(window.of('B'), 2)
  expect(window.sent('chat.done')).toEqual([{ chatIds: ['c-A'] }])
  await act(async () => goes())
  await window.settle()
  expect(window.says()).toBe('“A” is marked as done. UndoOK')

  // A moment later the row of A is gone, and B is where it was: a press that was still for A is not for B.
  later(MEANT_MS - 1)
  await window.click(window.of('B'), 1)
  expect(window.sent('chat.done').length).toBe(1)
  // The keys press what has the focus, wherever it stands.
  await window.click(window.of('B'), 0)
  expect(window.sent('chat.done').at(-1)).toEqual({ chatIds: ['c-B'] })
  await act(async () => goes())
  await window.settle()
  later(MEANT_MS + 1)
  await window.click(window.of('C'), 1)
  expect(window.sent('chat.done').at(-1)).toEqual({ chatIds: ['c-C'] })
  await act(async () => goes())
  await window.settle()
})

test('pressed in two places at once it is done once, and only the one that did it says so', async () => {
  const window = await windowOf([one('A'), one('B')])
  let goes = () => {}
  window.engine.holds = () =>
    new Promise((resolve) => {
      goes = resolve
    })
  await window.press('A')
  // Another window of theirs is a moment faster.
  act(() => void window.engine.marks('c-A'))
  await act(async () => goes())
  await window.settle()
  expect([window.says(), window.asks(), window.problems]).toEqual([null, null, []])
  expect([window.of('A'), window.menu('A')]).toEqual([undefined, ['Mark as not done']])
})

test('what the engine finds out a moment later stands in the same line: its pull request and its files', async () => {
  const window = await windowOf([one('Filter', { pulls: [pull(12, 'red')] }), one('Search')])
  await window.press('Filter')
  expect(window.says()).toBe('“Filter” is marked as done. UndoOK')
  const { at } = window.engine.tasks[0]?.chat.enough ?? { at: 0 }
  const left = ['The pull request #12 is not merged', '2 files are not committed']
  act(() => window.engine.change('c-Filter', { enough: { at, left, files: 2 } }))
  expect(window.says()).toBe(`“Filter” is marked as done. Left as it is: ${left.join('; ')}. UndoOK`)
  // Undo in its chat, or words of theirs there: there is nothing to take back here any more.
  act(() => window.engine.change('c-Filter', { enough: undefined, state: stands('works') }))
  expect(window.says()).toBeNull()
})

test('a line that says something else by now is not taken away', async () => {
  const window = await windowOf([one('A'), one('B')])
  await window.press('A')
  await window.press('B')
  expect(window.says()).toBe('“B” is marked as done. UndoOK')
  act(() => window.engine.change('c-A', { enough: undefined, state: stands('needs') }))
  expect(window.says()).toBe('“B” is marked as done. UndoOK')
})

test('in its own chat the window says nothing that the line there says, and the keys go where they are told', async () => {
  const onMarked = vi.fn()
  const window = await windowOf([one('A')], { here: true, onPress: () => onMarked })
  const { lastElementChild: row } = document.body.firstElementChild ?? document.body
  later(MEANT_MS + 1)
  // Nobody has to hear there which task it is.
  await window.click(row?.querySelector(`[aria-label="${MARK_DONE}"]`) ?? undefined)
  expect(window.sent('chat.done')).toEqual([{ chatIds: ['c-A'] }])
  expect([onMarked.mock.calls.length, window.says()]).toEqual([1, null])
})

test('why one could not be marked is said, and nothing else is said of it', async () => {
  const onMarked = vi.fn()
  const window = await windowOf([one('A')], { onPress: () => onMarked })
  window.engine.leaves.set('c-A', 'Vecdo Bot goes on until you stop it or turn it off.')
  await window.press('A')
  expect(window.says()).toContain('Vecdo Bot goes on until you stop it or turn it off.')
  expect(window.says()).not.toContain('is marked as done')
  expect([window.says()?.includes('Undo'), onMarked.mock.calls.length]).toEqual([false, 0])
  // And what failed altogether stands where the window says such things.
  window.engine.fails = 'The engine is too old for this.'
  await window.press('A')
  expect(window.problems).toEqual(['The engine is too old for this.'])
  expect(window.of('A')?.hasAttribute('aria-busy')).toBe(false)
})

test('an Undo that fails says so and can be pressed again', async () => {
  const window = await windowOf([one('A')])
  await window.press('A')
  window.engine.fails = 'The disk is full'
  await window.onNote('Undo')
  expect(window.says()).toBe('It could not be taken back. The disk is full. UndoOK')
  window.engine.fails = null
  await window.onNote('Undo')
  expect(window.says()).toBe('“A” is as it was before. OK')
  expect(window.engine.tasks[0]?.chat.enough).toBeUndefined()
})
