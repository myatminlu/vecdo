// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Chat, FinishedTask, Project, TaskState, Workspace } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import {
  cleanUpScope,
  finishedText,
  goesForGood,
  mayBeMerged,
  reasonOf,
  sizeText,
  stillFinished,
  workingText,
} from '../src/renderer/shell/clean-up-plan.ts'
import { type CleanUpSort, inOrder, sortedIds } from '../src/renderer/shell/clean-up-sort.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { NO_DATA } from '../src/renderer/state/engine-state.ts'
import { asking, stands } from './states.ts'

// Cleaning up finished tasks: what is ticked by itself, what the user is told before something goes for good, and that
// nothing goes before they press the button. A task that they hid is never ticked, and what is ticked can be hidden.

let CleanUpTasks: typeof import('../src/renderer/shell/CleanUpTasks.tsx').CleanUpTasks
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // The menu keeps its lit row in view, which jsdom cannot.
  Element.prototype.scrollIntoView = () => {}
  CleanUpTasks = (await import('../src/renderer/shell/CleanUpTasks.tsx')).CleanUpTasks
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const shop: Project = {
  ...{ id: crypto.randomUUID(), name: 'Shop', path: '/Users/me/Shop', git: true, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
}

function task(title: string, found: Partial<FinishedTask> = {}) {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: shop.id, name: title, branch: `vecdo/${title}`, path: `/tmp/${title}` },
    ...{ base: null, copy: false, repositories: [], leadChatId: null, automationId: null, createdAt: 0 },
    archivedAt: null,
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title, createdAt: 0, lastTurn: null, lastSeq: 1 },
    ...{ readSeq: 1, status: 'finished', waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  const finished: FinishedTask = {
    ...{ workspaceId: workspace.id, bytes: 1_000_000_000, finished: true, changed: true, commits: 0, files: 0 },
    ...{ onlyHere: [], terminal: false, cutOff: false, leads: 0, unknown: false, usedAt: 0 },
    ...found,
  }
  return { workspace, chat, finished }
}

/** What the engine waits with until the test lets it go on, and what its server says is merged meanwhile. */
interface Engine {
  /** What git says here (`quick`). */
  here?: Promise<void>
  /** What the servers say, for the tasks that have commits. */
  server?: Promise<void>
  sizes?: Promise<void>
  /** Until a task has gone. */
  archive?: Promise<void>
  /** The tasks whose commits the server knows to be merged. */
  merged?: string[]
}

