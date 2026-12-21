// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Chat, FinishedTask, Project, Workspace } from '@vecdo/protocol'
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
import { NO_DATA } from '../src/renderer/state/engine-state.ts'

// Cleaning up finished tasks: what is ticked by itself, what the user is told before something goes for good, and that
// nothing goes before they press the button.

let CleanUpTasks: typeof import('../src/renderer/shell/CleanUpTasks.tsx').CleanUpTasks
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  CleanUpTasks = (await import('../src/renderer/shell/CleanUpTasks.tsx')).CleanUpTasks
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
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
  /** The tasks whose commits the server knows to be merged. */
  merged?: string[]
}

async function show(tasks: ReturnType<typeof task>[], refuse: string[] = [], engine: Engine = {}) {
  const asked: [string, unknown][] = []
  const gone = vi.fn()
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
    root.render(createElement(CleanUpTasks, { client, data, projectId: null, onTaskGone: gone, onClose: closed })),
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
  return { asked, gone, closed, button, press, box, archived, settle, group, text }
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
  expect(sheet.text()).toContain('1.0 GB freed')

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

test('files that go for good are named, also next to the button once the task is ticked', async () => {
  const data = task('Data', { finished: false, onlyHere: ['.env', 'data/'] })
  const sheet = await show([data])
  expect(sheet.text()).toContain('All in the main branch')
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
  expect(finishedText(finished, false)).toBe('All in the main branch')
  expect(finishedText({ ...finished, changed: false }, false)).toBe('It changed nothing')
  expect(reasonOf({ ...finished, files: 1 }, true)).toBe('1 file not in your folder')
  expect(reasonOf({ ...finished, terminal: true, leads: 2 }, false)).toBe(
    'A program runs in its terminal · 2 tasks it split off are still here',
  )
  expect(reasonOf({ ...finished, unknown: true }, false)).toBe('Vecdo could not read its folder')
  expect(reasonOf({ ...finished, changed: false }, false)).toBe('Nothing changed in it yet')
  expect(workingText(1)).toBe('1 task works or waits for you and stays')
  expect(workingText(2)).toBe('2 tasks work or wait for you and stay')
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

test('a task that was cleaned up or works again leaves the count of the sidebar at once', () => {
  const [stays, archived, works] = [task('Stays'), task('Archived'), task('Works')]
  archived.workspace.archivedAt = 1
  works.chat.status = 'running'
  const all = [stays, archived, works]
  const ids = all.map(({ workspace }) => workspace.id)
  const workspaces = all.map(({ workspace }) => workspace)
  const chats = all.map(({ chat }) => chat)
  expect(stillFinished(ids, workspaces, chats)).toEqual([stays.workspace.id])
})
