// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, Project, Result } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { PendingTask } from '../src/renderer/task/StartingTaskView.tsx'

// What the first task shows on a Windows without git, while Vecdo gets it, instead of a task that seems to hang.

let StartingTaskView: typeof import('../src/renderer/task/StartingTaskView.tsx').StartingTaskView
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  ;({ StartingTaskView } = await import('../src/renderer/task/StartingTaskView.tsx'))
}, 60_000)
beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }))
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

const account = { id: 'a', family: 'codex', label: 'Codex' } as Account
const project = { id: 'p', name: 'Films', path: 'C:\\Films', git: false, computer: false } as Project
const pending = {
  ...{ workspaceId: 'w', chatId: 'c', turnId: 't', projectId: 'p', title: 'hi', fromDraftId: null, storageKey: 'new' },
  ...{ rawText: 'hi', outgoing: { words: 'hi', files: [], folders: [], chips: [] }, place: { kind: 'from' } },
  ...{ repositories: [], choice: { account, model: 'gpt', effort: null }, createdAt: Date.now() },
  ...{ stage: 'creating', error: null, createdChatId: null },
} as unknown as PendingTask

test('a task that waits for git says how far it is, and only then', async () => {
  let found: Result<'git.find'> = { path: null, getting: 0.426 }
  const request = vi.fn(async () => found)
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const show = (stage: PendingTask['stage'], error: string | null = null) =>
    act(async () =>
      root.render(
        createElement(StartingTaskView, {
          ...{ client: { request } as unknown as EngineClient, pending: { ...pending, stage, error }, project },
          ...{ allAccounts: [account], tabBar: null, onRetry() {}, onEdit() {}, onOpenCreated() {}, onDismiss() {} },
        }),
      ),
    )
  const later = () => act(async () => void (await vi.advanceTimersByTimeAsync(1_000)))

  await show('creating')
  expect(holder.textContent).toContain('Preparing workspace…')
  expect(request).not.toHaveBeenCalled()
  await later()
  expect(holder.textContent).toContain('Downloading Git · 42%')
  expect(holder.textContent).toContain('Your task then starts by itself.')
  found = { path: null, getting: 1 }
  await later()
  expect(holder.textContent).toContain('Setting up Git…')
  found = { path: 'C:\\Users\\me\\vecdo\\git\\cmd\\git.exe', getting: null }
  await later()
  expect(holder.textContent).not.toContain('Git')

  // It asks nothing more once the task failed, and says why.
  found = { path: null, getting: 0.5 }
  const asked = request.mock.calls.length
  await show('failed', 'Every task needs Git.')
  await later()
  expect(request).toHaveBeenCalledTimes(asked)
  expect(holder.querySelector('[role="alert"]')?.textContent).toContain('Every task needs Git.')
  expect(holder.textContent).not.toContain('Downloading')
  await act(async () => root.unmount())
})
