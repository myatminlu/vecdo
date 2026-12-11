// @vitest-environment jsdom
import type { TextChip } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { type Chip, outgoing, SECRET_SAYS, textOf } from '../src/renderer/composer/chips.ts'
import menuStyles from '../src/renderer/parts/Menu.module.css'
import { ChipWords } from '../src/renderer/task/ChipWords.tsx'
import type { SecretActions } from '../src/renderer/task/Secret.tsx'
import { SHOWN_START, startOf } from '../src/shared/secrets.ts'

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
  const heading = () => menu.querySelector(`.${menuStyles.heading}`)?.textContent ?? ''
  return { drawn, menu, pick, heading }
}

test('the 🔑 of a message and its menu say what holds of a secret, never that only its agent reads it', async () => {
  const { drawn, menu } = await menuOf('not-a-real-value')
  expect(drawn.title).toBe(`stripe-test-key\n${SECRET_SAYS}`)
  expect(menu.textContent).toContain('🔑 stripe-test-key · kept out of the chat')
  expect(`${drawn.title} ${menu.textContent}`).not.toMatch(/only (the|its) agent/i)
})

test('Show in the menu of a 🔑 puts the start of a long value, or of one of many lines, into its one line', async () => {
  // Made of parts: no key of anyone.
  const key = ['-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXk'.repeat(4), '-----END OPENSSH PRIVATE KEY-----']
  const long = await menuOf(key.join('\n'))
  await long.pick('Show for 10 seconds')
  // The menu stays open, or nothing of the value would ever show.
  expect(document.querySelector('[role="menu"]')).toBe(long.menu)
  expect(long.heading()).toBe('-----BEGIN OPENSSH PRIVA… · hides in 10 s')
  expect(long.menu.textContent).not.toContain('b3BlbnNzaC1rZXk')
  // Copy gives all of it, and the heading says that it was copied. Not the clipboard of this computer: jsdom has none.
  let copied = ''
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copied = text
      },
    },
  })
  await long.pick('Copy')
  expect(copied).toBe(key.join('\n'))
  expect(long.heading()).toBe('Copied · it leaves the clipboard in 60 s')
  await done?.()
  document.body.replaceChildren()
  // A short one shows whole, as before.
  const short = await menuOf('Xy7-pq9-Zz4')
  await short.pick('Show for 10 seconds')
  expect(short.heading()).toBe('Xy7-pq9-Zz4 · hides in 10 s')
  await short.pick('Hide')
  expect(short.heading()).toBe('🔑 stripe-test-key · kept out of the chat')
})

test('the start of a value is its first line, cut by whole letters, with … only where more comes', () => {
  expect(startOf('short')).toBe('short')
  expect(startOf('  one line\n')).toBe('one line')
  expect(startOf('first\r\nsecond')).toBe('first…')
  expect(startOf('a'.repeat(SHOWN_START))).toBe('a'.repeat(SHOWN_START))
  expect(startOf('a'.repeat(SHOWN_START + 1))).toBe(`${'a'.repeat(SHOWN_START)}…`)
  expect(startOf('🔑🔑🔑', 2)).toBe('🔑🔑…')
  expect(startOf('')).toBe('')
})