async function show(tasks: ReturnType<typeof task>[], refuse: string[] = [], engine: Engine = {}) {
  const asked: [string, unknown][] = []
  const gone = vi.fn()
  const hid = vi.fn()
  const closed = vi.fn()
  const client = {
    request: async (method: string, params: { id?: string; quick?: boolean; workspaceIds?: string[] }) => {
      asked.push([method, params])
      if (method === 'storage.finished') {
        // Like the engine: without sizes, which come later, and the server only for the tasks that were named.
        const found = tasks.map(({ finished }) => ({ ...finished, bytes: 0 }))
        if (params.quick) {
          await engine.here
          return { tasks: found, working: 1 }
        }
        await engine.server
        const settled = found
          .filter(({ workspaceId }) => params.workspaceIds?.includes(workspaceId))
          .map((one) => (engine.merged?.includes(one.workspaceId) ? { ...one, finished: true, commits: 0 } : one))
        return { tasks: settled, working: 1 }
      }
      if (method === 'storage.sizes') {
        await engine.sizes
        const sizes = tasks
          .filter(({ workspace }) => params.workspaceIds?.includes(workspace.id))
          .map(({ finished }) => ({ workspaceId: finished.workspaceId, bytes: finished.bytes }))
        return { sizes }
      }
      if (method === 'workspace.archive') await engine.archive
      if (params.id && refuse.includes(params.id)) throw new Error('A program holds its folder')
      return {}
    },
  } as unknown as EngineClient
  const data = {
    ...NO_DATA,
    projects: [shop],
    workspaces: tasks.map(({ workspace }) => workspace),
    chats: tasks.map(({ chat }) => chat),
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () =>
    root.render(
      createElement(CleanUpTasks, { client, data, projectId: null, onHide: hid, onTaskGone: gone, onClose: closed }),
    ),
  )
  const button = (words: string) => {
    const found = [...document.querySelectorAll('button')].find(({ textContent }) => textContent?.startsWith(words))
    if (!found) throw new Error(`no button "${words}" in: ${document.body.textContent}`)
    return found
  }
  const press = (element: HTMLElement) => act(async () => element.click())
  /** Until what the engine was asked has come, and what follows from it was asked and has come too. */
  const settle = async () => {
    for (let round = 0; round < 5; round++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  }
  await settle()
  const box = (title: string) => {
    const row = [...document.querySelectorAll('label')].find(({ textContent }) => textContent?.startsWith(title))
    return row?.querySelector('input') as HTMLInputElement
  }
  const archived = () => asked.filter(([method]) => method === 'workspace.archive').map(([, params]) => params)
  /** The words of a group, like "Finished". */
  const group = (name: string) => document.querySelector(`section[aria-label="${name}"]`)?.textContent ?? ''
  const text = () => document.body.textContent ?? ''
  return { asked, gone, hid, closed, button, press, box, archived, settle, group, text }
}

test('only finished tasks are ticked, and nothing goes before the button', async () => {
  const done = task('Done')
  const open = task('Open', { finished: false, commits: 2, files: 6 })
  const sheet = await show([done, open])
  expect(sheet.box('Done').checked).toBe(true)
  expect(sheet.box('Open').checked).toBe(false)
  expect(sheet.text()).toContain('2 commits not in the main branch · 6 files not committed')
  expect(sheet.archived()).toEqual([])

  await sheet.press(sheet.button('Clean up 1 task · 1.0 GB'))
  expect(sheet.archived()).toEqual([{ id: done.workspace.id }])
  expect(sheet.gone).toHaveBeenCalledExactlyOnceWith(done.workspace.id)
  expect(sheet.text()).toContain('1.0 GB cleaned up')

  await sheet.press(sheet.button('Restore'))
  expect(sheet.asked.at(-1)).toEqual(['workspace.restore', { id: done.workspace.id }])
  expect(sheet.text()).toContain('1 task brought back')
})

test('the list is there at once, and a task of which nothing is known yet can not be ticked', async () => {
  const here = Promise.withResolvers<void>()
  const sizes = Promise.withResolvers<void>()
  const done = task('Done')
  const sheet = await show([done], [], { here: here.promise, sizes: sizes.promise })
  // Before the engine has said anything: the task is listed, and nothing offers it as safe to go.
  expect(sheet.group('Still looking')).toContain('Done')
  expect(sheet.text()).toContain('Looking in git…')
  expect(sheet.box('Done').disabled).toBe(true)
  expect(sheet.box('Done').checked).toBe(false)
  expect(sheet.button('Looking…').disabled).toBe(true)
  expect(sheet.asked).toEqual([['storage.finished', { projectId: shop.id, quick: true }]])

  // Git has said that it is finished: it is ticked and can go, without waiting for its size.
  here.resolve()
  await sheet.settle()
  expect(sheet.group('Finished')).toContain('Done')
  expect(sheet.box('Done').checked).toBe(true)
  expect(sheet.text()).toContain('measuring…')
  expect(sheet.button('Clean up 1 task').textContent).toBe('Clean up 1 task')
  expect(sheet.button('Clean up 1 task').disabled).toBe(false)
  sizes.resolve()
  await sheet.settle()
  expect(sheet.button('Clean up 1 task').textContent).toBe('Clean up 1 task · 1.0 GB')
  expect(sheet.asked.at(-1)).toEqual(['storage.sizes', { workspaceIds: [done.workspace.id] }])
})

test('a task that only its commits keep open waits for its server, and is ticked only once they are merged there', async () => {
  const server = Promise.withResolvers<void>()
  const pushed = task('Pushed', { finished: false, commits: 3 })
  const local = task('Local', { finished: false, commits: 1 })
  const mixed = task('Mixed', { finished: false, commits: 2, files: 1 })
  const sheet = await show([pushed, local, mixed], [], { server: server.promise, merged: [pushed.workspace.id] })
  // Not known yet where they belong: neither can be ticked. One with files of its own is not finished either way.
  expect(sheet.group('Still looking')).toContain('Asking its server whether its 3 commits are merged…')
  expect(sheet.group('Still looking')).toContain('Asking its server whether its commit is merged…')
  expect(sheet.box('Pushed').disabled).toBe(true)
  expect(sheet.box('Local').disabled).toBe(true)
  expect(sheet.group('Look first')).toContain('Mixed')
  expect(sheet.box('Mixed').disabled).toBe(false)
  const ids = [pushed, local, mixed].map(({ workspace }) => workspace.id)
  expect(sheet.asked).toContainEqual(['storage.finished', { workspaceIds: ids, sizes: false }])

  server.resolve()
  await sheet.settle()
  expect(sheet.group('Finished')).toContain('Pushed')
  expect(sheet.box('Pushed').checked).toBe(true)
  expect(sheet.group('Look first')).toContain('Local')
  expect(sheet.group('Look first')).toContain('1 commit not in the main branch')
  expect(sheet.box('Local').checked).toBe(false)
  expect(sheet.box('Local').disabled).toBe(false)
  expect(sheet.group('Still looking')).toBe('')
})

test('a server that cannot be asked leaves a task as it is known here, never as finished', async () => {
  const pushed = task('Pushed', { finished: false, commits: 3 })
  const sheet = await show([pushed], [], { server: Promise.reject(new Error('offline')) })
  expect(sheet.group('Look first')).toContain('3 commits not in the main branch')
  expect(sheet.box('Pushed').checked).toBe(false)
  expect(sheet.button('Clean up').disabled).toBe(true)
})

test('a task in which something is open is never ticked by itself, and says what, with its mark in front of it', async () => {
  const [done, asks, pull] = [
    task('Done'),
    // All of it is merged, so git and its folder would let it go, but it still asks the user something.
    task('Asks', { finished: false, open: 'asks you something' }),
    task('Pull', { finished: false, open: 'checks run on #12', commits: 3 }),
  ]
  done.chat.state = stands('done')
  asks.chat.state = asking('Which green?')
  pull.chat.state = stands('watches', { waitsFor: 'checks', what: 'Checks run on #12' })
  // Its server is asked still, and that its commits are merged there would not make it one that can go.
  const server = Promise.withResolvers<void>()
  const sheet = await show([done, asks, pull], [], { server: server.promise })
  expect([listed('Finished'), listed('Look first'), listed('Still looking')]).toEqual([['Done'], ['Asks', 'Pull'], []])
  expect(['Done', 'Asks', 'Pull'].map((name) => sheet.box(name).checked)).toEqual([true, false, false])
  expect(sheet.group('Look first')).toContain('Asks you something')
  expect(sheet.group('Look first')).toContain('Checks run on #12 · 3 commits not in the main branch')
  const marks = [...document.querySelectorAll('label [role="img"]')].map((mark) => mark.getAttribute('aria-label'))
  expect(marks).toEqual(['Done', 'Needs you', 'Watching'])
  server.resolve()
  await sheet.settle()

  // The user may still take one, and then only that.
  await sheet.press(sheet.box('Done'))
  await sheet.press(sheet.box('Asks'))
  await sheet.press(sheet.button('Clean up 1 task'))
  expect(sheet.archived()).toEqual([{ id: asks.workspace.id }])
})

test('files that go for good are named, also next to the button once the task is ticked', async () => {
  const data = task('Data', { finished: false, onlyHere: ['.env', 'data/'] })
  const sheet = await show([data])
  expect(sheet.text()).toContain('Merged into the main branch')
  expect(sheet.text()).toContain('Only here, goes for good: .env, data/')
  expect(sheet.text()).not.toContain('1 task has files that go for good')
  expect(sheet.button('Clean up').disabled).toBe(true)
  await sheet.press(sheet.box('Data'))
  expect(sheet.text()).toContain('1 task has files that go for good')
  expect(sheet.button('Clean up 1 task').disabled).toBe(false)
})

test('a task that cannot go stays and is named, and the others go', async () => {
  const held = task('Held')
  const free = task('Free')
  const sheet = await show([held, free], [held.workspace.id])
  await sheet.press(sheet.button('Clean up 2 tasks'))
  expect(sheet.gone).toHaveBeenCalledExactlyOnceWith(free.workspace.id)
  expect(sheet.text()).toContain('Held stayed: A program holds its folder')
})

test('the words for what is left in a task', () => {
  const { finished } = task('Any')
  expect(finishedText(finished, false)).toBe('Merged into the main branch')
  expect(finishedText({ ...finished, changed: false }, false)).toBe('It changed nothing')
  expect(reasonOf({ ...finished, files: 1 }, true)).toBe('1 file not in your folder')
  expect(reasonOf({ ...finished, terminal: true, leads: 2 }, false)).toBe(
    'A program runs in its terminal · 2 tasks it split off are still here',
  )
  expect(reasonOf({ ...finished, unknown: true }, false)).toBe('Vecdo could not read its folder')
  expect(reasonOf({ ...finished, changed: false }, false)).toBe('Nothing changed in it yet')
  expect(workingText(1)).toBe('1 task is in the middle of its work and stays')
  expect(workingText(2)).toBe('2 tasks are in the middle of their work and stay')
  expect(goesForGood({ onlyHere: ['a', 'b', 'c', 'd'] })).toBe('Only here, goes for good: a, b and 2 more')
})

test('what the list is made of before the engine has looked, and which tasks the server is asked about', () => {
  const [rests, works, run, archived] = [task('Rests'), task('Works'), task('Run'), task('Archived')]
  works.chat.status = 'waiting'
  run.workspace.automationId = crypto.randomUUID()
  archived.workspace.archivedAt = 1
  const all = [rests, works, run, archived]
  const computer = { ...shop, id: crypto.randomUUID(), git: false, computer: true }
  const chat = { ...task('About my disk').workspace, projectId: computer.id }
  const workspaces = [...all.map(({ workspace }) => workspace), chat]
  const chats = all.map((one) => one.chat)
  const scope = cleanUpScope([shop, computer], workspaces, chats, null)
  expect(scope.resting.map(({ name }) => name)).toEqual(['Rests'])
  expect(scope.working).toBe(1)
  expect(cleanUpScope([shop, computer], workspaces, chats, computer.id).resting).toEqual([])

  const { finished } = rests
  expect(mayBeMerged({ ...finished, finished: false, commits: 2 })).toBe(true)
  expect(mayBeMerged({ ...finished, finished: false, commits: 2, onlyHere: ['.env'] })).toBe(false)
  expect(mayBeMerged({ ...finished, finished: false, commits: 2, cutOff: true })).toBe(false)
  expect(mayBeMerged(finished)).toBe(false)

  const mega = (bytes: number) => `${bytes / 1_000_000} MB`
  expect(sizeText(3_000_000, 2, 2, mega)).toBe('3 MB')
  expect(sizeText(3_000_000, 2, 5, mega)).toBe('over 3 MB')
  expect(sizeText(0, 0, 5, mega)).toBe('')
})

test('a task that was cleaned up, works again or asks something leaves the count of the sidebar at once', () => {
  const [stays, archived, works] = [task('Stays'), task('Archived'), task('Works')]
  archived.workspace.archivedAt = 1
  works.chat.status = 'running'
  const open = (state: TaskState) => {
    const one = task(state.is)
    one.chat.state = state
    return one
  }
  const others = [asking('Which?'), stands('watches'), stands('problem'), stands('stopped'), stands('paused')].map(open)
  const all = [stays, archived, works, ...others]
  const ids = all.map(({ workspace }) => workspace.id)
  const workspaces = all.map(({ workspace }) => workspace)
  const chats = all.map(({ chat }) => chat)
  expect(stillFinished(ids, workspaces, chats)).toEqual([stays.workspace.id])
  // Nor is one that the user hid: they keep it.
  const hidden = workspaces.map((workspace) =>
    workspace.id === stays.workspace.id ? { ...workspace, hiddenAt: 1 } : workspace,
  )
  expect(stillFinished(ids, hidden, chats)).toEqual([])
})

test('a task that the user hid is never ticked, however finished it is, and says that they hid it', async () => {
  const [done, hidden] = [task('Done'), task('Kept')]
  hidden.workspace.hiddenAt = 5
  const sheet = await show([done, hidden])
  expect([listed('Finished'), listed('Look first')]).toEqual([['Done'], ['Kept']])
  expect([sheet.box('Done').checked, sheet.box('Kept').checked]).toEqual([true, false])
  expect(sheet.group('Look first')).toContain('You hid it · Merged into the main branch')
  await sheet.press(sheet.button('Clean up 1 task'))
  expect(sheet.archived()).toEqual([{ id: done.workspace.id }])
  expect(sheet.gone).toHaveBeenCalledExactlyOnceWith(done.workspace.id)
})

test('what is ticked can be hidden instead, and then nothing is archived', async () => {
  const [done, data, hidden] = [task('Done'), task('Data', { finished: false, onlyHere: ['.env'] }), task('Kept')]
  hidden.workspace.hiddenAt = 5
  const sheet = await show([done, data, hidden])
  await sheet.press(sheet.box('Data'))
  // One that is hidden already does not need it again.
  await sheet.press(sheet.box('Kept'))
  await sheet.press(sheet.button('Hide instead'))
  expect(sheet.closed).toHaveBeenCalledOnce()
  expect(sheet.hid.mock.calls.map(([picked]) => (picked as Task[]).map(({ chat }) => chat.title))).toEqual([
    ['Done', 'Data'],
  ])
  expect(sheet.archived()).toEqual([])
})

test('nothing offers to hide while nothing is ticked, or only what is hidden', async () => {
  const hidden = task('Kept')
  hidden.workspace.hiddenAt = 5
  const sheet = await show([hidden])
  expect(() => sheet.button('Hide instead')).toThrow()
  await sheet.press(sheet.box('Kept'))
  expect(() => sheet.button('Hide instead')).toThrow()
  // The user may still have it go, in their own words.
  await sheet.press(sheet.button('Clean up 1 task'))
  expect(sheet.archived()).toEqual([{ id: hidden.workspace.id }])
})

test('one whose folder Vecdo cannot read goes only when the user ticks it, with whatever is in it', async () => {
  const unknown = task('Unread', { finished: false, unknown: true })
  const sheet = await show([unknown])
  expect(sheet.box('Unread').checked).toBe(false)
  await sheet.press(sheet.box('Unread'))
  await sheet.press(sheet.button('Clean up 1 task'))
  expect(sheet.archived()).toEqual([{ id: unknown.workspace.id, losing: null }])
})

const MENU: Record<CleanUpSort, string> = {
  ...{ found: 'By project', newest: 'Newest first', oldest: 'Oldest first' },
  ...{ largest: 'Largest first', smallest: 'Smallest first', az: 'A to Z', za: 'Z to A' },
}

/** The names in a group, from the top. */
const listed = (group: string) =>
  [...document.querySelectorAll(`section[aria-label="${group}"] label`)].map(
    (row) => row.querySelector('[class*="name"]')?.textContent,
  )

async function pick(sheet: Awaited<ReturnType<typeof show>>, sort: CleanUpSort) {
  await sheet.press(document.querySelector('[aria-label^="Sort:"]') as HTMLElement)
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    ({ textContent }) => textContent === MENU[sort],
  )
  if (!row) throw new Error(`no ${MENU[sort]} in the menu`)
  await sheet.press(row)
}

