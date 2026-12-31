// @vitest-environment jsdom
import {
  type Chat,
  type ChatEvent,
  DOCS_ANSWERS,
  DOCS_SETTINGS,
  type DocsSetting,
  type TurnEvent,
} from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { changesOf, DEFAULT_PREFS, type Seen } from '../src/renderer/notify/plan.ts'
import { DocsRow } from '../src/renderer/settings/DocsRow.tsx'
import { decisionBoxOf } from '../src/renderer/shell/lead.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { account, engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'
import { stands } from './states.ts'

// The documents that finished work leaves behind, as the owner asked on 2026-12-31: one calm line under the last answer
// asks once whether they are brought up to date. It is no decision, so nothing else of the app calls the user to it. What
// is offered, and what an answer does, is the engine's (apps/engine/test/docs-offer.test.ts).

/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
beforeAll(async () => {
  fillPage()
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterEach(() => localStorage.clear())
afterAll(() => void vi.restoreAllMocks())

const WHAT = 'README မှာ CSV export ခလုတ်အကြောင်း တစ်ပိုဒ် ထည့်မယ်'
const docs = { files: ['README.md', 'docs/export.md'], what: WHAT, at: 77 }
const QUESTION = 'Bring README.md and docs/export.md up to date?'
const events = [
  { type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'Export the orders as CSV' },
  { type: 'text.delta', text: 'The export is there.' },
  { type: 'turn.finished' },
].map((event, n) => ({ chatId: 'shop', turnId: 't1', seq: n + 1, at: 1_000 * (n + 1), event }) as ChatEvent)

async function shown(chat: Partial<Chat>, answers: Parameters<typeof engineOf>[0]['answers'] = {}) {
  const task = taskOf('shop', 'Shop', { state: stands('done'), ...chat })
  const engine = engineOf({ tasks: [task], events: { shop: events }, answers })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('Shop')
  const line = () => window.holder.querySelector<HTMLElement>('section[aria-label="The documents of the project"]')
  const said = () => engine.asked.filter(({ method }) => method === 'chat.docs').map(({ params }) => params)
  return { ...window, engine, line, said }
}

test('one line under the last answer asks once, and each answer is sent for exactly this offer', async () => {
  for (const answer of ['no', 'always', 'yes'] as const) {
    const { line, said, press, engine, close } = await shown({ docs })
    expect(line()?.textContent).toContain(QUESTION)
    expect(line()?.textContent).toContain(WHAT)
    // A press that was meant for what stood there before reaches nothing.
    await press(DOCS_ANSWERS[answer].name)
    expect(said()).toEqual([])
    later += MEANT_MS + 1
    await press(DOCS_ANSWERS[answer].name)
    expect(said()).toEqual([{ id: 'shop', answer, asked: 77 }])
    // It wrote nothing for them, and the line goes with the offer.
    expect(engine.turns()).toEqual([])
    act(() => engine.chat('shop', { docs: undefined }))
    await settle()
    expect(line()).toBeNull()
    close()
  }
})

test('its buttons say what they do, and why one did nothing is said beside them', async () => {
  const { line, press, button } = await shown(
    { docs },
    { 'chat.docs': () => Promise.reject(new Error('These documents are not offered any more')) },
  )
  const names = [...(line()?.querySelectorAll('button') ?? [])].map((one) => one.textContent)
  expect(names).toEqual(['No', 'Always here', 'Yes'])
  expect(button('Yes').title).toContain('No checks and no review')
  later += MEANT_MS + 1
  await press('Yes')
  await settle()
  expect(line()?.querySelector('[role="alert"]')?.textContent).toBe('These documents are not offered any more')
  expect(button('Yes').disabled).toBe(false)
})

test('it is not there while the agent works, nor where nothing is offered', async () => {
  const { engine, line } = await shown({ docs })
  expect(line()).not.toBeNull()
  // Another message came from elsewhere, and what the engine says of the offer is not here yet.
  const { lastTurn } = taskOf('shop', 'Shop').chat
  act(() => {
    const more = { type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text: 'And the footer' }
    engine.comes('shop', 't2', more as TurnEvent)
    const runs = { ...lastTurn, id: 't2', status: 'running' } as Chat['lastTurn']
    engine.chat('shop', { docs, status: 'running', state: stands('works'), lastTurn: runs })
  })
  await settle()
  expect(line()).toBeNull()
  expect((await shown({})).line()).toBeNull()
})

test('nothing calls the user to it: no Decision Box, no other notification, and the task stands as it did', () => {
  const task = (more: Partial<Chat>) => taskOf('shop', 'Shop', { state: stands('done'), ...more })
  const boxOf = (more: Partial<Chat>) => decisionBoxOf([task(more)], [task(more).chat], [])
  expect(boxOf({ docs })).toEqual([])
  const seen = (chat: Chat): Seen => ({ waiting: [], chats: [chat], accounts: [], automations: [], followUps: [] })
  const before = seen(task({ status: 'running', state: stands('works') }).chat)
  const shows = (more: Partial<Chat>) => changesOf(before, seen(task(more).chat), DEFAULT_PREFS).show
  expect(shows({ docs })).toEqual(shows({}))
})

test('the page of a project says what becomes of its documents, and one pick changes it', async () => {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  onTestFinished(() => {
    act(() => root.unmount())
    holder.remove()
  })
  const picked: DocsSetting[] = []
  act(() => root.render(createElement(DocsRow, { now: 'ask', onPick: (docs) => void picked.push(docs) })))
  expect(holder.textContent).toContain(DOCS_SETTINGS.ask.means)
  const open = () => act(() => holder.querySelector('button')?.click())
  const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  open()
  expect(rows().map((row) => row.textContent)).toEqual(['Ask once', 'Always', 'Never'])
  act(() => rows()[2]?.click())
  expect([picked, rows()]).toEqual([['never'], []])
  // The one that it has already changes nothing.
  open()
  act(() => rows()[0]?.click())
  expect(picked).toEqual(['never'])
})
