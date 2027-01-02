// @vitest-environment jsdom
import { type ChatEvent, type Decision, PERMISSION } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test, vi } from 'vitest'
import { lookOf, scopeNote, startingScope } from '../src/renderer/task/decisions.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { UnreadLine, unreadWhy, WhenToAsk } from '../src/renderer/task/UnreadLine.tsx'

// What ran without a question because Vecdo could not read it first: one line at the end of its turn.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const eventsOf = (...said: ChatEvent['event'][]): ChatEvent[] =>
  said.map((event, n) => ({ chatId: 'c', turnId: 't', seq: n + 1, at: n, event }) as ChatEvent)

const ran = (command: string, guarded = true) => ({ type: 'unread.ran' as const, command, guarded })
const started = (text: string) =>
  ({ type: 'turn.started', text, accountId: 'a', model: 'm', effort: null }) as unknown as ChatEvent['event']

test('all of a turn are in one line at its end, before how it ended, and none while it runs', () => {
  const first = [started('go'), ran('a "$X"'), { type: 'text.delta' as const, text: 'Done.' }, ran('b "$X"', false)]
  const kinds = (...more: ChatEvent['event'][]) =>
    transcript(eventsOf(...(first as ChatEvent['event'][]), ...more)).map(({ type }) => type)
  expect(kinds()).toEqual(['user', 'text'])
  expect(kinds({ type: 'turn.finished' } as ChatEvent['event']).slice(0, 3)).toEqual(['user', 'text', 'unread'])
  expect(kinds({ type: 'turn.stopped', by: 'user' })).toEqual(['user', 'text', 'unread', 'note'])
  // Also where its checks still waited for their turn, of which nothing is left.
  const waits: ChatEvent['event'] = { type: 'check.waiting', checks: [], waitsFor: 'turn', running: 2 }
  expect(kinds(waits)).toEqual(['user', 'text', 'activity'])
  expect(kinds(waits, { type: 'turn.stopped', by: 'user' })).toEqual(['user', 'text', 'unread', 'note'])
  const blocks = transcript(
    eventsOf(
      ...(first as ChatEvent['event'][]),
      { type: 'turn.stopped', by: 'user' },
      started('again'),
      { type: 'text.delta', text: 'Nothing to run.' },
      { type: 'turn.stopped', by: 'user' },
    ),
  ).filter((block) => block.type === 'unread')
  expect(blocks.map((block) => block.ran)).toEqual([
    [
      { command: 'a "$X"', guarded: true },
      { command: 'b "$X"', guarded: false },
    ],
  ])
})

test('it opens to the commands, without the folder of the task, and to where the user changes it', async () => {
  const place = document.createElement('div')
  const root = createRoot(place)
  onTestFinished(() => act(() => root.unmount()))
  const settings = vi.fn()
  const line = createElement(UnreadLine, {
    ran: [
      { command: 'bash /tasks/shop/x.sh "$F"\necho done', guarded: true },
      { command: '$RUNNER e2e', guarded: true },
    ],
    folder: '/tasks/shop',
  })
  await act(async () => root.render(createElement(WhenToAsk, { value: settings }, line)))
  expect(place.textContent).toBe('Ran without asking · 2')
  const [head] = place.querySelectorAll('button')
  await act(async () => head?.click())
  const [, command, , change] = place.querySelectorAll('button')
  expect(command?.textContent).toBe('bash x.sh "$F"')
  await act(async () => command?.click())
  expect(command?.textContent).toBe('bash x.sh "$F"\necho done')
  expect(place.textContent).toContain('All in the data guard.')
  expect(change?.textContent).toBe('Change in When to ask')
  await act(async () => change?.click())
  expect(settings).toHaveBeenCalledOnce()
})

test('it never says that the data guard held what ran without it', () => {
  expect(unreadWhy([{ guarded: true }, { guarded: false }])).not.toContain('All in the data guard')
  expect(unreadWhy([{ guarded: false }])).toContain('You allowed that for this task.')
})

test('the card starts with "For this task" where the engine asks once for each task', () => {
  const decision = (recommended: boolean) =>
    ({
      category: 'data',
      options: [
        { label: PERMISSION.once, description: null },
        { label: PERMISSION.forTask, description: 'The rest too.', ...(recommended ? { recommended } : {}) },
        { label: PERMISSION.no, description: null },
      ],
    }) as unknown as Decision
  expect(lookOf(decision(true))).toBe('scoped')
  expect(startingScope(decision(true))).toBe(PERMISSION.forTask)
  expect(startingScope(decision(false))).toBe(PERMISSION.once)
  expect(scopeNote(decision(true), PERMISSION.forTask)).toBe('The rest too.')
  expect(scopeNote(decision(true), PERMISSION.once)).toBeNull()
})
