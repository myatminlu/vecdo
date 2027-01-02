// @vitest-environment jsdom
import type { Decision, VecdoBot } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { useNotifications } from '../src/renderer/notify/useNotifications.ts'
import type { Route } from '../src/renderer/shell/plan.ts'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import type { Bridge } from '../src/shared/bridge.ts'
import type { Note, NoteResponse } from '../src/shared/notes.ts'

// What Vecdo Bot tells in a notification of the system, once a day, when a goal is done or stuck and when it stopped
// itself, by the window as it runs: what was told is known on this computer, so that neither a restart nor a second word of
// the engine tells it twice.

const NOW = new Date(2026, 11, 24, 9, 1).getTime()
const told = { at: NOW - 60_000, title: 'Vecdo Bot: 2 failed', text: '7 tasks finished' }

const shown: Note[] = []
let answer: (response: NoteResponse) => void = () => {}
const unmounts: (() => void)[] = []

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ now: NOW })
  const bridge: Partial<Bridge> = {
    notify: (note) => void shown.push(note),
    unnotify: () => {},
    badge: () => {},
    onNote: (listener) => {
      answer = listener
      return () => {}
    },
  }
  window.vecdo = bridge as Bridge
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.useRealTimers()
  shown.length = 0
  localStorage.clear()
  window.vecdo = undefined
})

interface Parts {
  /** The hook of the app as it started, which reads what this computer keeps. */
  useIt: typeof useNotifications
  state: EngineState
  data: EngineData
  go: (route: Route) => void
}
function Window({ useIt, state, data, go }: Parts) {
  useIt(state, data, 0, go)
  return null
}

/** The app as it starts, with nothing but what this computer keeps. */
async function start(lists: Partial<EngineData> = {}) {
  vi.resetModules()
  const { useNotifications: useIt } = await import('../src/renderer/notify/useNotifications.ts')
  const { NO_DATA } = await import('../src/renderer/state/engine-state.ts')
  const went: Route[] = []
  let decided: (decision: Decision) => void = () => {}
  const state = {
    onDecision: (listener: typeof decided) => {
      decided = listener
      return () => {}
    },
  } as unknown as EngineState
  const root = createRoot(document.createElement('div'))
  unmounts.push(() => act(() => root.unmount()))
  /** Notifications wait a moment for others that come with them. */
  const wait = () => act(() => void vi.advanceTimersByTime(2_000))
  return {
    went,
    says: (bot: Partial<VecdoBot>, more: Partial<EngineData> = {}, waits = true) => {
      const said = { on: true, chatId: 'bot', board: { goals: [] }, ...bot } as unknown as VecdoBot
      const data = { ...NO_DATA, loaded: true, bot: said, ...lists, ...more }
      act(() => root.render(createElement(Window, { useIt, state, data, go: (route) => went.push(route) })))
      if (waits) wait()
    },
    decides: (decision: Partial<Decision>) => {
      act(() => decided(decision as Decision))
      wait()
    },
  }
}

test('the summary of the day is told once, also after the app started again', async () => {
  const first = await start()
  first.says({ told: null })
  expect(shown).toEqual([])
  first.says({ told })
  first.says({ told: { ...told } })
  expect(shown.map(({ title }) => title)).toEqual(['Vecdo Bot: 2 failed'])
  // Closed and opened again: the engine still says the last one.
  const second = await start()
  second.says({ told })
  expect(shown).toHaveLength(1)
  second.says({ told: { ...told, at: NOW + 1 } })
  expect(shown).toHaveLength(2)
})

test('what came while the app was closed is told when it starts, and a click opens the chat of the bot', async () => {
  const { says, went } = await start()
  says({ told, halted: { at: NOW - 5_000, why: 'it allowed too much.' } })
  expect(shown.map(({ id }) => id)).toEqual([`bot:halted:${NOW - 5_000}`, `bot:day:${told.at}`])
  act(() => answer({ id: `bot:day:${told.at}`, kind: 'click' }))
  expect(went).toEqual([{ kind: 'bot' }])
})

/** A task of a project, which the bot started, as it works and as it failed. */
const task = { projects: [{ id: 'p-1' }], workspaces: [{ id: 'w-1', projectId: 'p-1', leadChatId: 'bot' }] }
const chatOf = (status: 'running' | 'failed') => {
  const lastTurn = { id: 't-1', accountId: 'a-1', failure: { reason: 'invalid', message: 'It broke' } }
  const chats = [{ id: 'chat-1', workspaceId: 'w-1', title: 'Checkout', status, lastTurn }]
  return { ...task, chats } as unknown as Partial<EngineData>
}

test('a task that fails while everything is handed over waits for the summary, and one that was taken back does not', async () => {
  const { says } = await start()
  const all = { at: 0, until: null, kept: [] }
  says({ everything: all }, chatOf('running'))
  says({ everything: all }, chatOf('failed'))
  expect(shown).toEqual([])
  const kept = { ...all, kept: ['w-1'] }
  says({ everything: kept }, chatOf('running'))
  says({ everything: kept }, chatOf('failed'))
  expect(shown.map(({ title }) => title)).toEqual(['Checkout stopped'])
})