const point = (kind: 'pointerover' | 'pointerout') =>
  act(async () => {
    const list = document.querySelector('section[aria-label]')?.parentElement
    list?.dispatchEvent(new MouseEvent(kind, { bubbles: true, relatedTarget: document.body }))
  })

test('each sort goes by the numbers, both ways round, with what is not known last and equal ones as found', () => {
  const rows = [
    { id: 'none', title: 'T-10 build', usedAt: null, bytes: null },
    { id: 'mid', title: 'T-9 build', usedAt: 200, bytes: 999_000_000 },
    { id: 'big', title: 'ကား', usedAt: 100, bytes: 1_000_000_000 },
    { id: 'zero', title: 'apple', usedAt: 300, bytes: 0 },
    { id: 'same', title: 'T-9 build', usedAt: 200, bytes: 999_000_000 },
    { id: 'last', title: 'ခရီး', usedAt: null, bytes: null },
  ]
  expect(sortedIds(rows, 'found')).toEqual(['none', 'mid', 'big', 'zero', 'same', 'last'])
  expect(sortedIds(rows, 'newest')).toEqual(['zero', 'mid', 'same', 'big', 'none', 'last'])
  expect(sortedIds(rows, 'oldest')).toEqual(['big', 'mid', 'same', 'zero', 'none', 'last'])
  expect(sortedIds(rows, 'largest')).toEqual(['big', 'mid', 'same', 'zero', 'none', 'last'])
  expect(sortedIds(rows, 'smallest')).toEqual(['zero', 'mid', 'same', 'big', 'none', 'last'])
  // Burmese names stand together, in their own order, and T-9 is before T-10.
  expect(sortedIds(rows, 'az')).toEqual(['zero', 'mid', 'same', 'none', 'big', 'last'])
  expect(sortedIds(rows, 'za')).toEqual(['last', 'big', 'none', 'mid', 'same', 'zero'])
  expect(inOrder(['new', 'a', 'newer', 'b'], (id) => id, ['b', 'a'])).toEqual(['b', 'a', 'new', 'newer'])
})

