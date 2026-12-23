// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { type HandedTask, HandOvers } from '../src/renderer/bot/hand-overs.ts'
import { LeadCard } from '../src/renderer/bot/LeadCard.tsx'

// The card in the chat of Vecdo Bot for the tasks that the user asked it to lead.

const task = (id: string, led: HandedTask['led'] = 'no'): HandedTask => ({
  id,
  name: `Task ${id}`,
  project: 'Shop',
  led,
})

function card(tasks: HandedTask[], more: { on?: boolean; fails?: boolean } = {}) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const asked: [string, boolean][] = []
  const value = {
    find: (id: string) => tasks.find((one) => one.id === id) ?? null,
    project: () => null,
    handProject: async () => {},
    ...{ on: more.on ?? true, answering: true },
    hand: async (id: string, to: boolean) => {
      asked.push([id, to])
      if (more.fails) throw new Error('This app is not known.')
    },
  }
  const draw = (all: string[]) =>
    act(() => {
      const props = { workspaceIds: all, text: 'Hand over to Vecdo Bot?' }
      root.render(createElement(HandOvers, { value }, createElement(LeadCard, props)))
    })
  draw(['a', 'b', 'gone'])
  const named = (name: string) => [...holder.querySelectorAll('button')].find((one) => one.textContent === name)
  return { holder, asked, named, press: (name: string) => act(async () => named(name)?.click()) }
}

test('it names every task that is still there and hands over only those that are not led', async () => {
  const { holder, asked, press, named } = card([task('a'), task('b', 'with')])
  expect(holder.textContent).toContain('Task a, in Shop')
  expect(holder.textContent).toContain('Task b, in Shop (led already)')
  expect(holder.textContent).toContain('Money, passwords, releases and the main branch stay yours.')
  expect(named('Take back')).toBeUndefined()
  await press('Hand over')
  expect(asked).toEqual([['a', true]])
})

test('once they are led it takes them back, but for one that is led with its main chat', async () => {
  const { asked, press, named, holder } = card([task('a', 'taken'), task('b', 'with')])
  expect(holder.textContent).toContain('Vecdo Bot leads these tasks now')
  expect(named('Hand over')).toBeUndefined()
  await press('Take back')
  expect(asked).toEqual([['a', false]])
})

test('it says what went wrong, does nothing while the bot is off, and has no button without a task', async () => {
  const refused = card([task('a')], { fails: true })
  await refused.press('Hand over')
  expect(refused.holder.textContent).toContain('This app is not known.')
  const off = card([task('a')], { on: false })
  await off.press('Hand over')
  expect(off.asked).toEqual([])
  expect(card([]).holder.querySelector('button')).toBeNull()
})