test('a question that somebody looks at first after all is told once, when they leave it to the user', async () => {
  const { says } = await start()
  const chatIs = (status: string, state: object) => {
    const lastTurn = { id: 't-1', accountId: 'a-1', result: null, failure: null }
    const chat = { id: 'chat-1', workspaceId: 'w-1', title: 'Checkout', status, lastTurn }
    return { ...task, chats: [{ ...chat, state: { what: null, detail: null, at: NOW, ...state } }] } as never
  }
  const asks = { is: 'needs', waitsFor: 'answer', detail: 'Which runner?', asks: { count: 1, at: NOW } }
  says({}, chatIs('running', { is: 'works' }))
  // The Decider begins to look at it a moment after the turn has ended, before the notification is there.
  says({}, chatIs('finished', asks), false)
  says({}, chatIs('finished', { is: 'watches', waitsFor: 'decider', detail: 'Which runner?' }))
  expect(shown).toEqual([])
  says({}, chatIs('finished', asks))
  expect(shown.map(({ title }) => title)).toEqual(['Checkout needs you'])
})

test('an answer of Vecdo in a task that was handed over with everything is not told one by one', async () => {
  const { says, decides } = await start(chatOf('running'))
  const answered = { id: 'd-1', chatId: 'chat-1', status: 'answered', byVecdo: true, title: 'Which?' } as const
  says({ everything: { at: 0, until: null, kept: [] } })
  decides(answered)
  expect(shown).toEqual([])
  // Taken back, or while the user stopped the bot, it is told as always.
  says({ everything: { at: 0, until: null, kept: ['w-1'] } })
  decides(answered)
  expect(shown).toHaveLength(1)
  says({ everything: { at: 0, until: null, kept: [] }, stopped: { at: 0, by: 'user', tasks: 0, kept: 0, events: 0 } })
  decides(answered)
  expect(shown).toHaveLength(2)
})

/** The same task as the step of a goal, as the engine says it. */
const goalOf = (is: 'works' | 'stuck', reported = false) => {
  const now = { is, what: 'It is so', at: NOW, until: null, pull: null }
  const step = { text: 'The form', done: false, task: { chatId: 'chat-1', workspaceId: 'w-1' }, now }
  const stands = { id: 'g-1', since: NOW, why: null, stuck: null, reported }
  return { board: { goals: [{ title: 'Orders online', steps: [step], now: stands }] } } as unknown as Partial<VecdoBot>
}

test('a goal that is done is told once with a sound, also after a restart, and a click opens the chat of the bot', async () => {
  const goalNews = {
    at: NOW - 1_000,
    title: 'Vecdo Bot: 1 goal done',
    text: 'Its report is in the chat.',
    stuck: false,
  }
  const first = await start()
  first.says({ goalNews: null })
  first.says({ goalNews })
  first.says({ goalNews: { ...goalNews } })
  expect(shown).toHaveLength(1)
  expect(shown[0]).toMatchObject({ title: goalNews.title, body: goalNews.text, sound: true, whenIdle: true })
  const second = await start()
  second.says({ goalNews, told })
  expect(shown.map(({ id }) => id)).toEqual([`bot:goals:${goalNews.at}`, `bot:day:${told.at}`])
  act(() => answer({ id: `bot:goals:${goalNews.at}`, kind: 'click' }))
  expect(second.went).toEqual([{ kind: 'bot' }])
  second.says({ goalNews: { ...goalNews, at: NOW, title: 'Vecdo Bot: 1 goal needs you', stuck: true }, told })
  expect(shown.at(-1)?.title).toBe('Vecdo Bot: 1 goal needs you')
})

test('a step that fails on the way to a goal calls nobody, and a task of no goal still does', async () => {
  const { says } = await start()
  says(goalOf('works'), chatOf('running'))
  says(goalOf('stuck'), chatOf('failed'))
  expect(shown).toEqual([])
  // One whose goal was told already is a task like any other.
  const other = await start()
  other.says(goalOf('works', true), chatOf('running'))
  other.says(goalOf('works', true), chatOf('failed'))
  expect(shown.map(({ title }) => title)).toEqual(['Checkout stopped'])
})

test('who turned the notifications of Vecdo Bot off hears of the tasks of a goal as of any other', async () => {
  const { says, decides } = await start(chatOf('running'))
  const { setNotePrefs } = await import('../src/renderer/notify/prefs.ts')
  const { DEFAULT_PREFS } = await import('../src/renderer/notify/plan.ts')
  const answered = { id: 'd-1', chatId: 'chat-1', status: 'answered', byVecdo: true, title: 'Which?' } as const
  says(goalOf('works'))
  decides(answered)
  expect(shown).toEqual([])
  act(() => setNotePrefs({ ...DEFAULT_PREFS, kinds: { ...DEFAULT_PREFS.kinds, bot: false } }))
  says(goalOf('works'), chatOf('running'))
  decides(answered)
  says(goalOf('stuck'), chatOf('failed'))
  // Nothing tells them of the goal itself.
  says({
    ...goalOf('stuck'),
    goalNews: { at: NOW, title: 'Vecdo Bot: 1 goal needs you', text: 'It is so.', stuck: true },
  })
  expect(shown.map(({ title }) => title)).toEqual(['Vecdo answered for you', 'Checkout stopped'])
})
