// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Backup,
  type BotAside,
  type Chat,
  type ChatEvent,
  type Decision,
  type Passed,
  PassedBy,
  PERMISSION,
  type Project,
  type Workspace,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { SetAside } from '../src/renderer/bot/aside.ts'
import { doneByDay, doneCommand, doneFacts, doneTitle, nothingDone, withMore } from '../src/renderer/decisions/done.ts'
import { DEFAULT_PREFS, decidedNote, placeOf } from '../src/renderer/notify/plan.ts'
import { KeptBackups } from '../src/renderer/settings/kept.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { transcript } from '../src/renderer/task/transcript.ts'

// What agents did without asking, as the owner asked on 2026-12-25: one line at the end of each turn, and a log of all of
// it in the Decision Box, by day, that can be searched, with each whole command, why nobody was asked, and Undo.

const load = async () => ({
  ...(await import('../src/renderer/decisions/DecisionsPage.tsx')),
  ...(await import('../src/renderer/permission/FullPermission.tsx')),
  ...(await import('../src/renderer/task/Conversation.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  HTMLElement.prototype.scrollTo ??= () => {}
  HTMLElement.prototype.scrollIntoView ??= () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  await settle(20)
  return holder
}
const settle = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))))
const button = (words: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll('button')].find((one) => one.textContent?.includes(words))
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const press = (words: string, within?: ParentNode) => act(async () => button(words, within).click())

