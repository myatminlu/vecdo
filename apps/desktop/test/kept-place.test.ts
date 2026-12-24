// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Project, ProjectBranch } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { keepPlace, readPlace } from '../src/renderer/new-conversation/kept-place.ts'
import type { EngineState } from '../src/renderer/state/engine-state.ts'
import type { StartData } from '../src/renderer/state/same.ts'

let NewConversation: typeof import('../src/renderer/new-conversation/NewConversation.tsx').NewConversation
let RenameProject: typeof import('../src/renderer/shell/RenameProject.tsx').RenameProject
let TaskMark: typeof import('../src/renderer/parts/TaskMark.tsx').TaskMark

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  ;(window as unknown as { vecdo: unknown }).vecdo = { platform: 'darwin', home: '/Users/me' }
  Element.prototype.scrollIntoView = () => {}
  const [screen, rename, mark] = await Promise.all([
    import('../src/renderer/new-conversation/NewConversation.tsx'),
    import('../src/renderer/shell/RenameProject.tsx'),
    import('../src/renderer/parts/TaskMark.tsx'),
  ])
  NewConversation = screen.NewConversation
  RenameProject = rename.RenameProject
  TaskMark = mark.TaskMark
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const project = (id: string, name: string, extra: Partial<Project> = {}): Project => ({
  ...{ id, name, path: `/Users/me/${id}/${name}`, git: true, branch: 'main' },
  ...{ usedAt: null, createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
  ...extra,
})
const shop = project('shop', 'back_end', { usedAt: 9 })
const bank = project('bank', 'back_end', { repositories: ['/Users/me/bank/a_very_long_name_of_a_repository_backend'] })
const branch = (name: string): ProjectBranch => ({
  ...{ name, updatedAt: 0, current: false, checkedOutIn: null, workspaceId: null, merged: false },
  ...{ remote: null, ahead: 0, behind: 0, catchUp: null },
})

async function draw(node: React.ReactElement) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(node))
  return { holder, again: (next: React.ReactElement) => act(async () => root.render(next)) }
}

/** The screen New conversation, opened for `projectId`, with `branches` in every project. */
function screen(projectId: string | null, branches: ProjectBranch[] = []) {
  const request = (method: string) => Promise.resolve(method === 'project.branches' ? branches : [])
  const state = { client: { request } as unknown as EngineClient } as EngineState
  const data = { projects: [shop, bank], accounts: [], settings: null, skills: [] } as unknown as StartData
  const nothing = () => {}
  return createElement(NewConversation, {
    ...{ state, data, projectId, onOpen: nothing, onAddAccount: nothing, onOpenAccounts: nothing, onCommand: nothing },
  })
}
const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)?.getAttribute('aria-label')
const rowOf = (words: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-row]')].find((row) => row.textContent?.includes(words))

test('New conversation starts where the user chose last, also when nothing was sent', async () => {
  const first = await draw(screen(null))
  // At first the project used last.
  await act(async () => first.holder.querySelector<HTMLButtonElement>('button[aria-label^="Folder"]')?.click())
  // Two folders called alike say where they are, and either is found by that.
  expect(rowOf('~/bank/back_end')).toBeTruthy()
  await act(async () => rowOf('~/bank/back_end')?.click())
  await act(async () => first.holder.querySelector<HTMLButtonElement>('button[aria-label^="Repositories"]')?.click())
  const repository = rowOf('a_very_long_name_of_a_repository_backend')
  expect(repository?.textContent).toContain('~/bank/a_very_long_name_of_a_repository_backend')
  await act(async () => repository?.click())
  expect(button('Repositories')).toBe('Repositories: back_end + a_very_long_name_of_a_repository_backend')
  for (const unmount of unmounts.splice(0)) unmount()

  await draw(screen(null))
  expect(readPlace([shop, bank])?.projectId).toBe('bank')
  expect(button('Repositories')).toBe('Repositories: back_end + a_very_long_name_of_a_repository_backend')
})

test('the "+" of a project still opens that one, with nothing of another', async () => {
  keepPlace({ projectId: 'bank', place: { kind: 'from', branch: 'develop' }, also: bank.repositories })
  const { again } = await draw(screen('shop', [branch('develop')]))
  expect(button('Branch')).toBe('Branch: New branch from main')
  expect(button('Add another repository')).toBeTruthy()
  // From there to New conversation in the sidebar: the one chosen last, with its branch.
  await again(screen(null, [branch('develop')]))
  expect(button('Branch')).toBe('Branch: New branch from develop')
})

test('a kept branch that is gone is not used, and one that is there is', async () => {
  keepPlace({ projectId: 'bank', place: { kind: 'from', branch: 'gone' }, also: [] })
  await draw(screen(null, [branch('develop')]))
  expect(button('Branch')).toBe('Branch: New branch from main')
  for (const unmount of unmounts.splice(0)) unmount()
  keepPlace({ projectId: 'bank', place: { kind: 'on', branch: 'develop' }, also: [] })
  await draw(screen(null, [{ ...branch('develop'), checkedOutIn: '/Users/me/elsewhere' }]))
  expect(button('Branch')).toBe('Branch: New branch from main')
})

test('what is kept holds only while its project is there and was not hidden since', () => {
  keepPlace({ projectId: 'bank', place: { kind: 'from', branch: null }, also: [] }, 100)
  expect(readPlace([shop, bank])?.projectId).toBe('bank')
  expect(readPlace([shop])).toBeNull()
  expect(readPlace([shop, { ...bank, hiddenAt: 200 }])).toBeNull()
  // Chosen while it was hidden, from its own list.
  expect(readPlace([shop, { ...bank, hiddenAt: 50 }])?.projectId).toBe('bank')
  localStorage.setItem('vecdo.place', '{"projectId":"bank","place":7,"also":[1,"/a"]}')
  expect(readPlace([bank])).toEqual({ projectId: 'bank', place: { kind: 'from', branch: null }, also: ['/a'], at: 0 })
  localStorage.setItem('vecdo.place', 'not json')
  expect(readPlace([bank])).toBeNull()
})

test('a project is renamed in Vecdo alone: the dialog says that the folder keeps its name', async () => {
  const onRename = vi.fn(() => Promise.resolve())
  const onClose = vi.fn()
  await draw(createElement(RenameProject, { project: shop, onRename, onClose }))
  const field = document.querySelector<HTMLInputElement>('input[aria-label="Name of the project"]') as HTMLInputElement
  expect(document.activeElement).toBe(field)
  expect(document.body.textContent).toContain('The folder keeps its name: ~/shop/back_end')
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const enter = () =>
    act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
  await type('Shop API')
  await enter()
  expect(onRename).toHaveBeenCalledExactlyOnceWith('Shop API')
  expect(onClose).toHaveBeenCalled()
})

test('the check of a finished task has the colour of its account', async () => {
  const { holder } = await draw(createElement(TaskMark, { status: 'finished', colour: 'var(--agent-codex)' }))
  expect(holder.innerHTML).toContain('var(--agent-codex)')
  expect(holder.innerHTML).not.toContain('--status-done')
})
