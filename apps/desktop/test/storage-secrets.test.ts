// @vitest-environment jsdom
import type { Chat, Storage, TaskSecret } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { StoragePage } from '../src/renderer/settings/StoragePage.tsx'
import { type EngineData, type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'

// Settings › Storage lists the secrets of all tasks. One that is kept while the page is open shows without opening the
// page again, from the review of PR #201 (N8): when a task changes, and when the window is looked at again.

const CHAT = '44444444-4444-4444-8444-444444444444'
const storage: Storage = {
  ...{ folder: '/Users/me/vecdo', bytes: 6_000_000, free: 120_000_000_000, attachments: 0 },
  ...{ database: 5_000_000, copies: 0, logs: 1_000_000, oldLogs: 0, other: 0, measuredAt: 0 },
  projects: [],
}
const secret = (name: string): TaskSecret => ({
  ...{ chatId: CHAT, name, note: '', by: 'agent', at: Date.now() },
  path: `/Users/me/vecdo/secrets/${CHAT}/${name}`,
})

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  flags.IS_REACT_ACT_ENVIRONMENT = undefined
  document.body.replaceChildren()
})

test('a secret that is kept while Storage is open shows there, when its task changes and when the window is looked at', async () => {
  const kept: TaskSecret[] = []
  let asked = 0
  let fails = false
  const request = async (method: string) => {
    if (method !== 'secret.list') return storage
    asked++
    if (fails) throw new Error('The engine is not there')
    return [...kept]
  }
  let data: EngineData = NO_DATA
  const listeners = new Set<() => void>()
  const state = {
    client: { request },
    get: () => data,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as EngineState
  /** The engine says that a task changed, like when its turn ends. */
  const change = (title: string) =>
    act(async () => {
      data = { ...data, chats: [{ id: CHAT, workspaceId: 'w1', title, createdAt: 0 } as Chat] }
      for (const listener of listeners) listener()
    })
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () => root.render(createElement(StoragePage, { state, onHide: () => {}, onTaskGone: () => {} })))
  await wait(0)
  expect(holder.textContent).toContain('No task has a password or a key.')
  expect(asked).toBe(1)

  // Its agent keeps a password, and its turn ends.
  kept.push(secret('staging-db'))
  await change('Fix the login')
  await wait(1_000)
  expect(holder.textContent).toContain('staging-db')
  expect(holder.textContent).toContain('Fix the login · kept by its agent')
  expect(holder.textContent).not.toContain('No task has a password or a key.')
  expect(asked).toBe(2)

  // Tasks that change often, like while agents work, ask at most once a second.
  kept.push(secret('api-token'))
  for (let n = 0; n < 20; n++) {
    await change(`Fix the login ${n}`)
    await wait(100)
  }
  expect(asked).toBeLessThanOrEqual(5)
  expect(holder.textContent).toContain('api-token')

  // The window is looked at again, like after a secret was given in another one.
  kept.push(secret('test-admin'))
  await act(async () => void window.dispatchEvent(new Event('focus')))
  await wait(0)
  expect(holder.textContent).toContain('test-admin')

  // A list that cannot be asked for again leaves what is shown.
  fails = true
  await change('Fix the login again')
  await wait(1_000)
  expect(holder.textContent).toContain('test-admin')
  await act(async () => root.unmount())
})
