// @vitest-environment jsdom
import type { Account, Automation, AutomationRun, Chat, Storage, Workspace } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AccountsPage } from '../src/renderer/accounts/AccountsPage.tsx'
import { AutomationEditor } from '../src/renderer/automations/AutomationEditor.tsx'
import { AutomationsPage } from '../src/renderer/automations/AutomationsPage.tsx'
import { StoragePage } from '../src/renderer/settings/StoragePage.tsx'
import { type EngineData, type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { stands } from './states.ts'

// Pages besides the lists of tasks that say how something stands: they say it as it is now, and not as it was when the page
// was opened or when something else of it was asked for.

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
const unmounts: (() => void)[] = []
beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  flags.IS_REACT_ACT_ENVIRONMENT = undefined
  document.body.replaceChildren()
})

const PROJECT = crypto.randomUUID()
const shop = {
  ...{ id: PROJECT, name: 'Shop', path: '/Users/me/Shop', git: true, branch: 'main', usedAt: 0, createdAt: 0 },
  ...{ repositories: [], hiddenAt: null, access: 'guarded' as const, computer: false },
}
const workspace = (name: string) =>
  ({ id: crypto.randomUUID(), projectId: PROJECT, name, archivedAt: null, createdAt: 0 }) as unknown as Workspace
const chat = (of: Workspace, more: Partial<Chat>) =>
  ({
    ...{ id: crypto.randomUUID(), workspaceId: of.id, title: of.name, createdAt: 0, updatedAt: 0, lastSeq: 1 },
    ...{ lastTurn: null, waitingFor: null, context: null, continues: null, ...more },
  }) as Chat

/** A page that reads from a pretended engine, whose lists change. */
async function open(
  page: (state: EngineState, data: EngineData) => ReactElement,
  request: (method: string) => unknown,
  first: Partial<EngineData>,
) {
  let data: EngineData = { ...NO_DATA, loaded: true, ...first }
  const listeners = new Set<() => void>()
  const state = {
    client: { request: async (method: string) => request(method) },
    get: () => data,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as EngineState
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const settle = async () => {
    for (let round = 0; round < 4; round++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  }
  const draw = async () => {
    await act(async () => root.render(page(state, data)))
    await settle()
  }
  await draw()
  return {
    holder,
    change: async (more: Partial<EngineData>) => {
      data = { ...data, ...more }
      for (const listener of listeners) act(() => listener())
      await draw()
    },
  }
}

test('Storage says of a task that it works only while it does, and not since the sizes were measured', async () => {
  const [login, prices] = [workspace('Login'), workspace('Prices')]
  const size = ({ id }: Workspace, busy: boolean) => ({ workspaceId: id, bytes: 2_000_000, built: 1_000_000, busy })
  const storage: Storage = {
    ...{ folder: '/Users/me/vecdo', bytes: 6_000_000, free: 120_000_000_000, attachments: 0 },
    ...{ database: 5_000_000, copies: 0, logs: 1_000_000, oldLogs: 0, other: 0, measuredAt: 0 },
    projects: [{ projectId: PROJECT, backups: 0, history: 0, tasks: [size(login, true), size(prices, false)] }],
  } as Storage
  const chats = (login: Chat['status'], prices: Chat['status']) => [
    chat(all.login, { status: login }),
    chat(all.prices, { status: prices }),
  ]
  const all = { login, prices }
  const { holder, change } = await open(
    (state) => createElement(StoragePage, { state, onHide: () => {}, onTaskGone: () => {} }),
    (method) => (method === 'secret.list' ? [] : storage),
    { projects: [shop], workspaces: [login, prices], chats: chats('running', 'finished') },
  )
  const button = (words: string) =>
    [...holder.querySelectorAll('button')].filter((one) => one.textContent?.trim() === words)
  act(() => [...holder.querySelectorAll('button')].find((one) => one.textContent?.includes('Shop'))?.click())
  const rows = () => [login, prices].map(({ name }) => textOf(holder, name))
  // Those of the two tasks. One before them archives all that nobody used for a while.
  const isOff = () =>
    button('Archive')
      .slice(-2)
      .map(({ disabled }) => disabled)
  expect(rows().map((text) => text.includes('in the middle of its work'))).toEqual([true, false])
  expect(isOff()).toEqual([true, false])
  // Both changed since it was measured.
  await change({ chats: chats('finished', 'running') })
  expect(rows().map((text) => text.includes('in the middle of its work'))).toEqual([false, true])
  expect(isOff()).toEqual([false, true])
})

/** The line of a task on the page of the storage: the smallest element with its name and its size. */
function textOf(holder: HTMLElement, name: string): string {
  const found = [...holder.querySelectorAll('span')].filter(
    ({ textContent }) => textContent?.includes(name) && textContent.includes('MB'),
  )
  return found.at(-1)?.textContent ?? ''
}

test('a run that found nothing says so in the list of the runs too, as in the row of its automation', async () => {
  const of = workspace('Inbox')
  const task = chat(of, { status: 'finished', state: stands('done') })
  const run: AutomationRun = {
    ...{ id: crypto.randomUUID(), automationId: crypto.randomUUID(), dueAt: Date.now(), status: 'started' },
    ...{ reason: null, nothing: false, news: [], workspaceId: of.id, chatId: task.id, createdAt: Date.now() },
  }
  const automation = (nothing: boolean): Automation => ({
    ...{ id: run.automationId, projectId: PROJECT, name: 'Inbox to zero', prompt: 'Read it' },
    ...{ schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] }, trigger: { kind: 'schedule' }, mode: 'ask' },
    ...{ from: null, branch: null, repositories: [], accountId: crypto.randomUUID(), model: 'opus', effort: null },
    ...{ on: true, stopped: null, since: 0, createdAt: 0, lastRun: { ...run, nothing } },
  })
  for (const page of ['all', 'one'] as const) {
    let nothing = false
    const request = vi.fn((method: string) =>
      method === 'automation.runs' ? [{ ...run, nothing }] : method === 'automation.notes' ? '' : null,
    )
    const { holder, change } = await open(
      (state, data) =>
        page === 'all'
          ? createElement(AutomationsPage, { state, data, onOpen: () => {}, onEdit: () => {}, onNew: () => {} })
          : createElement(AutomationEditor, {
              ...{ state, data, id: run.automationId, example: null, onOpen: () => {} },
              ...{ onSaved: () => {}, onDeleted: () => {}, onAddAccount: () => {} },
            }),
      request,
      { projects: [shop], workspaces: [of], chats: [task], automations: [automation(false)] },
    )
    const count = (words: string) => (holder.textContent ?? '').split(words).length - 1
    const before = count('Nothing new')
    // Its agent says so at its end: only that changes in the run.
    nothing = true
    await change({ automations: [automation(true)] })
    const rows = page === 'all' ? 2 : 1
    expect([page, before, count('Nothing new')]).toEqual([page, 0, rows])
  }
})

