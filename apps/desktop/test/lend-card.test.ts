// @vitest-environment jsdom
import type { BotLogin } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { LendCard } from '../src/renderer/bot/LendCard.tsx'
import { Lending } from '../src/renderer/bot/lending.ts'

// The card in the chat of Vecdo Bot for a login that the user told it to use up.

const UNTIL = Date.now() + 60 * 60_000

function card(login: Partial<BotLogin> | null, more: { on?: boolean; fails?: boolean } = {}) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const asked: [string, number | null][] = []
  const known: BotLogin = {
    ...{ accountId: 'a', label: 'YEC', family: 'claude', left: 9.6, closed: 'has 9% left' },
    ...{ lend: { until: UNTIL }, lentUntil: null, ...login },
  }
  const value = {
    find: () => (login ? known : null),
    ...{ on: more.on ?? true, keep: 20 },
    lend: async (id: string, until: number | null) => {
      asked.push([id, until])
      if (more.fails) throw new Error('This app is not known.')
    },
  }
  const props = { accountId: 'a', text: 'Let Vecdo Bot use it?' }
  act(() => root.render(createElement(Lending, { value }, createElement(LendCard, props))))
  const named = (name: string) =>
    [...holder.querySelectorAll('button')].find((one) => one.textContent?.startsWith(name))
  return { holder, asked, named, press: (name: string) => act(async () => named(name)?.click()) }
}

test('it says what is left, what is kept and until when, and lends exactly that', async () => {
  const { holder, asked, press } = card({})
  expect(holder.textContent).toContain('Let Vecdo Bot use what is kept for you on YEC (Claude)?')
  expect(holder.textContent).toContain('9% · you keep 20% of every account')
  expect(holder.textContent).toContain('never an API key')
  await press('Use it until')
  expect(asked).toEqual([['a', UNTIL]])
})

test('keeping it asks the engine nothing, and the card can be shown again', async () => {
  const { holder, asked, press, named } = card({})
  await press('Keep my 20%')
  expect(holder.textContent).toContain('20% of YEC (Claude) stays kept for you.')
  await press('Show it again')
  expect(named('Use it until')).toBeDefined()
  expect(asked).toEqual([])
})

test('one that is lent is taken back, and one with nothing to lend has no button', async () => {
  const lent = card({ lentUntil: UNTIL, lend: null })
  expect(lent.holder.textContent).toContain('Vecdo Bot may use all of YEC (Claude) until')
  await lent.press('Take back')
  expect(lent.asked).toEqual([['a', null]])
  expect(card({ lend: null }).holder.querySelector('button')).toBeNull()
  expect(card(null).holder.querySelector('button')).toBeNull()
})

test('it says what went wrong, and lends nothing while the bot is off', async () => {
  const refused = card({}, { fails: true })
  await refused.press('Use it until')
  expect(refused.holder.textContent).toContain('This app is not known.')
  const off = card({}, { on: false })
  await off.press('Use it until')
  expect(off.asked).toEqual([])
})
