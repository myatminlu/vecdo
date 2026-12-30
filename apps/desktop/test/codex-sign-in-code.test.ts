// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, DeviceCode, SignInState } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { AccountsPage } from '../src/renderer/accounts/AccountsPage.tsx'
import { AddAccount } from '../src/renderer/accounts/AddAccount.tsx'
import { KeepAccounts } from '../src/renderer/accounts/KeepAccounts.tsx'
import { forgetFailed } from '../src/renderer/accounts/sign-ins.ts'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// The sign-in of Codex with a code that Vecdo shows, and that the user enters on a page of OpenAI, for a browser that
// does not come back to this computer.

let later = 0
const clipboard = { texts: [] as string[], works: true }
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        if (!clipboard.works) throw new Error('Not allowed')
        clipboard.texts.push(text)
      },
    },
  })
})
beforeEach(() => {
  const [now, date] = [performance.now.bind(performance), Date.now.bind(Date)]
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  vi.spyOn(Date, 'now').mockImplementation(() => date() + later)
  Object.assign(clipboard, { texts: [], works: true })
})
afterAll(() => void vi.restoreAllMocks())
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  forgetFailed('one') // the window keeps why, and all of these tests are one window
  vi.restoreAllMocks()
})

const PAGE = 'https://auth.openai.com/codex/device'
const codexOf = (more: Partial<Account> = {}): Account => ({
  ...{ id: 'one', family: 'codex', label: 'Codex', home: '/own', kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, info: null, email: null, checkedAt: null, removedAt: null },
  ...more,
})

/** An engine whose Codex waits for the browser until the user asks for a code. `opens`: whether its page opens. */
function engine(accounts: Account[] = [codexOf()], { opens = true } = {}) {
  const calls: string[] = []
  const now: { state: SignInState | null; given: DeviceCode | null } = {
    ...{ state: { by: 'browser', why: null }, given: null },
  }
  const ends: { yes: (account: Account) => void; no: (error: Error) => void }[] = []
  const client = {
    request: async (method: string, { id }: { id: string }) => {
      calls.push(method)
      if (method === 'account.list') return [...accounts]
      if (method === 'agent.list' || method === 'mcp.list') return []
      if (method === 'account.add') accounts.push(codexOf({ id }))
      if (method === 'account.login' || method === 'account.separate')
        return new Promise<Account>((yes, no) => ends.push({ yes, no }))
      if (method === 'account.signInState') return now.state
      if (method === 'account.deviceCode') return now.given
      if (method === 'account.signInByCode') now.state = { by: 'device', why: 'asked' }
      if (method === 'account.signInByBrowser') Object.assign(now, { state: { by: 'browser', why: null }, given: null })
      if (method === 'account.openDevicePage' && !opens) throw new Error('Vecdo could not open your browser.')
      return accounts.find((account) => account.id === id)
    },
  } as unknown as EngineClient
  const asked = (method: string) => calls.filter((one) => one === method).length
  return { client, now, ends, asked }
}

async function show(element: ReactElement) {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(element))
}
const page = (client: EngineClient, accounts: Account[]) =>
  createElement(AccountsPage, {
    state: { client } as EngineState,
    data: { accounts, chats: [], settings: undefined } as unknown as EngineData,
    ...{ adding: false, onAdding: () => {} },
  })
const text = () => document.body.textContent ?? ''
const buttons = () => [...document.querySelectorAll('button')].map((button) => button.textContent)
const press = async (name: string) => {
  const button = [...document.querySelectorAll('button')].find((one) => one.textContent === name)
  if (!button) throw new Error(`no "${name}" in: ${buttons().join(', ')}`)
  if (button.disabled) throw new Error(`"${name}" is off`)
  later += MEANT_MS + 1
  await act(async () => button.click())
}
/** Until the window asked the engine again how the sign-in gets its answer. */
const looked = () => act(() => new Promise((resolve) => setTimeout(resolve, 1_100)))
const shownCode = () => document.querySelector('output')?.textContent ?? null
/** What the window says went wrong. */
const said = () => document.querySelector('[role=alert]')?.textContent ?? null

test('Accounts: a Codex whose browser does not come back shows a code, how long it counts, and forgets it', async () => {
  const { client, now, ends, asked } = engine()
  await show(page(client, [codexOf()]))
  await press('Sign in')
  expect(buttons()).not.toContain('Use a code instead') // not before the engine says that this Codex can
  await looked()
  expect(text()).toContain('Waiting for your browser')
  expect(asked('account.deviceCode')).toBe(0)

  await press('Use a code instead')
  await looked()
  expect(text()).toContain('Getting a code from OpenAI…')
  expect(buttons()).not.toContain('Copy code and open the page')
  now.given = { code: 'MADE-UPC0D', page: PAGE, left: 15 * 60_000 }
  await looked()
  expect(shownCode()).toBe('MADE-UPC0D')
  expect(text()).toMatch(/Runs out in 1[45]:\d\d/)
  expect(text()).toContain('auth.openai.com/codex/device')
  expect(text()).toContain('Never share this code')
  expect(text()).toContain('Turn on device code login in the security settings of ChatGPT')
  expect(text()).not.toContain('paste it here')

  // Nothing opens by itself, which would cover the code.
  expect(asked('account.openDevicePage')).toBe(0)
  await press('Copy code and open the page')
  expect(clipboard.texts).toEqual(['MADE-UPC0D'])
  expect(asked('account.openDevicePage')).toBe(1)
  expect(shownCode()).toBe('MADE-UPC0D')

  // It has run out: the engine gives it no more.
  now.given = null
  await looked()
  expect(shownCode()).toBeNull()
  expect(text()).toContain('This code has run out.')
  await act(async () => ends[0]?.no(new Error('The code for Codex ran out before it was entered.')))
  expect(text()).toContain('The code for Codex ran out before it was entered.')
  expect(text()).not.toContain('MADE-UPC0D')
})

