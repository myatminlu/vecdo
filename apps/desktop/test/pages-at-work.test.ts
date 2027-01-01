// @vitest-environment jsdom
import { act } from 'react'
import { beforeAll, expect, test, vi } from 'vitest'
import { engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'

// A page of the browser rests when nobody used it for long (main/page-rest.ts), but never while the agent of its task
// works or waits for an answer, because the work of the task may stand in it. In which pages that is, only the window
// knows, which hears of the tasks.

const atWork = vi.fn()
/** An app of which every other part does nothing. */
const quiet = (own: object): object =>
  new Proxy(own, { get: (parts, name) => Reflect.get(parts, name) ?? (() => () => {}) })

beforeAll(async () => {
  fillPage()
  const parts = { updates: quiet({ status: async () => null }), voice: quiet({}), idea: quiet({}) }
  const app = { ...{ platform: 'darwin', home: '/Users/me' }, ...parts, browser: quiet({ atWork }) }
  Object.assign(window, { vecdo: quiet(app) })
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

test('the app hears in which pages agents work or wait for an answer, each time that it changes', async () => {
  const tasks = [
    taskOf('a', 'Works', { status: 'running' }),
    taskOf('b', 'Waits for an answer', { status: 'waiting' }),
    taskOf('c', 'Finished'),
  ]
  const engine = engineOf({ tasks })
  const shown = await openWindow(engine)
  const now = () => atWork.mock.calls.at(-1)?.[0]
  expect(now()).toEqual(['w-a', 'w-b'])
  act(() => engine.chat('a', { status: 'finished' }))
  await settle()
  expect(now()).toEqual(['w-b'])
  act(() => engine.chat('c', { status: 'running' }))
  await settle()
  expect(now()).toEqual(['w-b', 'w-c'])
  act(() => engine.chat('b', { status: 'stopped' }))
  act(() => engine.chat('c', { status: 'finished' }))
  await settle()
  expect(now()).toEqual([])
  shown.close()
})
