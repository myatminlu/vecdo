// @vitest-environment jsdom
import type { Chat, ChatEvent, WorksWith } from '@vecdo/protocol'
import { act, type ComponentProps, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { SwitchedLine } from '../src/renderer/bot/SwitchedLine.tsx'
import { Switching } from '../src/renderer/bot/switching.ts'
import { transcript } from '../src/renderer/task/transcript.ts'

// The line in the chat of Vecdo Bot for the tasks that go on with another login because the user wrote so.

const OLD: WorksWith = { accountId: 'saya', model: 'sonnet', effort: null }
const NEW: WorksWith = { accountId: 'yec', model: 'opus', effort: 'xhigh' }
type Line = ComponentProps<typeof SwitchedLine>
const LINE: Line = {
  ...{ id: 's1', said: 'Switch all tasks to YEC', text: 'Switched 2 tasks to YEC.', warning: 'They may use it up.' },
  moved: [
    { chatId: 'a', from: OLD, to: NEW, when: 'step' },
    { chatId: 'b', from: OLD, to: NEW, when: 'next' },
  ],
  not: [{ chatId: 'c', why: 'stays, because YEC is not ticked' }],
  undone: false,
}

function line(more: Partial<Line> = {}, chats: Record<string, Partial<Chat>> = {}, fails = false) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const taken: string[] = []
  const value = {
    find: (chatId: string) => {
      const chat = chats[chatId]
      return chat ? { chat: chat as Chat, name: `Task ${chatId}` } : null
    },
    nameOf: ({ accountId, model }: WorksWith) => `${accountId} · ${model}`,
    rename: async () => {},
    back: async (id: string) => {
      taken.push(id)
      if (fails) throw new Error('The engine does not answer.')
    },
  }
  act(() => root.render(createElement(Switching, { value }, createElement(SwitchedLine, { ...LINE, ...more }))))
  const named = (name: string) => [...holder.querySelectorAll('button')].find((one) => one.textContent === name)
  return { holder, taken, named, press: (name: string) => act(async () => named(name)?.click()) }
}

test('it says what the engine said, what the user wrote, and which tasks still end their step now', async () => {
  const waits = { status: 'running', next: NEW } as const
  const { holder, press } = line({}, { a: waits, b: { status: 'finished', next: NEW }, c: { status: 'finished' } })
  for (const words of ['Done', LINE.text, 'They may use it up.', 'You wrote: “Switch all tasks to YEC”'])
    expect(holder.textContent).toContain(words)
  // One that rests waits for nothing: it takes it with the next message.
  expect(holder.textContent).toContain('Not switched yet: 1 still ends its step, or waits for you.')
  expect(holder.querySelector('ul')).toBeNull()
  await press('Show each')
  expect([...holder.querySelectorAll('li')].map((one) => one.textContent)).toEqual([
    'Task a: saya · sonnet → yec · opus Not yet.',
    'Task b: saya · sonnet → yec · opus',
    'Task c stays, because YEC is not ticked',
  ])
  // Once it has switched, or the user chose something else there, it says nothing of waiting.
  for (const now of [{ status: 'running' }, { status: 'running', next: OLD }] as const)
    expect(line({}, { a: now }).holder.textContent).not.toContain('Not switched yet')
})

test('Undo takes back exactly this switch, once, and says when it could not', async () => {
  const { taken, press } = line()
  await press('Undo')
  expect(taken).toEqual(['s1'])
  const refused = line({}, {}, true)
  await refused.press('Undo')
  expect(refused.holder.textContent).toContain('The engine does not answer.')
  const undone = line({ undone: true })
  expect(undone.holder.textContent).toContain('Undone')
  expect(undone.holder.textContent).not.toContain('They may use it up.')
  expect(undone.named('Undo')).toBeUndefined()
  // What took something back, and what changed nothing, have nothing to take back.
  expect(line({ back: 's0' }).named('Undo')).toBeUndefined()
  const nothing = line({ moved: [] })
  expect(nothing.holder.textContent).toContain('Not done')
  expect(nothing.named('Undo')).toBeUndefined()
})

test('in the chat, a switch that was taken back says so, and a task says that the bot switched it for the user', () => {
  const { undone: _, ...event } = LINE
  const at = (seq: number, event: ChatEvent['event']): ChatEvent => ({
    ...{ chatId: 'bot', turnId: 'turn', seq, at: seq, event },
  })
  const blocks = transcript([
    at(1, { type: 'tasks.switched', ...event }),
    at(2, { type: 'tasks.switched', ...event, id: 's2' }),
    at(3, { type: 'tasks.switched', ...event, id: 's3', back: 's2' }),
    at(4, { type: 'account.switched', from: 'saya', to: 'yec', by: 'bot', model: 'opus', effort: 'xhigh' }),
    // One that could take nothing back leaves the switch as it is, which can be tried again.
    at(5, { type: 'tasks.switched', ...event, id: 's4', back: 's1', moved: [] }),
  ])
  const lines = blocks.flatMap((block) => (block.type === 'tasks.switched' ? [[block.id, block.undone]] : []))
  expect(lines).toEqual([
    ['s1', false],
    ['s2', true],
    ['s3', false],
    ['s4', false],
  ])
  expect(blocks.find(({ type }) => type === 'note')).toMatchObject({
    note: { kind: 'switched', byUser: { model: 'opus', effort: 'xhigh', byBot: true } },
  })
})
