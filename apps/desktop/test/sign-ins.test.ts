// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, Family, SignInState } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { AccountsPage } from '../src/renderer/accounts/AccountsPage.tsx'
import { AddAccount } from '../src/renderer/accounts/AddAccount.tsx'
import { KeepAccounts } from '../src/renderer/accounts/KeepAccounts.tsx'
import { runSignIn, useSignIns } from '../src/renderer/accounts/sign-ins.ts'
import { needsSetup, startNote } from '../src/renderer/first-launch/plan.ts'
import { AgentsPage } from '../src/renderer/settings/AgentsPage.tsx'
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

/** An engine whose sign-ins never end by themselves. `how`: how they get their answer, where a code can be one. */
function engine(accounts: Account[] = [], how: { state: SignInState | null } = { state: null }) {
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
      if (method === 'account.signInState') return how.state
      if (method === 'account.signInByCode') how.state = { by: 'code', why: 'asked' }
      if (method === 'account.signInCode' && (params as unknown as { code: string }).code.startsWith('http'))
        throw new Error('That is an address.')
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

const settingsPage = (client: EngineClient, accounts: Account[]) =>
  createElement(AgentsPage, {
    state: { client } as EngineState,
    data: { accounts, chats: [], settings: undefined } as unknown as EngineData,
  })
const Dialog = ({ client, accounts }: { client: EngineClient; accounts: Account[] }) =>
  createElement(KeepAccounts, { client, accounts, onClose: () => {} })
/** Opens the row of an account in the settings. */
const open = async (label: string) => {
  const row = [...document.querySelectorAll('button')].find((one) => one.textContent?.includes(label))
  await act(async () => row?.click())
}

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

/** Until the window asked the engine again how the sign-in gets its answer. */
const looked = () => act(() => new Promise((resolve) => setTimeout(resolve, 1_100)))
const type = async (text: string) => {
  const field = document.querySelector<HTMLInputElement>('input[placeholder="Paste the code"]')
  if (!field) throw new Error('no field for the code')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('Accounts: a sign-in whose browser does not come back goes on with a code, which the window forgets', async () => {
  const antigravity = accountOf('one', 'antigravity', { home: '/own' })
  const { client, asked } = engine([antigravity], { state: { by: 'browser', why: null } })
  await show(page(client, [antigravity]))
  await press('Sign in')
  expect(buttons()).not.toContain('Use a code instead') // not before the engine says that it can
  await looked()
  expect(document.body.textContent).toContain('Does the browser show an error instead of coming back?')
  await press('Use a code instead')
  expect(asked('account.signInByCode')).toEqual([{ id: 'one' }])
  await looked()
  expect(document.body.textContent).toContain('Waiting for the code')
  expect(document.body.textContent).toContain('copy it and paste it here')
  // The user asked for it, so nothing says that the computer is in the way.
  expect(document.body.textContent).not.toContain('This computer does not let the browser come back')
  await type('http://localhost:4321/auth/callback')
  await press('Continue')
  expect(document.querySelector('[role=alert]')?.textContent).toBe('That is an address.')
  await type(' a-code ')
  await press('Continue')
  expect(asked('account.signInCode').at(-1)).toEqual({ id: 'one', code: ' a-code ' })
  expect(document.querySelector<HTMLInputElement>('input[aria-label="Code of the sign-in page"]')?.value).toBe('')
  expect(document.querySelector('[role=alert]')).toBeNull()
  // A new sign-in asks for a new code, also when nothing came of the one before.
  await press('Try again')
  await looked()
  await type('another-code')
  await press('Continue')
  expect(asked('account.signInCode').at(-1)).toEqual({ id: 'one', code: 'another-code' })
})

test('Add an account: where nothing gets back to the agent, the dialog asks for the code by itself and says why', async () => {
  // The account of Antigravity that was never signed in, whose id is another one than that of the dialog.
  const there = accountOf('there', 'antigravity', { home: '/own' })
  const { client, asked } = engine([there], { state: { by: 'code', why: 'unreachable' } })
  await show(createElement(AddAccount, { state: { client }, start: 'antigravity', onClose: () => {} }))
  await press('Connect account')
  await looked()
  expect(asked('account.signInState')).toEqual([{ id: 'there' }])
  expect(document.body.textContent).toContain(
    'This computer does not let the browser come back to the agent by itself.',
  )
  await type('a-code')
  await press('Continue')
  expect(asked('account.signInCode')).toEqual([{ id: 'there', code: 'a-code' }])
})

test('Accounts: a sign-in that began in the setup shows there too, and is cancelled there', async () => {
  const codex = accountOf('two', 'codex', { home: '/own' })
  const { client } = engine([codex])
  let heard: AbortSignal | undefined
  const began = runSignIn(client, 'two', 'account.login', (signal) => {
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

test.each([
  ['Accounts', 'Separate account', page],
  ['Settings', 'Keep it as it is', settingsPage],
])('%s: Try again of a separate login stays one, also after the user was on another page', async (_, name, screen) => {
  // The login of the terminal: a plain sign-in would take its place there.
  const shared = accountOf('one', 'claude', { info: { ...signedIn } as Account['info'] })
  const { client, asked } = engine([shared])
  await show(screen(client, [shared]))
  if (screen === settingsPage) await open('one of claude')
  await press(name)
  expect(asked('account.separate')).toHaveLength(1)
  unmounts.pop()?.()
  document.body.replaceChildren()
  await show(screen(client, [shared]))
  if (screen === settingsPage) await open('one of claude')
  await press('Try again')
  expect(asked('account.separate')).toEqual([{ id: 'one' }, { id: 'one' }])
  expect(asked('account.login')).toEqual([])
})

test('Accounts: Try again of a plain sign-in stays one too', async () => {
  const own = accountOf('one', 'claude', { home: '/own' })
  const { client, asked } = engine([own])
  await show(page(client, [own]))
  await press('Sign in')
  unmounts.pop()?.()
  await show(page(client, [own]))
  await press('Try again')
  expect(asked('account.login')).toHaveLength(2)
  expect(asked('account.separate')).toEqual([])
})

test('keeping accounts knows a separate login that began on another page, and takes a plain one for none', async () => {
  const accounts = ['one', 'two'].map((id) => accountOf(id, 'claude', { info: { ...signedIn } as Account['info'] }))
  const { client, asked } = engine(accounts)
  const both = createElement('div', null, page(client, accounts), createElement(Dialog, { client, accounts }))
  await show(both)
  await press('Separate account')
  // The row of the page and that of the dialog show the same one.
  expect(buttons().filter((name) => name === 'Try again')).toHaveLength(2)
  await press('Try again', 1)
  expect(asked('account.separate')).toEqual([{ id: 'one' }, { id: 'one' }])
  await press('Cancel')
  void runSignIn(client, 'two', 'account.login', () => new Promise(() => {}))
  await act(async () => {})
  expect(buttons().filter((name) => name === 'Try again')).toHaveLength(1)
  unmounts.pop()?.()
  document.body.replaceChildren()

  // One that has its own folder by now is kept already.
  const { client: later } = engine()
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(createElement(Dialog, { client: later, accounts })))
  const moved = accounts.map((account) => (account.id === 'one' ? { ...account, home: '/own' } : account))
  await act(async () => root.render(createElement(Dialog, { client: later, accounts: moved })))
  expect(document.body.textContent).toContain('Kept')
  expect(buttons()).toContain('Keep the other 1')
})

test('Add an account: when the page behind it goes, its sign-in ends too, as no other page shows it', async () => {
  const { client, asked } = engine()
  await show(createElement(AddAccount, { state: { client }, onClose: () => {} }))
  await press('Connect account')
  const [{ id }] = asked('account.login') as [{ id: string }]
  unmounts.pop()?.()
  expect(asked('account.stopLogin')).toEqual([{ id }])
  expect(asked('account.remove')).toEqual([{ id }])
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
  const said = runSignIn(client, 'one', 'account.login', () => over.promise).catch((error: Error) => error.message)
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
  expect(cutsOff({ signIns: 0, installing: [] })).toBeNull()
  expect(cutsOff({ signIns: 2, installing: [] })?.text).toContain('2 sign-ins still wait')
  const codex = { what: 'codex', update: false } as const
  expect(cutsOff({ signIns: 0, installing: [codex] })).toEqual({
    text: 'Codex is still being installed. Restarting now stops that, and you install again when Vecdo is back.',
    later: 'When it is done',
  })
  // The same question for an update, which leaves the version of before when it is cut off.
  const claude = { what: 'claude', update: true } as const
  expect(cutsOff({ signIns: 0, installing: [claude] })).toEqual({
    text: 'Claude Code is still being updated. Restarting now stops that: the version that you have stays, and you can update again when Vecdo is back.',
    later: 'When it is done',
  })
  const all = cutsOff({ signIns: 0, installing: [codex, claude, { what: 'antigravity', update: true }] })
  expect(all?.text).toContain('Codex is still being installed.')
  expect(all?.text).toContain('Claude Code and Antigravity are still being updated.')
  expect(all?.later).toBe('When they are done')
  // Nobody knows when a sign-in in the browser ends, so no restart waits for one.
  expect(cutsOff({ signIns: 1, installing: [claude] })?.later).toBeNull()
})