const shop: Project = {
  ...{ id: 'shop', name: 'Shop', path: '/Users/me/shop', git: true, branch: 'main', usedAt: 0, createdAt: 0 },
  ...{ repositories: [], hiddenAt: null, access: 'guarded', computer: false, fullPermission: null },
}
const workspace: Workspace = {
  ...{ id: 'w', projectId: 'shop', name: 'Checkout', branch: 'vecdo/checkout', path: '/tasks/checkout', base: null },
  ...{ copy: false, repositories: [], leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
}
const chat: Chat = {
  ...{ id: 'c', workspaceId: 'w', title: 'Checkout', createdAt: 0, lastTurn: null, lastSeq: 4, readSeq: 4 },
  ...{ status: 'finished', waitingFor: null, updatedAt: 0, context: null, continues: null },
}
const NOON = new Date(2026, 11, 25, 12).getTime()
const passed = (id: string, more: Partial<Passed> = {}): Passed => ({
  ...{ id, at: NOON, projectId: 'shop', workspaceId: 'w', chatId: 'c', turnId: 't', accountId: 'a' },
  ...{ category: 'data', title: 'Delete files?', detail: 'rm -rf /tasks/checkout/out', folder: null },
  ...{ by: 'fullPermission', backupId: null },
  ...more,
})
const backup: Backup = {
  ...{ id: 'b', chatId: 'c', kind: 'files', what: '3 files', detail: 'in out', bytes: 2_048, status: 'kept' },
  ...{ command: 'rm -rf out', createdAt: NOON, expiresAt: Date.now() + 86_400_000 },
} as unknown as Backup
const settings = { fullPermission: true } as unknown as EngineData['settings']
const data: EngineData = {
  ...NO_DATA,
  ...{ loaded: true, projects: [shop], workspaces: [workspace], chats: [chat], settings },
}

/** An engine whose log is what `answer` says, and which writes down what it was asked of it. */
function engine(answer: (params: Record<string, unknown>) => { passed: Passed[]; more: boolean }) {
  const asked: Record<string, unknown>[] = []
  const client = {
    onTerminal: () => {},
    watch: async () => {},
    unwatch: async () => {},
    request: async (method: string, params: Record<string, unknown>) => {
      if (method !== 'passed.list') return []
      asked.push(params)
      return answer(params)
    },
  } as unknown as EngineClient
  return { asked, state: new EngineState(client) }
}
const kept = (list: Backup[], what: ReactNode) =>
  createElement(KeptBackups, { value: { list, inTheWay: async () => [], undo: async () => {}, open: () => {} } }, what)

test('each step says what it was, why nobody was asked, and what Vecdo could not see', () => {
  expect(doneTitle('Delete files?')).toBe('Delete files')
  expect(doneCommand('cd /tasks/checkout && node x.mjs\necho', '/tasks/checkout')).toEqual({
    whole: 'node x.mjs\necho',
    first: 'node x.mjs',
  })
  expect(doneCommand(null, null)).toBeNull()
  expect(doneFacts({ by: 'fullPermission', unread: true, folder: 'apps/engine' })).toBe(
    'Full permission is on · ran in apps/engine · Vecdo could not read all of it first',
  )
  // What the user asked for in their own words says which, on one line.
  expect(doneFacts({ by: 'words', words: 'ok,\n  merge #41 and deploy it' })).toBe(
    'You asked for it: “ok, merge #41 and deploy it”',
  )
  // What an agent asked is not theirs, and says so.
  expect(doneFacts({ by: 'words', words: 'yes', wordsTo: 'Merge #41?\nIt goes live.', unread: true })).toBe(
    'You asked for it: “yes”, to “Merge #41? It goes live.” · Vecdo could not read all of it first',
  )
  // Whatever let it, the log has words for it.
  for (const by of PassedBy.options) expect(doneFacts({ by })).toMatch(/^[A-Z].{8,}/)
})

test('the log is by day, and rows that come twice are there once', () => {
  const [today, yesterday] = [passed('1'), passed('2', { at: NOON - 86_400_000 })]
  expect(doneByDay([today, yesterday], NOON).map(({ day, steps }) => [day, steps.map(({ id }) => id)])).toEqual([
    ['Today', ['1']],
    ['Yesterday', ['2']],
  ])
  const newer = passed('3', { at: NOON + 1 })
  expect(withMore([today, yesterday], [newer, today]).map(({ id }) => id)).toEqual(['3', '1', '2'])
})

const eventsOf = (...said: unknown[]): ChatEvent[] =>
  said.map((event, n) => ({ chatId: 'c', turnId: 't', seq: n + 1, at: n, event }) as unknown as ChatEvent)
const step = (id: string, detail: string, more: object = {}) => ({
  ...{ type: 'passed', id, category: 'data', title: 'Delete files?', detail, by: 'fullPermission' },
  ...more,
})

test('a turn has one line of them at its end, however it ends, and none while it runs', () => {
  const started = { type: 'turn.started', text: 'go', accountId: 'a', model: 'm', effort: null }
  const first = [started, step('1', 'rm a'), { type: 'text.delta', text: 'Done.' }, step('2', 'rm b')]
  const kinds = (...more: unknown[]) => transcript(eventsOf(...first, ...more)).map(({ type }) => type)
  expect(kinds()).toEqual(['user', 'text'])
  expect(kinds({ type: 'turn.finished' }).slice(0, 3)).toEqual(['user', 'text', 'done'])
  expect(kinds({ type: 'turn.stopped', by: 'user' })).toEqual(['user', 'text', 'done', 'note'])
  // The next turn begins with none of them.
  const again = transcript(
    eventsOf(...first, { type: 'turn.stopped', by: 'user' }, started, { type: 'turn.stopped', by: 'user' }),
  )
  expect(again.flatMap((block) => (block.type === 'done' ? [block.steps.map(({ id }) => id)] : []))).toEqual([
    ['1', '2'],
  ])
})

test('the line opens to each whole command, with Undo, and to the log of its chat', async () => {
  const openLog = vi.fn()
  const blocks = transcript(
    eventsOf(
      { type: 'turn.started', text: 'go', accountId: 'a', model: 'm', effort: null },
      step('1', 'node /tasks/checkout/seed.mjs\necho done', { title: 'Run a script?', unread: true }),
      step('2', 'rm -rf out', { backupId: 'b' }),
      { type: 'turn.stopped', by: 'user' },
    ),
  )
  const chatOf = createElement(app.Conversation, {
    ...{ blocks, turn: null, folder: '/tasks/checkout', onContinue: null, chatId: 'c' },
    nameOf: () => ({ name: 'Saya', account: null }),
  })
  const holder = await draw(
    createElement(
      app.PermissionHere,
      {
        value: {
          ...{ settings, isOn: () => true, openLog },
          ...{ change: async () => {}, askFirst: async () => {}, openSettings: () => {} },
        },
      },
      kept([backup], chatOf),
    ),
  )
  expect(holder.textContent).toContain('Done without asking · 2')
  expect(holder.textContent).not.toContain('seed.mjs')
  await press('Done without asking', holder)
  expect(holder.textContent).toContain('Run a script')
  await press('Run a script', holder)
  expect(holder.querySelector('pre')?.textContent).toBe('node seed.mjs\necho done')
  expect(holder.textContent).toContain('Vecdo could not read all of it first')
  // Undo stands beside the one that was kept, without opening it.
  expect([...holder.querySelectorAll('button')].filter((one) => one.textContent === 'Undo')).toHaveLength(1)
  await press('The whole log of this task', holder)
  expect(openLog.mock.calls).toEqual([['c']])
})

test('the Decision Box has the log of all tasks, which can be searched and goes on further back', async () => {
  const all = [passed('1'), passed('2', { at: NOON - 5, title: 'Push to another branch?', detail: 'git push x' })]
  const { state, asked } = engine(({ before, search }) => {
    if (search) return { passed: all.filter(({ detail }) => detail?.includes(String(search))), more: false }
    if (before) return { passed: [passed('3', { at: NOON - 9, title: 'Use create_issue of linear?' })], more: false }
    return { passed: all, more: true }
  })
  const opened: string[] = []
  const holder = await draw(
    createElement(app.DecisionsPage, { state, data, first: 'done', onOpen: (id: string) => opened.push(id) }),
  )
  expect(holder.textContent).toContain('What nobody was asked about is written down here')
  expect(holder.textContent).toContain('Delete filesShop · Checkout')
  await press('Show older', holder)
  expect(asked.at(-1)).toEqual({ before: NOON - 5 })
  expect(holder.textContent).toContain('Use create_issue of linear')
  expect([...holder.querySelectorAll('button')].some((one) => one.textContent === 'Show older')).toBe(false)
  await press('Delete files', holder)
  await press('Open the task', holder)
  expect(opened).toEqual(['w'])

  const field = holder.querySelector<HTMLInputElement>('input')
  if (!field) throw new Error('The log cannot be searched')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, ' push ')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle(260)
  expect(asked.at(-1)).toEqual({ search: 'push' })
  expect(holder.textContent).toContain('Push to another branch')
  expect(holder.textContent).not.toContain('Delete files')
})