test('sorting moves rows inside their group only, and changes nothing of what is ticked and goes', async () => {
  const small = task('Small', { bytes: 1_000_000, usedAt: 300 })
  const large = task('Large', { bytes: 3_000_000, usedAt: 100 })
  const env = task('Env', { bytes: 9_000_000, usedAt: 400, finished: false, onlyHere: ['.env'] })
  const commit = task('Commit', { bytes: 12_000_000, usedAt: 200, finished: false, files: 1 })
  const sheet = await show([small, large, env, commit])
  expect(listed('Finished')).toEqual(['Small', 'Large'])
  expect(listed('Look first')).toEqual(['Env', 'Commit'])
  // The user leaves one out and takes one that is under Look first.
  await sheet.press(sheet.box('Small'))
  await sheet.press(sheet.box('Env'))
  const orders: [CleanUpSort, string[], string[]][] = [
    ['largest', ['Large', 'Small'], ['Commit', 'Env']],
    ['smallest', ['Small', 'Large'], ['Env', 'Commit']],
    ['oldest', ['Large', 'Small'], ['Commit', 'Env']],
    ['newest', ['Small', 'Large'], ['Env', 'Commit']],
    ['az', ['Large', 'Small'], ['Commit', 'Env']],
    ['za', ['Small', 'Large'], ['Env', 'Commit']],
    ['found', ['Small', 'Large'], ['Env', 'Commit']],
    ['largest', ['Large', 'Small'], ['Commit', 'Env']],
  ]
  for (const [sort, finished, others] of orders) {
    await pick(sheet, sort)
    expect(listed('Finished')).toEqual(finished)
    expect(listed('Look first')).toEqual(others)
    expect(['Small', 'Large', 'Env', 'Commit'].filter((name) => sheet.box(name).checked)).toEqual(['Large', 'Env'])
    // The warning is in the row of its own task.
    const warned = [...document.querySelectorAll('label')].filter((row) => row.textContent?.includes('goes for good'))
    expect(warned.map((row) => row.querySelector('input')?.id)).toEqual([`clean-up-${env.workspace.id}`])
  }
  expect(sheet.archived()).toEqual([])
  await sheet.press(sheet.button('Clean up 2 tasks'))
  // With the names that stood in its row, so nothing else goes for good with it.
  expect(sheet.archived()).toEqual([{ id: large.workspace.id }, { id: env.workspace.id, losing: ['.env'] }])
})

