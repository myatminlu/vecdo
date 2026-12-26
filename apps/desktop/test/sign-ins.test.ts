// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, Family } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { AccountsPage } from '../src/renderer/accounts/AccountsPage.tsx'
import { AddAccount } from '../src/renderer/accounts/AddAccount.tsx'
import { KeepAccounts } from '../src/renderer/accounts/KeepAccounts.tsx'
import { runSignIn, useSignIns } from '../src/renderer/accounts/sign-ins.ts'
import { needsSetup, startNote } from '../src/renderer/first-launch/plan.ts'
import { cutsOff } from '../src/renderer/shell/update-plan.ts'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// The sign-ins of every other screen than the setup, whose browser may never come back either: each can be cancelled, and
// frees the screen with the same click, whatever the engine and the program still do.

let later = 0
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
beforeEach(() => {
  const [now, date] = [performance.now.bind(performance), Date.now.bind(Date)]
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  vi.spyOn(Date, 'now').mockImplementation(() => date() + later)
})
afterAll(() => void vi.restoreAllMocks())
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const accountOf = (id: string, family: Family, more: Partial<Account> = {}): Account => ({
  ...{ id, family, label: `${id} of ${family}`, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, info: null, email: null, checkedAt: null, removedAt: null },
  ...more,
})
const signedIn = { signedIn: true, email: 'saya@example.com', plan: 'Max', models: [], limits: [] }

/** An engine whose sign-ins never end by themselves. */
function engine(accounts: Account[] = []) {
  const calls: [string, unknown][] = []
  const answers: ((account: Partial<Account>) => void)[] = []
  const client = {
    request: async (method: string, params: { id: string; family: Family }) => {
      calls.push([method, params])
      if (method === 'account.list') return [...accounts]
      if (method === 'agent.list' || method === 'mcp.list') return []
      if (method === 'account.add') accounts.push(accountOf(params.id, params.family, { home: '/own' }))
      if (method === 'account.login' || method === 'account.separate') {
        return new Promise((resolve) => answers.push(resolve))
      }
      if (method === 'account.stopLogin') return new Promise(() => {})
      return accounts.find(({ id }) => id === params.id)
    },
  } as unknown as EngineClient
  const asked = (method: string) => calls.filter(([one]) => one === method).map(([, params]) => params)
  return { client, asked, answers }
}

async function show(element: ReactElement) {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(element))
}
const buttons = () => [...document.querySelectorAll('button')].map((button) => button.textContent)
const press = async (name: string, at = 0) => {
  const button = [...document.querySelectorAll('button')].filter((one) => one.textContent === name)[at]
  if (!button) throw new Error(`no "${name}" in: ${buttons().join(', ')}`)
  if (button.disabled) throw new Error(`"${name}" is off`)
  later += MEANT_MS + 1
  await act(async () => button.click())
}
/** How many sign-ins the window waits for. */
const Count = ({ client }: { client: EngineClient }) => createElement('i', null, useSignIns(client).length)
const page = (client: EngineClient, accounts: Account[]) =>
  createElement(AccountsPage, {
    state: { client } as EngineState,
    data: { accounts, chats: [], settings: undefined } as unknown as EngineData,
    ...{ adding: false, onAdding: () => {} },
  })

test('Accounts: a sign-in that waits has Try again and Cancel, and the row is free with the click', async () => {
  const claude = accountOf('one', 'claude', { home: '/own' })
  const { client, asked } = engine([claude])
  await show(page(client, [claude]))
  await press('Sign in')
  expect(document.body.textContent).toContain('Waiting for your browser')
  expect(document.body.textContent).toContain('Needs a paid Claude plan')
  await press('Try again')
  expect(asked('account.login')).toEqual([{ id: 'one' }, { id: 'one' }])
  await press('Cancel')
  expect(asked('account.stopLogin')).toEqual([{ id: 'one' }, { id: 'one' }])
  expect(document.body.textContent).not.toContain('Waiting for your browser')
  expect(buttons()).toContain('Sign in')
})

test('Accounts: a sign-in that began in the setup shows there too, and is cancelled there', async () => {
  const codex = accountOf('two', 'codex', { home: '/own' })
  const { client } = engine([codex])
  let heard: AbortSignal | undefined
  const began = runSignIn(client, 'two', (signal) => {
    heard = signal
    return new Promise(() => {})
  })
  await show(page(client, [codex]))
  await press('Cancel')
  expect(heard?.aborted).toBe(true)
  expect(await began).toBeNull()
  expect(buttons()).toContain('Sign in')
})