test('opened from a chat it has only that chat, until the user wants all, and then of the projects they choose', async () => {
  const { state, asked } = engine(() => ({ passed: [], more: false }))
  const docs: Project = { ...shop, id: 'docs', name: 'Docs' }
  const both = { ...data, projects: [shop, docs] }
  const holder = await draw(
    createElement(app.DecisionsPage, { state, data: both, first: 'done', chatId: 'c', onOpen: () => {} }),
  )
  expect(asked).toEqual([{ chatId: 'c' }])
  expect(holder.textContent).toContain('Nothing was done without asking in this task yet.')
  await press('Only “Checkout”', holder)
  await settle(20)
  expect(asked.at(-1)).toEqual({})
  expect(holder.textContent).toContain('Nothing was done without asking yet. Each step that nobody is asked about')
  // Several projects, one after the other in the same menu.
  await press('All projects', holder)
  const row = (name: string) =>
    act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')]
        .find(({ textContent }) => textContent === name)
        ?.click(),
    )
  await row('Shop')
  await settle(20)
  expect(asked.at(-1)).toEqual({ projectIds: ['shop'] })
  expect(holder.textContent).toContain('Nothing was done without asking in Shop yet.')
  await row('Docs')
  await settle(20)
  expect(asked.at(-1)).toEqual({ projectIds: ['shop', 'docs'] })
  expect(button('Shop+1', holder)).toBeDefined()
  // Nothing is there because of the filter, which says so and goes with one press.
  expect(holder.textContent).toContain('Nothing was done without asking in these 2 projects yet.')
  await press('Clear filter', holder)
  await settle(20)
  expect(asked.at(-1)).toEqual({})
  expect(button('All projects', holder)).toBeDefined()
})

