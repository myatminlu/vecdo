// @vitest-environment jsdom
import type { Chat, Params } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { RenamedLine } from '../src/renderer/bot/RenamedLine.tsx'
import { Switching } from '../src/renderer/bot/switching.ts'

// The line in the chat of Vecdo Bot for the tasks that have another name because the user asked for it.

test('it says what each was called, and Undo gives back only what nobody renamed since', async () => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const titles: Record<string, string> = { a: '0.1.9: One', b: '0.1.9: Two', c: 'Mine' }
  const asked: Params<'chat.renameMany'>['chats'][] = []
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const draw = () => {
    const value = {
      find: (id: string) => (titles[id] ? { chat: { title: titles[id] } as Chat, name: '' } : null),
      nameOf: () => '',
      back: async () => {},
      rename: async (chats: Params<'chat.renameMany'>['chats']) => {
        asked.push(chats)
        for (const { id, title } of chats) titles[id] = title
        draw()
      },
    }
    const renamed = ['One', 'Two', 'Three', 'Gone'].map((name, n) => ({
      ...{ chatId: 'abcd'[n] ?? '', from: `0.1.8: ${name}`, to: `0.1.9: ${name}` },
    }))
    const text = '4 tasks have other names now.'
    root.render(createElement(Switching, { value }, createElement(RenamedLine, { renamed, text })))
  }
  await act(async () => draw())
  const named = (name: string) => [...holder.querySelectorAll('button')].find((one) => one.textContent === name)
  const press = (name: string) => act(async () => named(name)?.click())
  expect(holder.textContent).toContain('Done4 tasks have other names now.')
  await press('Show each')
  expect(holder.querySelectorAll('li')[1]?.textContent).toBe('0.1.8: Two → 0.1.9: Two')
  await press('Undo')
  expect(asked).toEqual([
    [
      { id: 'a', title: '0.1.8: One', from: '0.1.9: One' },
      { id: 'b', title: '0.1.8: Two', from: '0.1.9: Two' },
    ],
  ])
  // Nothing is left to give back, and what the user calls "Mine" stays so.
  expect(named('Undo')).toBeUndefined()
  expect(titles.c).toBe('Mine')
  expect(holder.textContent).toContain('Undone')
  await act(async () => root.unmount())
})