test('the sort is kept for the next time, and sizes sort once all of them are known', async () => {
  localStorage.setItem('vecdo.cleanUp.sort', 'largest')
  const sizes = Promise.withResolvers<void>()
  const tasks = [task('Small', { bytes: 1_000_000 }), task('Large', { bytes: 3_000_000 })]
  const sheet = await show(tasks, [], { sizes: sizes.promise })
  expect(document.querySelector('[aria-label="Sort: Largest first"]')).not.toBeNull()
  expect(sheet.text()).toContain('sorted again once all sizes are known')
  expect(listed('Finished')).toEqual(['Small', 'Large'])
  sizes.resolve()
  await sheet.settle()
  expect(listed('Finished')).toEqual(['Large', 'Small'])
  expect(sheet.text()).not.toContain('sorted again')
  await pick(sheet, 'az')
  expect(localStorage.getItem('vecdo.cleanUp.sort')).toBe('az')
})

test('no row moves under the pointer when the sizes come, only once it has left the list', async () => {
  localStorage.setItem('vecdo.cleanUp.sort', 'largest')
  const sizes = Promise.withResolvers<void>()
  const tasks = [task('Small', { bytes: 1_000_000 }), task('Large', { bytes: 3_000_000 })]
  const sheet = await show(tasks, [], { sizes: sizes.promise })
  await point('pointerover')
  sizes.resolve()
  await sheet.settle()
  expect(listed('Finished')).toEqual(['Small', 'Large'])
  expect(sheet.text()).toContain('sorted again when you leave the list')
  await point('pointerout')
  expect(listed('Finished')).toEqual(['Large', 'Small'])
})