test('an account says how its tasks stand, so that nobody takes those that only wait for a command for ones that work', async () => {
  const account = {
    ...{ id: crypto.randomUUID(), family: 'claude', label: 'Saya', home: null, kind: 'login', budget: null, spent: 0 },
    ...{ keyHint: null, createdAt: 0, checkedAt: 1, removedAt: null, pause: null },
    info: { signedIn: true, email: null, plan: 'Max', models: [], limits: [] },
  } as Account
  const has = (more: Partial<Chat>, accountId = account.id) =>
    chat(workspace('Login'), { status: 'running', lastTurn: { accountId } as Chat['lastTurn'], ...more })
  const works = () => has({ state: stands('works') })
  const waits = () => has({ state: stands('watches', { what: 'A command still runs: pnpm test' }) })
  const first = {
    accounts: [account],
    // What ended there, and what another account works on, is none of them.
    chats: [works(), works(), waits(), has({ status: 'finished' }), has({ state: stands('works') }, 'another')],
  }
  const { holder, change } = await open(
    (state, data) => createElement(AccountsPage, { state, data, adding: false, onAdding: () => {} }),
    () => [],
    first,
  )
  const more = () => holder.querySelector('[aria-label="More for Saya"]')
  const said = () =>
    [...(more()?.parentElement?.previousElementSibling?.querySelectorAll('[role="img"]') ?? [])].map((one) =>
      one.getAttribute('aria-label'),
    )
  expect(said()).toEqual(['Working: 2', 'Watching: 1'])
  await change({ chats: [waits()] })
  expect(said()).toEqual(['Watching: 1'])
  await change({ chats: [] })
  expect(more()?.parentElement?.previousElementSibling?.textContent).toBe('None')
})
