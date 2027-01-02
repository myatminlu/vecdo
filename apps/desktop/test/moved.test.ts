// @vitest-environment jsdom
import type { ChatEvent } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test, vi } from 'vitest'
import { movedNote } from '../src/renderer/shell/plan.ts'
import { MovedLine, Moving, movedWords } from '../src/renderer/task/MovedLine.tsx'
import { transcript } from '../src/renderer/task/transcript.ts'

// A chat that was started in the wrong project says where it went, with Undo while it is there.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const shop = { projectId: 'shop', name: 'shop' }
const vecdo = { projectId: 'vecdo', name: 'vecdo' }
const moved = { did: 'moved' as const, by: 'engine' as const, from: shop, to: vecdo, tasks: [] as string[] }

const eventsOf = (...said: ChatEvent['event'][]): ChatEvent[] =>
  said.map((event, n) => ({ chatId: 'c', turnId: 't', seq: n + 1, at: n, event }) as ChatEvent)

test('the words say who moved it, and that it went back', () => {
  const words = (more: object) => {
    const said = { ...moved, back: false, last: true, ...more }
    const [before, after] = movedWords(said)
    return `${before}${said.to.name}${after}`
  }
  expect(words({})).toBe('Moved to vecdo, where its tasks are. It was started in shop.')
  expect(words({ by: 'user', tasks: ['a', 'b'] })).toBe('Moved to vecdo from shop, with 2 of its tasks')
  expect(words({ by: 'user', from: vecdo, to: shop, back: true })).toBe('Moved back to shop')
  expect(words({ did: 'offered', why: ['full'] })).toBe(
    'All tasks of this chat are in vecdo, where agents have Full access. So only you move the chat there.',
  )
  expect(words({ did: 'offered', why: ['full', 'led'] })).toContain('Full access and which Vecdo Bot leads for you. So')
  expect(words({ did: 'offered', why: ['permission'] })).toContain(
    'vecdo, where agents have full permission. So only you',
  )
  expect(movedNote('Fix', 'vecdo', [])).toBe('"Fix" is in vecdo now.')
  expect(movedNote('Fix', 'vecdo', [{ name: 'Part', why: 'It has work.' }])).toBe(
    '"Fix" is in vecdo now. "Part" stayed: It has work.',
  )
})

test('only the last line can be undone, and only while the task is there', () => {
  const back = { ...moved, by: 'user' as const, from: vecdo, to: shop }
  const lines = transcript(eventsOf({ type: 'task.moved', ...moved }, { type: 'task.moved', ...back })).filter(
    (block) => block.type === 'moved',
  )
  expect(lines.map(({ back: isBack, last }) => [isBack, last])).toEqual([
    [false, false],
    [true, true],
  ])
})

function shown(said: Parameters<typeof MovedLine>[0], projectId: string, move = vi.fn(async () => {})) {
  const place = document.createElement('div')
  document.body.append(place)
  const root = createRoot(place)
  act(() => root.render(createElement(Moving, { value: { projectId, move } }, createElement(MovedLine, said))))
  onTestFinished(() => {
    act(() => root.unmount())
    place.remove()
  })
  return { place, move, button: () => place.querySelector('button') }
}

test('Undo moves it back with the tasks that went along, and says what is in the way', async () => {
  const move = vi.fn(async () => {
    throw new Error('It works now.')
  })
  const line = shown({ ...moved, by: 'user', tasks: ['part'], back: false, last: true }, 'vecdo', move as never)
  expect(line.button()?.textContent).toBe('Undo')
  await act(async () => line.button()?.click())
  expect(move).toHaveBeenCalledWith('shop', ['part'])
  expect(line.place.querySelector('[role=alert]')?.textContent).toContain('It works now.')
  expect(shown({ ...moved, back: false, last: true }, 'elsewhere').button()).toBeNull()
  expect(shown({ ...moved, back: false, last: false }, 'vecdo').button()).toBeNull()
})

test('an offer has a button that moves the chat', async () => {
  const line = shown({ ...moved, did: 'offered', back: false, last: true }, 'shop')
  expect(line.button()?.textContent).toBe('Move to vecdo')
  await act(async () => line.button()?.click())
  expect(line.move).toHaveBeenCalledWith('vecdo', [])
})