test('Accounts: from the code back to the browser, and the code is gone with the press', async () => {
  const { client, now, asked } = engine()
  now.state = { by: 'device', why: 'asked' }
  now.given = { code: 'MADE-UPC0D', page: PAGE, left: 60_000 }
  await show(page(client, [codexOf()]))
  await press('Sign in')
  await looked()
  expect(shownCode()).toBe('MADE-UPC0D')
  await press('Use the browser instead')
  expect(asked('account.signInByBrowser')).toBe(1)
  expect(shownCode()).toBeNull()
  await looked()
  expect(text()).toContain('Waiting for your browser')
  expect(buttons()).toContain('Use a code instead')
})

test('Accounts: Cancel and the end of the sign-in take the code off the screen', async () => {
  const { client, now, ends, asked } = engine()
  now.state = { by: 'device', why: 'asked' }
  now.given = { code: 'MADE-UPC0D', page: PAGE, left: 60_000 }
  await show(page(client, [codexOf()]))
  await press('Sign in')
  await looked()
  await press('Cancel')
  expect(shownCode()).toBeNull()
  expect(asked('account.stopLogin')).toBe(1)
  // Another sign-in begins without the code of the one before.
  now.given = null
  await press('Sign in')
  expect(text()).not.toContain('MADE-UPC0D')
  now.given = { code: 'OTHER-C0DE', page: PAGE, left: 60_000 }
  await looked()
  expect(shownCode()).toBe('OTHER-C0DE')
  await act(async () => ends[1]?.yes(codexOf()))
  expect(shownCode()).toBeNull()
})

test('Accounts: a page that does not open says so, and the code stays', async () => {
  const { client, now, asked } = engine([codexOf()], { opens: false })
  now.state = { by: 'device', why: 'asked' }
  now.given = { code: 'MADE-UPC0D', page: PAGE, left: 60_000 }
  await show(page(client, [codexOf()]))
  await press('Sign in')
  await looked()
  await press('Copy code and open the page')
  expect(asked('account.openDevicePage')).toBe(1)
  expect(said()).toBe('Vecdo could not open your browser.')
  expect(clipboard.texts).toEqual(['MADE-UPC0D'])
  expect(shownCode()).toBe('MADE-UPC0D')
  expect(buttons()).toContain('Copy code and open the page') // it was not opened yet
})

test('Accounts: a clipboard that is closed says so, and the page opens all the same', async () => {
  const { client, now, asked } = engine()
  now.state = { by: 'device', why: 'asked' }
  now.given = { code: 'MADE-UPC0D', page: PAGE, left: 60_000 }
  await show(page(client, [codexOf()]))
  await press('Sign in')
  await looked()
  clipboard.works = false
  await press('Copy code and open the page')
  expect(asked('account.openDevicePage')).toBe(1)
  expect(said()).toBe('Vecdo could not copy the code. Type it on the page as it stands here.')
  expect(clipboard.texts).toEqual([])
  expect(shownCode()).toBe('MADE-UPC0D')
  // Once it can be copied, nothing is wrong any more.
  clipboard.works = true
  await press('Copy and open it again')
  expect(asked('account.openDevicePage')).toBe(2)
  expect(said()).toBeNull()
  expect(clipboard.texts).toEqual(['MADE-UPC0D'])
})

test('Add an account shows the code too', async () => {
  const { client, now } = engine([])
  now.state = { by: 'device', why: 'asked' }
  now.given = { code: 'MADE-UPC0D', page: PAGE, left: 60_000 }
  await show(createElement(AddAccount, { state: { client }, start: 'codex', onClose: () => {} }))
  await press('Connect account')
  await looked()
  expect(shownCode()).toBe('MADE-UPC0D')
})

test('Keep your accounts shows the code too', async () => {
  const info = { signedIn: true, email: 'saya@example.com', plan: 'Plus', models: [], limits: [] } as Account['info']
  const shared = [codexOf({ home: null, info })]
  const { client, now } = engine(shared)
  now.state = { by: 'device', why: 'asked' }
  now.given = { code: 'MADE-UPC0D', page: PAGE, left: 60_000 }
  await show(createElement(KeepAccounts, { client, accounts: shared, onClose: () => {} }))
  await press('Keep all')
  await looked()
  expect(shownCode()).toBe('MADE-UPC0D')
})
