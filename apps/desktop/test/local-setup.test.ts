// @vitest-environment jsdom
import type { Backup, LocalSetup, LocalThing, Project } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { KeptBackups } from '../src/renderer/settings/kept.ts'
import { LocalSetupList } from '../src/renderer/settings/LocalSetupList.tsx'
import { imageName, localLines, localRest } from '../src/renderer/settings/local.ts'
import { applyChange, type EngineData, type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'

// The local setup of a project in its settings, as the owner chose it on 2026-12-19: what is there, who made it, when it
// was last used, Remove for what nobody uses, and Undo for what was removed.

const DAY = 24 * 60 * 60_000
const NOW = new Date(2026, 11, 22, 12).getTime()
const task = (name: string) => ({ workspaceId: name, name })

const thing = (more: Partial<LocalThing> = {}): LocalThing => ({
  ...{ id: more.name ?? 'dev', projectId: 'nanlu', kind: 'database', name: 'nanlu_dev', what: 'PostgreSQL 18' },
  ...{ where: 'localhost:5432', container: null, bytes: 184_000_000, status: 'there', madeBy: null, madeAt: null },
  ...{ reason: null, copyOf: null, seenAt: NOW - 19 * DAY, usedAt: NOW, usedToday: [], taskEnded: false, inUse: true },
  ...{ removable: true, why: null, removed: null },
  ...more,
})
const DEV = thing({
  ...{ container: { name: 'nanlu-db-1', madeBy: null, madeAt: null }, madeAt: NOW - 19 * DAY },
  ...{ madeBy: task('Order board API'), taskEnded: true, usedToday: [task('a'), task('b')], bytes: null },
})
const OLD = thing({
  ...{ name: 'nanlu_test_2', madeBy: task('Report API'), madeAt: NOW - 13 * DAY, usedAt: NOW - 10 * DAY },
  ...{ taskEnded: true, inUse: false },
})
const setup = (...things: LocalThing[]): LocalSetup => ({ things, remake: 'pnpm db:seed' })
const lines = (...things: LocalThing[]) =>
  localLines(setup(...things), NOW).map(({ what, name, rest, aside, detail, mark }) => [
    [what, name, rest, aside].filter(Boolean).join(' '),
    detail,
    mark.words,
  ])

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
const roots: { unmount: () => void }[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

test('each database and container says what it is, who made it, how it is used and how big it is', () => {
  const copy = thing({
    ...{ name: 'nanlu_task_stock', copyOf: 'nanlu_dev', madeBy: task('Stock screens'), madeAt: NOW - 5 * DAY },
    ...{ usedToday: [task('Stock screens')], reason: 'A new column', bytes: 1_500_000 },
  })
  const redis = thing({
    ...{ kind: 'container', name: 'nanlu-redis-1', what: 'redis:8-alpine', where: 'localhost:6379', bytes: null },
    ...{ madeAt: NOW - 19 * DAY, usedToday: [task('a')], removable: false },
  })
  expect(lines(DEV, copy, OLD, redis)).toEqual([
    [
      'Postgres 18 nanlu_dev on localhost:5432 (container nanlu-db-1)',
      'made Dec 3 by “Order board API” · seed: pnpm db:seed · used today by 2 tasks',
      'in use',
    ],
    [
      'Postgres 18 nanlu_task_stock on localhost:5432 (copy of nanlu_dev for a task that changes the schema)',
      'made Dec 17 by “Stock screens” · “A new column” · used today by 1 task · removed when that task is archived · 1.5\u00a0MB',
      'in use',
    ],
    [
      'Postgres 18 nanlu_test_2 on localhost:5432',
      'made Dec 9 by “Report API” · not used for 10 days · that task is finished · 184\u00a0MB',
      'not used',
    ],
    ['Redis on localhost:6379 (container nanlu-redis-1)', 'made Dec 3 · used today by 1 task', 'in use'],
  ])
})

test('one that Vecdo did not see made says since when it is known, and one that cannot be used says so', () => {
  const [seen, stopped, unknown, file] = [
    thing({ usedAt: NOW - DAY }),
    thing({ status: 'stopped', removable: false }),
    thing({ status: 'unknown', removable: false, container: { name: 'db', madeBy: task('Web'), madeAt: NOW - DAY } }),
    thing({ what: 'SQLite', name: 'dev.db', where: 'prisma', removable: false }),
  ]
  expect(lines(seen)[0]?.[1]).toBe('first seen Dec 3 · seed: pnpm db:seed · not used for 1 day · 184\u00a0MB')
  expect(lines(stopped)[0]?.[2]).toBe('not running')
  expect(lines(unknown)[0]?.slice(1)).toEqual([
    'its container made Dec 21 by “Web” · seed: pnpm db:seed · not used today · 184\u00a0MB',
    'cannot be looked at',
  ])
  expect(lines(file)[0]?.[0]).toBe('SQLite dev.db in prisma')
  const gone = thing({ status: 'removed', removed: { backupId: 'b', by: 'bot', at: NOW }, removable: false })
  // Those that are still there come first.
  expect(lines(gone, OLD).map(([, detail]) => detail)).toEqual([
    expect.stringContaining('made Dec 9'),
    'removed Dec 22 by Vecdo Bot · 184\u00a0MB',
  ])
  expect(['ghcr.io/x/pgvector:pg18', 'bitnami/redis@sha256:1', 'elasticsearch'].map(imageName)).toEqual([
    ...['Postgres', 'Redis', 'Elasticsearch'],
  ])
})

test('ports, env files and test accounts are one line, and nothing when there is none', () => {
  const rest = localRest(
    setup(
      thing({ kind: 'port', name: '3000', what: 'node', where: 'web' }),
      thing({ kind: 'env', name: '.env.local', what: 'env file', where: '/p' }),
      thing({ kind: 'account', name: 'admin@nanlu.test', what: 'test account', where: 'prisma/seed.ts' }),
    ),
  )
  expect(rest).toEqual({
    ports: [{ port: '3000', of: 'web' }],
    env: ['.env.local'],
    accounts: [{ name: 'admin@nanlu.test', where: 'prisma/seed.ts' }],
  })
  expect(localRest(setup(DEV))).toBeNull()
})

/** The list in the settings of a project, with an engine that answers with this. */
async function shown(list: () => LocalSetup, backups: Backup[] = [], fails?: Error) {
  let data: EngineData = { ...NO_DATA, backups }
  const listeners = new Set<() => void>()
  const asked: [string, unknown][] = []
  const client = {
    request: async (method: string, params: unknown) => {
      asked.push([method, params])
      if (fails) throw fails
      return method === 'local.list' ? list() : thing()
    },
  }
  const state = {
    client,
    get: () => data,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as EngineState
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  const undone: string[] = []
  const here = { list: backups, inTheWay: async () => [], undo: async (id: string) => undone.push(id), open: () => {} }
  const settings = createElement(LocalSetupList, { state, project: { id: 'nanlu' } as Project })
  await act(async () => root.render(createElement(KeptBackups, { value: here }, settings)))
  const click = (words: string, n = 0) =>
    act(async () => {
      const button = [...document.querySelectorAll('button')].filter(({ textContent }) => textContent === words)[n]
      if (!button) throw new Error(`No button ${words}`)
      button.click()
    })
  const change = () =>
    act(async () => {
      data = applyChange(data, { kind: 'local', projectId: 'nanlu' })
      for (const listener of listeners) listener()
    })
  return { container, asked, click, change, undone, text: () => document.body.textContent ?? '' }
}

test('Remove is only at what nobody uses, asks first, and the list follows the engine', async () => {
  let now = setup(DEV, OLD)
  const { container, asked, click, change, text } = await shown(() => now)
  // As it was last seen, and then looked at again.
  expect(asked).toEqual([
    ['local.list', { projectId: 'nanlu', look: false }],
    ['local.list', { projectId: 'nanlu', look: true }],
  ])
  expect([...container.querySelectorAll('button')].map(({ textContent }) => textContent)).toEqual(['Remove'])
  await click('Remove')
  expect(text()).toContain('Remove nanlu_test_2?')
  expect(text()).toContain('The task “Report API” made it. Vecdo first copies it and proves the copy')
  expect(asked).toHaveLength(2)
  await click('Remove', 1)
  expect(asked.at(-1)).toEqual(['local.remove', { id: 'nanlu_test_2' }])
  now = setup(DEV)
  await change()
  expect(text()).not.toContain('nanlu_test_2')
})

test('what was removed has Undo while it is kept', async () => {
  const removed = thing({ status: 'removed', removable: false, removed: { backupId: 'b1', by: 'bot', at: Date.now() } })
  const backup: Backup = {
    ...{ id: 'b1', projectId: 'nanlu', workspaceId: null, chatId: null, kind: 'database', what: 'Database nanlu_dev' },
    ...{ detail: '2 tables', command: 'x', where: 'x', bytes: 1000, status: 'kept', undoOf: null },
    ...{ createdAt: Date.now(), expiresAt: Date.now() + 7 * DAY, undoneAt: null },
  }
  const { click, undone, container } = await shown(() => setup(removed), [backup])
  expect(container.textContent).toContain('kept until')
  await click('Undo')
  await click('Put back')
  expect(undone).toEqual(['b1'])
  const without = await shown(() => setup(removed))
  expect(without.container.textContent).not.toContain('Undo')
})

test('an engine from before it shows no local setup, and an empty one says what will be there', async () => {
  const old = await shown(() => setup(), [], new Error('Unknown method'))
  expect(old.container.textContent).toBe('')
  const empty = await shown(() => setup())
  expect(empty.container.textContent).toContain('Nothing yet. The databases, containers and servers')
})
