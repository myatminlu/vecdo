// @vitest-environment jsdom
import type { Chat, FollowUp, TaskState } from '@vecdo/protocol'
import { act } from 'react'
import { beforeAll, expect, test, vi } from 'vitest'
import { atWork } from '../src/renderer/panel/at-work.ts'
import { engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'

// A page of the browser rests when nobody used it for long (main/page-rest.ts), but never while its task goes on, because
// the work of the task may stand in it. Of which tasks that is so only the window knows, which hears of them.

const told = vi.fn()
/** What the app tells the window of a page that opened another one, like the window of a sign-in. */
let opened: (opener: string, tab: string, front: boolean) => void = () => {}
const onOpened = (hear: typeof opened) => {
  opened = hear
  return () => {}
}
/** An app of which every other part does nothing. */
const quiet = (own: object): object =>
  new Proxy(own, { get: (parts, name) => Reflect.get(parts, name) ?? (() => () => {}) })

beforeAll(async () => {
  fillPage()
  const parts = { updates: quiet({ status: async () => null }), voice: quiet({}), idea: quiet({}) }
  const app = { ...{ platform: 'darwin', home: '/Users/me' }, ...parts, browser: quiet({ atWork: told, onOpened }) }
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
  const now = () => told.mock.calls.at(-1)?.[0]
  expect(now()).toEqual(['w-a', 'w-b'])
  // With all tabs of each, also one that opens while it works.
  act(() => opened('w-a', 'page-1', true))
  act(() => opened('w-c', 'page-2', true))
  expect(now()).toEqual(['w-a', 'page-1', 'w-b'])
  act(() => engine.chat('a', { status: 'finished' }))
  await settle()
  expect(now()).toEqual(['w-b'])
  act(() => engine.chat('c', { status: 'running' }))
  await settle()
  expect(now()).toEqual(['w-b', 'w-c', 'page-2'])
  act(() => engine.chat('b', { status: 'stopped' }))
  act(() => engine.chat('c', { status: 'finished' }))
  await settle()
  expect(now()).toEqual([])
  shown.close()
})

/** A task whose turn has ended, as the engine says that it stands. */
const stands = (is: TaskState['is'], more: Partial<TaskState> = {}): Partial<Chat> => ({
  state: { is, what: null, detail: null, at: 1, ...more },
})
const later = (status: FollowUp['status']) => [{ chatId: 'a', status } as FollowUp]
test.each<[string, boolean, Partial<Chat>, FollowUp[]?]>([
  ['its agent works', true, { status: 'running' }],
  ['its agent waits for an answer in the middle of its work', true, { status: 'waiting', ...stands('needs') }],
  ['it goes on in a moment', true, stands('works')],
  ['a limit resets later', true, { status: 'failed', ...stands('watches', { waitsFor: 'limit' }) }],
  ['it looks again at a time', true, stands('watches', { waitsFor: 'time' })],
  ['it planned to look again, and asks the user meanwhile', true, stands('needs'), later('waiting')],
  ['its own tasks go on', true, stands('watches', { waitsFor: 'tasks' })],
  ['it goes on without an answer after a while', true, stands('needs', { goesOn: { at: 9, asks: [] } as never })],
  ['the user paused it', true, { status: 'paused', ...stands('paused') }],
  ['it is done', false, stands('done')],
  ['it is done, and looked again long ago', false, stands('done'), later('started')],
  ['it asks the user', false, stands('needs', { waitsFor: 'answer' })],
  ['its pull request waits to go in', false, stands('watches', { waitsFor: 'pull' })],
  ['the checks of its pull request run', false, stands('watches', { waitsFor: 'checks' })],
  ['the user stopped it', false, { status: 'stopped', ...stands('stopped') }],
  ['an engine from before does not say how it stands', false, {}],
])('the work of a task may stand in its page while %s: %s', (_what, isSo, chat, followUps = []) => {
  expect(atWork([taskOf('a', 'Task', chat).chat], followUps)).toEqual(isSo ? ['w-a'] : [])
})