test('keeping an account in a folder of its own can be cancelled, and then it asks for no other one', async () => {
  const accounts = ['one', 'two'].map((id) => accountOf(id, 'claude', { info: { ...signedIn } as Account['info'] }))
  const { client, asked } = engine(accounts)
  const closed = vi.fn()
  await show(createElement(KeepAccounts, { client, accounts, onClose: closed }))
  await press('Keep all')
  expect(asked('account.separate')).toHaveLength(1)
  await press('Cancel')
  expect(asked('account.stopLogin')).toHaveLength(1)
  expect(asked('account.separate')).toHaveLength(1)
  // The other Cancel closes the dialog also while one waits.
  await press('Keep')
  await press('Cancel', 1)
  expect(closed).toHaveBeenCalledOnce()
  expect(asked('account.stopLogin')).toHaveLength(2)
})

test('Add an account: Cancel ends the sign-in, closes the dialog, and keeps no account of it', async () => {
  const { client, asked } = engine()
  const closed = vi.fn()
  await show(createElement(AddAccount, { state: { client }, onClose: closed }))
  expect(document.body.textContent).toContain('Needs a paid Claude plan or a Console account, not the free plan')
  await press('Connect account')
  expect(document.body.textContent).toContain('Waiting for your browser')
  const [{ id }] = asked('account.login') as [{ id: string }]
  await press('Try again')
  expect(asked('account.login')).toEqual([{ id }, { id }])
  expect(asked('account.add')).toHaveLength(1)
  await press('Cancel')
  expect(closed).toHaveBeenCalledOnce()
  expect(asked('account.stopLogin')).toEqual([{ id }, { id }])
  expect(asked('account.remove')).toEqual([{ id }])
})

test('Add an account: Esc does the same, and an account that was there before stays', async () => {
  const { client, asked, answers } = engine([accountOf('there', 'claude')])
  const [closed, added] = [vi.fn(), vi.fn()]
  await show(createElement(AddAccount, { state: { client }, onClose: closed, onAdded: added }))
  await press('Connect account')
  expect(asked('account.login')).toEqual([{ id: 'there' }])
  await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(closed).toHaveBeenCalledOnce()
  // What its browser says after that is taken by nobody.
  await act(async () => answers[0]?.(accountOf('there', 'claude', { info: signedIn as Account['info'] })))
  expect(added).not.toHaveBeenCalled()
  expect(asked('account.remove')).not.toContainEqual({ id: 'there' })
})

test('a sign-in that fails says so, and neither that one nor a cancelled one stays in the list', async () => {
  const { client } = engine()
  await show(createElement(Count, { client }))
  const count = () => document.querySelector('i')?.textContent
  const over = Promise.withResolvers<never>()
  const said = runSignIn(client, 'one', () => over.promise).catch((error: Error) => error.message)
  await act(async () => {})
  expect(count()).toBe('1')
  await act(async () => over.reject(new Error('the port is taken')))
  expect(await said).toBe('the port is taken')
  expect(count()).toBe('0')
})

test('the setup is shown until the user started, also after the app was closed in the middle of a sign-in', () => {
  const never = accountOf('one', 'claude')
  expect(needsSetup([], { cliSetupDone: false })).toBe(true)
  expect(needsSetup([never], { cliSetupDone: false })).toBe(true)
  expect(needsSetup([never], { cliSetupDone: true })).toBe(false)
  expect(needsSetup([{ ...never, info: signedIn as Account['info'] }], { cliSetupDone: false })).toBe(false)
  // One that is signed out now was in use, and so is a key.
  expect(needsSetup([{ ...never, email: 'saya@example.com' }], { cliSetupDone: false })).toBe(false)
  expect(needsSetup([{ ...never, kind: 'key' }], { cliSetupDone: false })).toBe(false)
})

test('the setup and an update say what goes on and what would be cut off', () => {
  const at = { agents: null, signingIn: false, installing: false }
  expect(startNote({ ...at, signingIn: true })).toContain('The sign-in goes on')
  expect(startNote({ ...at, installing: true })).toContain('goes on meanwhile')
  expect(startNote(at)).toContain('sign in later under Accounts')
  expect(cutsOff({ signIns: 0, installs: [] })).toBeNull()
  expect(cutsOff({ signIns: 2, installs: [] })).toContain('2 sign-ins still wait')
  expect(cutsOff({ signIns: 0, installs: ['Codex'] })).toContain('Codex is still being installed.')
})