test('while the log has no rows it says where nothing was done', () => {
  const none = { search: false, chat: false, projects: [] }
  expect(nothingDone(none)).toMatch(/^Nothing was done without asking yet\. Each step/)
  expect(nothingDone({ ...none, chat: true })).toBe('Nothing was done without asking in this task yet.')
  expect(nothingDone({ ...none, projects: ['vecdo'] })).toBe('Nothing was done without asking in vecdo yet.')
  expect(nothingDone({ ...none, projects: ['vecdo', 'shop'], search: true })).toBe(
    'Nothing that was done without asking in these 2 projects has these words.',
  )
  expect(nothingDone({ ...none, search: true })).toBe('Nothing that was done without asking has these words.')
})

test('the Decision Box opens with what is set aside when there is something, and an older engine has no log', async () => {
  const aside: BotAside = {
    ...{ decisionId: 'd', workspaceId: 'w', chatId: 'c', name: 'Checkout', project: 'Shop', category: 'deploy' },
    ...{ title: 'Deploy?', detail: 'vercel deploy --prod', why: null, times: 1, at: 0 },
  }
  const page = (list: BotAside[], of: EngineData = data) => {
    const { state } = engine(() => ({ passed: [], more: false }))
    const value = {
      ...{ list, folderOf: () => null, letDo: async () => {}, drop: async () => {}, openTask: () => {} },
      decisionOf: () => null,
    }
    return draw(
      createElement(SetAside, { value }, createElement(app.DecisionsPage, { state, data: of, onOpen: () => {} })),
    )
  }
  const tabs = (holder: HTMLElement) => [...holder.querySelectorAll('[role="tab"]')].map((one) => one.textContent)
  const some = await page([aside])
  expect(tabs(some).slice(0, 4)).toEqual(['Needs you', 'Set aside 1', 'Decided 0', 'Done without asking'])
  await press('Deploy', some)
  expect(some.textContent).toContain('vercel deploy --prod')
  expect(button('Do it', some)).toBeDefined()

  // With full permission nothing comes to that list, so an empty one is not there either.
  const none = await page([])
  expect(none.textContent).toContain('Nothing has been decided yet')
  expect(tabs(none).slice(0, 3)).toEqual(['Needs you', 'Decided 0', 'Done without asking'])
  const asks = await page([], { ...data, settings: { fullPermission: false } as unknown as EngineData['settings'] })
  await press('Set aside', asks)
  expect(asks.textContent).toContain('Nothing is set aside for you.')

  const older = await page([], { ...data, settings: {} as unknown as EngineData['settings'] })
  expect(tabs(older)).toEqual(['Needs you', 'Decided 0', 'Decider', 'Always allowed 0'])
})

test('what is set aside in a task of the user is told once, quietly, and leads to the list', () => {
  const decision = (more: Partial<Decision> = {}) =>
    ({
      ...{ id: 'd', chatId: 'c', category: 'deploy', title: 'Deploy?', status: 'answered', answer: PERMISSION.no },
      ...{ byVecdo: true, byDecider: false, aside: { state: 'open', at: 0, times: 1 } },
      ...more,
    }) as unknown as Decision
  const note = decidedNote(decision(), [chat], DEFAULT_PREFS)
  expect(note).toMatchObject({
    title: 'Checkout set something aside for you',
    body: 'Deploy. It goes on with the rest.',
    sound: false,
    actions: [],
  })
  expect(placeOf(note?.id ?? '', [chat])).toEqual({ kind: 'decisions', tab: 'aside' })
  // Not again when it is wanted again or decided, not twice for the bot, and nothing where another way was told.
  for (const more of [
    { aside: { state: 'open', at: 0, times: 2 } },
    { aside: { state: 'used', at: 0, times: 1 } },
    { byBot: true },
    { aside: null, way: 'plain' },
  ])
    expect(decidedNote(decision(more as Partial<Decision>), [chat], DEFAULT_PREFS)).toBeNull()
  // It never reads like an answer of Vecdo for the user.
  expect(JSON.stringify(note)).not.toContain('answered for you')
})
