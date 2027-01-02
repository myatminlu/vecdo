// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { useSaysHere } from '../src/renderer/state/here.ts'

// The engine hears that the user is here, so that "While you were away" is of the time in which they were not
// (here.test.ts of the engine). It hears nothing of what they do, and nothing of what no person does.

const NOW = new Date(2027, 0, 2, 9, 4).getTime()
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
/** What listens in the window, because no test can make an event that the browser takes for one of a person. */
const heard = new Map<string, (event: Event) => void>()
const unmounts: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  vi.spyOn(window, 'addEventListener').mockImplementation((kind, listener) => {
    heard.set(kind, listener as (event: Event) => void)
  })
  vi.spyOn(window, 'removeEventListener').mockImplementation((kind) => void heard.delete(kind))
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  heard.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function Says({ client, on }: { client: EngineClient; on: boolean }) {
  useSaysHere(client, on)
  return null
}

function listens(on = true) {
  const said: unknown[] = []
  const answers = { fails: false }
  const client = {
    request: async (method: string, params: unknown) => {
      said.push([method, params])
      if (answers.fails) throw new Error('The engine is not there.')
      return {}
    },
  } as unknown as EngineClient
  const root = createRoot(document.createElement('div'))
  const draw = (on: boolean) => act(() => root.render(createElement(Says, { client, on })))
  draw(on)
  unmounts.push(() => act(() => root.unmount()))
  return { said, answers, draw }
}
const does = async (type: string, more: object = {}) => {
  heard.get(type)?.({ type, isTrusted: true, ...more } as Event)
  await Promise.resolve()
}
const after = (ms: number) => vi.setSystemTime(Date.now() + ms)

test('it says so at once, then at most once a minute, and never what they did', async () => {
  const { said } = listens()
  expect(said).toEqual([])
  await does('keydown', { key: 'a' })
  await does('pointerdown')
  after(59_000)
  await does('wheel')
  expect(said).toEqual([['user.here', {}]])
  after(1_000)
  await does('wheel')
  expect(said).toHaveLength(2)
  // The clock of the computer was ahead, and is put right.
  after(-3_600_000)
  await does('keydown')
  expect(said).toHaveLength(3)
})

test('what did not arrive is said again soon', async () => {
  const { said, answers } = listens()
  answers.fails = true
  await does('keydown')
  await Promise.resolve()
  after(4_000)
  await does('keydown')
  expect(said).toHaveLength(1)
  after(1_000)
  await does('keydown')
  expect(said).toHaveLength(2)
})

test('nothing that no person does here counts', async () => {
  const { said } = listens()
  // A key that an agent pressed in a page, which the app passes on to itself.
  await does('keydown', { isTrusted: false })
  // The page moves under a pointer that lies still, and a pointer passes over the window on its way in another app.
  await does('pointermove', { movementX: 0, movementY: 0 })
  vi.mocked(document.hasFocus).mockReturnValue(false)
  await does('pointermove', { movementX: 3, movementY: 0 })
  expect(said).toEqual([])
  vi.mocked(document.hasFocus).mockReturnValue(true)
  await does('pointermove', { movementX: 0, movementY: -1 })
  expect(said).toHaveLength(1)
})

test('nothing is heard, or said, while there is nothing to tell them of', async () => {
  const { said, draw } = listens(false)
  expect([...heard.keys()]).toEqual([])
  draw(true)
  expect([...heard.keys()].sort()).toEqual(['keydown', 'pointerdown', 'pointermove', 'wheel'])
  await does('keydown')
  draw(false)
  expect([...heard.keys()]).toEqual([])
  expect(said).toHaveLength(1)
})