test('no row moves while it cleans up, and the sort waits too', async () => {
  localStorage.setItem('vecdo.cleanUp.sort', 'largest')
  const sizes = Promise.withResolvers<void>()
  const archive = Promise.withResolvers<void>()
  const tasks = [task('Small', { bytes: 1_000_000 }), task('Large', { bytes: 3_000_000 })]
  const sheet = await show(tasks, [], { sizes: sizes.promise, archive: archive.promise })
  await sheet.press(sheet.button('Clean up 2 tasks'))
  sizes.resolve()
  await sheet.settle()
  expect(sheet.text()).toContain('Cleaning up 1 of 2')
  expect(listed('Finished')).toEqual(['Small', 'Large'])
  expect(document.querySelector<HTMLButtonElement>('[aria-label^="Sort:"]')?.disabled).toBe(true)
  archive.resolve()
  await sheet.settle()
  expect(sheet.archived()).toEqual(tasks.map(({ workspace }) => ({ id: workspace.id })))
})

test('the menu works with the keys: Escape closes only it, and the focus is on its button again', async () => {
  const sheet = await show([task('B'), task('A')])
  const button = document.querySelector('[aria-label^="Sort:"]') as HTMLElement
  const key = (name: string) =>
    act(async () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      ),
    )
  await sheet.press(button)
  expect(document.activeElement?.getAttribute('role')).toBe('menu')
  await key('Escape')
  expect(document.querySelector('[role="menu"]')).toBeNull()
  expect(sheet.closed).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(button)

  await sheet.press(button)
  for (let row = 0; row < 6; row++) await key('ArrowDown')
  await key('Enter')
  expect(button.getAttribute('aria-label')).toBe('Sort: A to Z')
  expect(listed('Finished')).toEqual(['A', 'B'])
  expect(document.activeElement).toBe(button)
})
