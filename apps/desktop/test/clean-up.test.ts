// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Chat, FinishedTask, Project, Workspace } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { finishedText, goesForGood, reasonOf, stillFinished, workingText } from '../src/renderer/shell/clean-up-plan.ts'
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

async function show(tasks: ReturnType<typeof task>[], refuse: string[] = []) {
  const asked: [string, unknown][] = []
  const gone = vi.fn()
  const closed = vi.fn()
  const client = {
    request: async (method: string, params: { id?: string }) => {
      asked.push([method, params])
      if (method === 'storage.finished') return { tasks: tasks.map(({ finished }) => finished), working: 1 }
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
  const box = (title: string) => {
    const row = [...document.querySelectorAll('label')].find(({ textContent }) => textContent?.startsWith(title))
    return row?.querySelector('input') as HTMLInputElement
  }
  const archived = () => asked.filter(([method]) => method === 'workspace.archive').map(([, params]) => params)
  return { asked, gone, closed, button, press, box, archived, text: () => document.body.textContent ?? '' }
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
