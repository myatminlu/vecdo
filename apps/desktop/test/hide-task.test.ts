// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { type Project, RequestError, type TaskLosses } from '@vecdo/protocol'
import { act, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { MenuRow } from '../src/renderer/parts/Menu.tsx'
import type { Task } from '../src/renderer/shell/plan.ts'
import type { WindowNote } from '../src/renderer/shell/WindowNote.tsx'
import { HOUR, NOW, over, task, waits, works } from './board-tasks.ts'
import { stands } from './states.ts'

// Hide, Show again, Archive and Restore as the user presses them in the menu of a task: what the engine is asked, what is
// said afterwards with the way back, and what they read before files would go for good. That the engine archives nothing
// with such files by itself is in apps/engine/test/archive-losses.test.ts.

const load = async () => ({
  ...(await import('../src/renderer/shell/hiding.ts')),
  ...(await import('../src/renderer/shell/manage.tsx')),
  ...(await import('../src/renderer/shell/WindowNote.tsx')),
  ...(await import('../src/renderer/shell/TitleBar.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  vi.useRealTimers()
})

const project = (id: string, name: string, hiddenAt: number | null = null): Project => ({
  ...{ id, name, path: `/${id}`, git: true, branch: 'main', createdAt: 0, usedAt: 1, hiddenAt },
  ...{ repositories: [], access: 'guarded', computer: false },
})
const hide = (one: Task, at = NOW, needs = false): Task => ({
  ...one,
  workspace: { ...one.workspace, hiddenAt: at, hiddenNeeds: needs },
})
const archived = (one: Task): Task => ({ ...one, workspace: { ...one.workspace, archivedAt: NOW } })
const lead = (of: Task, one: Task): Task => ({ ...one, workspace: { ...one.workspace, leadChatId: of.chat.id } })

type Manage = ReturnType<Awaited<ReturnType<typeof load>>['useManage']>

/** The dialogs of the menu and the line that says what was done, as the window puts them. */
function Window({
  of,
  hand,
}: {
  of: Omit<Parameters<Awaited<ReturnType<typeof load>>['useManage']>[0], 'onNote'>
  hand: (manage: Manage) => void
}): ReactNode {
  const [note, setNote] = useState<WindowNote | null>(null)
  const manage = app.useManage({ ...of, onNote: setNote })
  hand(manage)
  return createElement(
    'div',
    null,
    note && createElement(app.NoteLine, { note, onClose: () => setNote(null) }),
    manage.dialog,
  )
}

/** The engine as this window needs it: what each task would lose, and what it refuses. */
interface Engine {
  losses?: Record<string, TaskLosses[]>
  refuses?: Record<string, string>
}

/** The menu of tasks as the window has it, with its dialogs and the line that says what was done. */
async function windowWith(tasks: Task[], { losses = {}, refuses = {} }: Engine = {}, open: Task | null = null) {
  const asked: [string, unknown][] = []
  const problems: string[] = []
  const [gone, opened] = [vi.fn(), vi.fn()]
  const client = {
    request: async (method: string, params: { id?: string; workspaceIds?: string[]; losing?: string[] | null }) => {
      asked.push([method, params])
      if (refuses[method]) throw new RequestError('invalid', refuses[method])
      if (method === 'workspace.archive') {
        const lost = losses[params.id ?? '']?.[0]
        const named = params.losing === null || lost?.names.every((name) => params.losing?.includes(name))
        if (lost && !(lost.known && named) && params.losing !== null)
          throw new RequestError('invalid', 'Files would go for good')
      }
      if (method === 'workspace.losses') {
        const [id = ''] = params.workspaceIds ?? []
        const own = losses[id] ?? []
        return [(own.length > 1 ? own.shift() : own[0]) ?? { workspaceId: id, names: [], known: true }]
      }
      // The engine says to which tasks it was done: with those that a main chat split off.
      if (method === 'workspace.hide')
        return tasks
          .filter(
            ({ workspace }) =>
              params.workspaceIds?.includes(workspace.id) ||
              params.workspaceIds?.some(
                (id) => tasks.find((one) => one.workspace.id === id)?.chat.id === workspace.leadChatId,
              ),
          )
          .map(({ workspace }) => workspace)
      return {}
    },
  } as unknown as EngineClient
  let manage: Manage | null = null
  const of = {
    ...{ client, projects: [project('shop', 'ဆိုင်'), project('app', 'mobile-app', 5)], tasks, unreadTasks: [] },
    ...{ seeing: [], onMarkRead: () => {}, onMarkUnread: () => {}, onMarkAllRead: () => {} },
    ...{ onProblem: (problem: string) => problems.push(problem), onTaskGone: gone, onProjectGone: () => {} },
    ...{ onCleanUp: () => {}, onDelete: vi.fn(), openIds: open ? [open.workspace.id] : [], onOpen: opened },
  }
  const hand = (now: Manage) => {
    manage = now
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(createElement(Window, { of, hand })))
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
  const rows = (one: Task): MenuRow[] => manage?.taskRows(one) ?? []
  const button = (words: string) =>
    [...document.querySelectorAll('button')].find(({ textContent }) => textContent === words)
  return {
    ...{ asked, problems, gone, opened, rows, button },
    names: (one: Task) => rows(one).map(({ name }) => name),
    pick: async (one: Task, name: string) => {
      const row = rows(one).find((each) => each.name === name)
      if (!row) throw new Error(`no "${name}" in ${rows(one).map((each) => each.name)}`)
      await act(async () => row.onPick?.())
      await settle()
    },
    press: async (words: string) => {
      const found = button(words)
      if (!found) throw new Error(`no "${words}" in: ${document.body.textContent}`)
      await act(async () => found.click())
      await settle()
    },
    restore: (one: Task) => act(async () => manage?.restore(one)),
    note: () => document.querySelector('[role="status"]')?.textContent ?? null,
    dialog: () => document.querySelector('[role="alertdialog"]'),
    /** What was asked of the engine, by its method. */
    sent: (method: string) => asked.flatMap(([name, params]) => (name === method ? [params] : [])),
  }
}

describe('Hide', () => {
  test('is in the menu of every task that is not archived, and the way back in that of a hidden one', async () => {
    const before = NOW - 2 * HOUR
    const [plain, away, back, gone] = [
      works('Plain'),
      hide(works('Away')),
      // It came to need the user after that, so the lists have it meanwhile.
      hide(waits('Back', 'Which?'), before),
      archived(hide(over('Gone'))),
    ]
    const { names, rows } = await windowWith([plain, away, back, gone])
    const own = (one: Task) => names(one).filter((name) => /hid|show|keep|archive|restore/i.test(name))
    expect([plain, away, back, gone].map(own)).toEqual([
      ['Hide', 'Archive'],
      ['Show again', 'Archive'],
      ['Keep in the lists', 'Hide again', 'Archive'],
      ['Restore'],
    ])
    // What each of the two does is said before it is pressed.
    expect(rows(plain).find(({ key }) => key === 'hide')?.title).toContain('Nothing of it stops or goes')
    expect(rows(plain).find(({ key }) => key === 'archive')?.title).toContain('Its folder goes')
  })

  test('takes the task with those that it split off out of the lists and the tabs, and Undo brings all of it back', async () => {
    const main = works('Pay')
    const [one, two] = [lead(main, works('Card')), lead(main, over('Cash'))]
    const { pick, press, sent, note, gone, opened, asked } = await windowWith([main, one, two], {}, main)
    await pick(main, 'Hide')
    // Nothing else is asked of the engine: no pause, no stop and no archive.
    expect(asked).toEqual([['workspace.hide', { workspaceIds: ['w-Pay'], hidden: true }]])
    // At once, so that nothing of it is on the screen for a moment.
    expect(gone.mock.calls).toEqual([['w-Pay', 'w-Card', 'w-Cash']])
    expect(note()).toBe('“Pay” and its 2 tasks are hidden. UndoOK')
    await press('Undo')
    // Each as it was before, and nothing that would go along with them otherwise.
    const ids = ['w-Pay', 'w-Card', 'w-Cash']
    const was = ids.map((workspaceId) => ({ workspaceId, hiddenAt: null }))
    expect(sent('workspace.hide').at(-1)).toEqual({ workspaceIds: ids, hidden: false, was })
    // It was on the screen, so it is there again, where it was.
    expect(opened).toHaveBeenCalledExactlyOnceWith('w-Pay', true)
    expect(note()).toBeNull()
  })

  test('and Undo opens nothing that was not on the screen', async () => {
    const [one, other] = [works('Pay'), works('Ship')]
    const { pick, press, opened } = await windowWith([one, other], {}, other)
    await pick(one, 'Hide')
    await press('Undo')
    expect(opened).not.toHaveBeenCalled()
  })

  test('is taken back with one press later too, which can be undone as well and closes no tab', async () => {
    // Since when, and that it needed the user already, comes back with it.
    const away = hide(works('Pay'), NOW - HOUR, true)
    const { pick, press, sent, note, gone } = await windowWith([away], {}, away)
    await pick(away, 'Show again')
    expect(sent('workspace.hide')).toEqual([{ workspaceIds: ['w-Pay'], hidden: false }])
    expect([note(), gone.mock.calls.length]).toEqual(['“Pay” is in the lists again. UndoOK', 0])
    await press('Undo')
    const was = [{ workspaceId: 'w-Pay', hiddenAt: NOW - HOUR, hiddenNeeds: true }]
    expect(sent('workspace.hide').at(-1)).toEqual({ workspaceIds: ['w-Pay'], hidden: true, was })
  })

  test('of a task whose project is hidden too says why the sidebar still has it not, with the way to change that', async () => {
    const away = hide(works('Pay', { in: 'app' }))
    const { pick, press, sent, note } = await windowWith([away])
    await pick(away, 'Show again')
    expect(note()).toBe(
      '“Pay” is in the lists again. The sidebar does not show it, because its project mobile-app is hidden. Show the projectOK',
    )
    await press('Show the project')
    expect(sent('project.hide')).toEqual([{ id: 'app', hidden: false }])
  })

  test('says what went wrong, and nothing where the task is gone meanwhile', async () => {
    const one = works('Pay')
    const refused = await windowWith([one], { refuses: { 'workspace.hide': 'The engine is not there' } })
    await refused.pick(one, 'Hide')
    expect([refused.problems, refused.note(), refused.gone.mock.calls]).toEqual([['The engine is not there'], null, []])
    // Archived in another window while this menu was open: it was done to none.
    const none = await windowWith([])
    await none.pick(one, 'Hide')
    expect([none.problems, none.note()]).toEqual([[], null])
  })
})

test('how tasks were hidden is told of each by itself, and one that the app does not know was not hidden', () => {
  const main = hide(over('Main'), 3, true)
  const all = [main, hide(lead(main, over('Own')), 2), over('Shown')]
  expect(app.howHidden(['w-Own', 'w-Main', 'w-Shown', 'w-Gone'], all)).toEqual([
    { workspaceId: 'w-Own', hiddenAt: 2, hiddenNeeds: false },
    { workspaceId: 'w-Main', hiddenAt: 3, hiddenNeeds: true },
    { workspaceId: 'w-Shown', hiddenAt: null },
    { workspaceId: 'w-Gone', hiddenAt: null },
  ])
})

describe('Archive', () => {
  const ENV: TaskLosses = { workspaceId: 'w-Pay', names: ['.env', 'data/'], known: true }

  test('of a task that loses nothing is as quick as before: one request, and Undo', async () => {
    const one = over('Pay')
    const { pick, press, asked, note, gone, opened, dialog } = await windowWith([one], {}, one)
    await pick(one, 'Archive')
    expect(asked).toEqual([['workspace.archive', { id: 'w-Pay' }]])
    expect([dialog(), note()]).toEqual([null, '“Pay” is archived. UndoOK'])
    expect(gone).toHaveBeenCalledExactlyOnceWith('w-Pay')
    await press('Undo')
    expect(asked.slice(1)).toEqual([['workspace.restore', { id: 'w-Pay' }]])
    expect(opened).toHaveBeenCalledExactlyOnceWith('w-Pay', true)
  })

  test('taken back leaves a task hidden that was hidden before', async () => {
    const one = hide(over('Pay'), NOW - HOUR)
    const { pick, press, asked } = await windowWith([one])
    await pick(one, 'Archive')
    await press('Undo')
    const was = [{ workspaceId: 'w-Pay', hiddenAt: NOW - HOUR, hiddenNeeds: false }]
    expect(asked.slice(1)).toEqual([
      ['workspace.restore', { id: 'w-Pay' }],
      ['workspace.hide', { workspaceIds: ['w-Pay'], hidden: true, was }],
    ])
  })

  test('names the files that would go for good first, and Hide keeps all of them', async () => {
    const one = over('Pay')
    const { pick, press, sent, note, gone, dialog } = await windowWith([one], { losses: { 'w-Pay': [ENV] } }, one)
    await pick(one, 'Archive')
    // Nothing happened yet.
    expect([note(), gone.mock.calls.length]).toEqual([null, 0])
    expect(dialog()?.getAttribute('aria-label')).toBe('Archive “Pay” without these files?')
    expect([...(dialog()?.querySelectorAll('li') ?? [])].map(({ textContent }) => textContent)).toEqual([
      '.env',
      'data/',
    ])
    expect(dialog()?.textContent).toContain(
      'Vecdo keeps no copy of them. The folder of the task goes, and these go for good with it:',
    )
    // An Enter that is pressed without reading loses nothing.
    expect(document.activeElement?.textContent).toBe('Hide instead')
    await press('Hide instead')
    expect(sent('workspace.hide')).toEqual([{ workspaceIds: ['w-Pay'], hidden: true }])
    expect(sent('workspace.archive')).toEqual([{ id: 'w-Pay' }])
    expect([dialog(), note()]).toEqual([null, '“Pay” is hidden. UndoOK'])
  })

  test('without them is a press of its own, which names exactly these, and what comes back is not called Undo', async () => {
    const one = over('Pay')
    const { pick, press, sent, note, button } = await windowWith([one], { losses: { 'w-Pay': [ENV] } })
    await pick(one, 'Archive')
    await press('Archive anyway')
    expect(sent('workspace.archive').at(-1)).toEqual({ id: 'w-Pay', losing: ['.env', 'data/'] })
    expect(note()).toBe('“Pay” is archived, without .env, data/. RestoreOK')
    expect(button('Undo')).toBeUndefined()
  })

  test('asks once more when there is another file by then, and only what stood there may go', async () => {
    const one = over('Pay')
    const more = { ...ENV, names: ['.env', 'data/', 'notes.sqlite'] }
    const { pick, press, sent, dialog } = await windowWith([one], { losses: { 'w-Pay': [ENV, more, more] } })
    await pick(one, 'Archive')
    await press('Archive anyway')
    expect(dialog()?.textContent).toContain('notes.sqlite')
    await press('Cancel')
    expect(dialog()).toBeNull()
    expect(sent('workspace.archive')).toEqual([{ id: 'w-Pay' }, { id: 'w-Pay', losing: ['.env', 'data/'] }])
  })

  test('says when nobody can tell what would go, and does it only then for whatever is there', async () => {
    const one = over('Pay')
    const unread = { workspaceId: 'w-Pay', names: [], known: false }
    const { pick, press, sent, dialog, note } = await windowWith([one], { losses: { 'w-Pay': [unread] } })
    await pick(one, 'Archive')
    expect(dialog()?.getAttribute('aria-label')).toBe('Archive “Pay”, whose folder Vecdo cannot read?')
    await press('Archive anyway')
    expect(sent('workspace.archive').at(-1)).toEqual({ id: 'w-Pay', losing: null })
    expect(note()).toBe('“Pay” is archived. RestoreOK')
  })

  test('of a task that is hidden already offers to keep it so, which asks nothing of the engine', async () => {
    const one = hide(over('Pay'))
    const { pick, press, asked, dialog } = await windowWith([one], { losses: { 'w-Pay': [ENV] } })
    await pick(one, 'Archive')
    const before = asked.length
    await press('Keep it hidden')
    expect([dialog(), asked.length]).toEqual([null, before])
  })

  test('that is refused for another reason says that one, and no dialog speaks of files', async () => {
    const one = over('Pay')
    const why = 'A program runs in its folder'
    const { pick, problems, dialog, gone } = await windowWith([one], { refuses: { 'workspace.archive': why } })
    await pick(one, 'Archive')
    expect([problems, dialog(), gone.mock.calls]).toEqual([[why], null, []])
  })

  test('shows names as they are, and cuts a very long list', async () => {
    const evil = '<img src=x onerror=alert(1)>.env'
    const names = [evil, ...Array.from({ length: 60 }, (_, n) => `data-${n}.db`)]
    const one = over('Pay')
    const { pick, dialog } = await windowWith([one], { losses: { 'w-Pay': [{ ...ENV, names }] } })
    await pick(one, 'Archive')
    const lines = [...(dialog()?.querySelectorAll('li') ?? [])].map(({ textContent }) => textContent)
    expect([lines[0], lines.length, lines.at(-1)]).toEqual([evil, 41, 'and 21 more'])
    expect(document.querySelector('img')).toBeNull()
  })
})

describe('Restore', () => {
  test('says that the task is there again, and opens it with a press', async () => {
    const one = archived(over('Pay'))
    const { pick, press, note, sent, opened } = await windowWith([one])
    await pick(one, 'Restore')
    expect(sent('workspace.restore')).toEqual([{ id: 'w-Pay' }])
    expect(note()).toBe('“Pay” is restored. OpenOK')
    expect(opened).not.toHaveBeenCalled()
    await press('Open')
    expect(opened).toHaveBeenCalledExactlyOnceWith('w-Pay')
  })

  test('of a task whose project is hidden says why the sidebar still has it not, with the way to change that', async () => {
    const one = archived(over('Pay', NOW, { in: 'app' }))
    const { restore, press, note, sent } = await windowWith([one])
    await restore(one)
    expect(note()).toBe(
      '“Pay” is restored. The sidebar does not show it, because its project mobile-app is hidden. Show the projectOK',
    )
    await press('Show the project')
    expect(sent('project.hide')).toEqual([{ id: 'app', hidden: false }])
  })

  test('that is not possible says why, and changes nothing', async () => {
    const one = archived(over('Pay'))
    const why = 'Its branch vecdo/pay is open in another folder'
    const { pick, problems, note } = await windowWith([one], { refuses: { 'workspace.restore': why } })
    await pick(one, 'Restore')
    expect([problems, note()]).toEqual([[why], null])
  })
})

describe('the line that says what was done', () => {
  const line = async (note: WindowNote) => {
    vi.useFakeTimers()
    const closed = vi.fn()
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    unmounts.push(() => act(() => root.unmount()))
    await act(async () => root.render(createElement(app.NoteLine, { note, onClose: closed })))
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    const point = (kind: 'over' | 'out') =>
      act(async () => {
        const element = document.querySelector('[role="status"]')
        element?.dispatchEvent(new MouseEvent(`pointer${kind}`, { bubbles: true, relatedTarget: document.body }))
      })
    return { closed, wait, point }
  }

  test('goes by itself where it offers something, but never from under the pointer', async () => {
    const { closed, wait, point } = await line({ words: 'Hidden.', action: { name: 'Undo', onPick: () => {} } })
    await wait(10_000)
    await point('over')
    await wait(60_000)
    expect(closed).not.toHaveBeenCalled()
    await point('out')
    await wait(11_000)
    expect(closed).not.toHaveBeenCalled()
    await wait(2_000)
    expect(closed).toHaveBeenCalledOnce()
  })

  test('stays until it is read where it offers nothing', async () => {
    const { closed, wait } = await line({ words: 'vecdo/pay stays in the repository.' })
    await wait(10 * 60_000)
    expect(closed).not.toHaveBeenCalled()
  })
})

test('the title of a hidden task has the mark, which shows it again with one press', async () => {
  const shown = vi.fn()
  const draw = async (hidden?: { words: string; onShow: () => void }) => {
    document.body.replaceChildren()
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    unmounts.push(() => act(() => root.unmount()))
    await act(async () =>
      root.render(
        createElement(app.TitleBar, {
          ...{ kind: 'task', projectIcon: '', project: 'ဆိုင်', title: 'Pay', branch: null },
          ...(hidden ? { hidden } : {}),
        }),
      ),
    )
    return document.querySelector<HTMLButtonElement>('button[aria-label*="Show it again"]')
  }
  expect(await draw()).toBeNull()
  const mark = await draw({ words: 'Hidden', onShow: shown })
  expect([mark?.title, mark?.getAttribute('aria-label')]).toEqual([
    'Hidden. Press to show it again.',
    'Hidden. Show it again',
  ])
  await act(async () => mark?.click())
  expect(shown).toHaveBeenCalledOnce()
})

test('a task that a problem stopped after it was hidden says so in its mark', async () => {
  const { hiddenWords } = await import('../src/renderer/shell/hiding.ts')
  const failed = hide(task('Pay', stands('problem', { what: 'Failed', at: NOW })), NOW - HOUR)
  expect(hiddenWords(failed)).toBe('Hidden, and here again because a problem stopped it')
})
