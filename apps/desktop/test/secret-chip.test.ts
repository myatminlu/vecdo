// @vitest-environment jsdom
import type { TextChip } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { type Chip, outgoing, SECRET_SAYS, textOf } from '../src/renderer/composer/chips.ts'
import { ChipWords } from '../src/renderer/task/ChipWords.tsx'
import type { SecretActions } from '../src/renderer/task/Secret.tsx'

// The 🔑 of a secret in the words of a sent message, and the menu that a click on it opens, from the review of PR #201:
// what they say of it is what holds, and a shown value fits the one line of the menu.

const CHAT = '44444444-4444-4444-8444-444444444444'
const PATH = `/data/secrets/${CHAT}/stripe-test-key`
const chip: Chip = { k: 'secret', chatId: CHAT, name: 'stripe-test-key', path: PATH }

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
let done: (() => Promise<void>) | null = null

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(async () => {
  await done?.()
  done = null
  flags.IS_REACT_ACT_ENVIRONMENT = undefined
  document.body.replaceChildren()
})

/** The words of a message with the chip of the secret in them, drawn as the chat draws them, and its menu opened. */
async function menuOf(value: string) {
  const sent = outgoing(textOf(['Use ', chip, ' for checkout']))
  const secrets: SecretActions = { chatId: CHAT, reveal: async () => value, where: async () => PATH }
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () =>
    root.render(
      createElement(ChipWords, {
        text: sent.words,
        chips: sent.chips as TextChip[],
        attachments: [],
        folders: [],
        secrets,
        onView: () => {},
      }),
    ),
  )
  done = () => act(async () => root.unmount())
  const drawn = holder.querySelector('[data-chip]') as HTMLElement
  await act(async () => void drawn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  const menu = document.querySelector('[role="menu"]') as HTMLElement
  const pick = (name: string) =>
    act(async () => {
      const row = [...menu.querySelectorAll('button')].find((button) => button.textContent?.includes(name))
      if (!row) throw new Error(`no row "${name}" in:\n${menu.textContent}`)
      row.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  return { drawn, menu, pick }
}

test('the 🔑 of a message and its menu say what holds of a secret, never that only its agent reads it', async () => {
  const { drawn, menu } = await menuOf('not-a-real-value')
  expect(drawn.title).toBe(`stripe-test-key\n${SECRET_SAYS}`)
  expect(menu.textContent).toContain('🔑 stripe-test-key · kept out of the chat')
  expect(`${drawn.title} ${menu.textContent}`).not.toMatch(/only (the|its) agent/i)
})
