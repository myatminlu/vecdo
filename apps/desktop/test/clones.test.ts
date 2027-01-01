// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { act, createElement, Fragment } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { closeAll, fillSetup, open } from './setup-window.ts'

// A repository that the setup gets takes minutes when it is large. It comes while the user writes, goes on after the
// engine or the app was closed, and where it did not come they are told why and try it once more into a free folder.

beforeAll(() => fillSetup('darwin'))
afterAll(() => void vi.restoreAllMocks())
// Each test is a window that was just opened, with what the one before it kept.
beforeEach(() => void vi.resetModules())
afterEach(closeAll)

const SHOP = { id: 'one', url: 'https://github.com/ayeaye/shop.git', parent: '/Users/me/Projects', name: 'shop' }

/** An engine that gets a repository until the test ends it. `there`: the folders that it knows. */
function engineOf(there: string[] = []) {
  const asked: object[] = []
  let end = { comes: () => {}, fails: (_: Error) => {} }
  const client = {
    request: (method: string, params: { path: string }) => {
      if (method === 'folder.look') return Promise.resolve(there.includes(params.path) ? { path: params.path } : null)
      asked.push(params)
      return new Promise<void>((comes, fails) => {
        end = { comes, fails }
      })
    },
  } as unknown as EngineClient
  return {
    client,
    asked,
    comes: () => act(async () => end.comes()),
    fails: (why: Error) => act(async () => end.fails(why)),
  }
}

type Clones = typeof import('../src/renderer/new-conversation/clones.ts')
interface Now {
  client: EngineClient
  projects: { id: string }[]
}
/** What still comes, one line for each. */
function Lines({ clones, now }: { clones: Clones; now: Now }) {
  const lines = clones.useClones(now.client, now.projects).map((one) => `${one.name}: ${one.problem ?? 'comes'}`)
  return createElement(Fragment, null, lines.join(', '))
}

async function openWindow(client: EngineClient) {
  const clones = await import('../src/renderer/new-conversation/clones.ts')
  // Of the same window: it knows an answer of the engine by this class.
  const { RequestError } = await import('@vecdo/protocol')
  const now: Now = { client, projects: [] }
  const refusal = (why: string) => new RequestError('invalid', why)
  return { clones, now, refusal, ...(await open(() => createElement(Lines, { clones, now }))) }
}
const into = (name: string) => ({ id: 'one', url: SHOP.url, path: `/Users/me/Projects/${name}`, create: true })

test('it is said while it comes, and no more once it is a project', async () => {
  const engine = engineOf()
  const { again, clones, now, text } = await openWindow(engine.client)
  await act(async () => clones.startClone(engine.client, SHOP))
  await act(async () => clones.startClone(engine.client, SHOP))
  expect(engine.asked).toEqual([into('shop')])
  expect(text()).toBe('shop: comes')
  await engine.comes()
  now.projects = [{ id: 'one' }]
  await again()
  expect(text()).toBe('')
  expect(localStorage.length).toBe(0)
})

test('an engine or an app that was closed meanwhile loses nothing: it is asked for again', async () => {
  const [before, next, later] = [engineOf(), engineOf(), engineOf()]
  const { again, clones, close, now, text } = await openWindow(before.client)
  await act(async () => clones.startClone(before.client, SHOP))
  await before.fails(new Error('The connection to the engine is gone'))
  expect(text()).toBe('shop: comes')
  now.client = next.client
  await again()
  expect(next.asked).toEqual([into('shop')])

  close()
  vi.resetModules()
  const reopened = await openWindow(later.client)
  expect(reopened.text()).toBe('shop: comes')
  expect(later.asked).toEqual([into('shop')])
})

test('one that did not come says why, waits for a press, and then takes a folder that is free', async () => {
  const engine = engineOf(['/Users/me/Projects/shop'])
  const { again, clones, now, refusal, text } = await openWindow(engine.client)
  await act(async () => clones.startClone(engine.client, SHOP))
  await engine.fails(refusal('GitHub does not know this repository'))
  expect(text()).toBe('shop: GitHub does not know this repository')
  now.client = { ...engine.client } as EngineClient
  await again()
  expect(engine.asked).toHaveLength(1)

  const [one] = JSON.parse(localStorage.getItem('vecdo.clones') ?? '[]')
  await act(async () => void clones.cloneAgain(now.client, one))
  expect(engine.asked.slice(1)).toEqual([into('shop-2')])
  expect(text()).toBe('shop-2: comes')
  await act(async () => clones.dropClone('one'))
  expect(text()).toBe('')
})
