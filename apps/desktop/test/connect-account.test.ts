// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Agent,
  BOT_DEFAULTS,
  DECIDER_DEFAULTS,
  type Family,
  type Model,
  type Project,
  type Result,
  type VecdoBot,
} from '@vecdo/protocol'
import { act, createElement, type ReactElement, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { AccountsPage } from '../src/renderer/accounts/AccountsPage.tsx'
import { connectLogin } from '../src/renderer/accounts/connect.ts'
import { runSignIn } from '../src/renderer/accounts/sign-ins.ts'
import { botPicker } from '../src/renderer/bot/choice.ts'
import type { Choice } from '../src/renderer/composer/choice.ts'
import { readDraft, saveDraft } from '../src/renderer/composer/drafts.ts'
import { type EngineData, type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// The message box of somebody without an account, as the owner asked on 2026-12-28: it offers to connect one in the
// place of models that nobody can run, and what they wrote stays through the sign-in and is never sent by itself.

let window_: typeof import('../src/renderer/new-conversation/NewConversation.tsx') &
  typeof import('../src/renderer/composer/Composer.tsx') &
  typeof import('../src/renderer/composer/ConnectAccount.tsx')

/** So much later it is than the clock says, so that the tests need not wait before a press counts (`useMeant`). */
let later = 0
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  ;(window as unknown as { vecdo: unknown }).vecdo = { platform: 'darwin', home: '/Users/me' }
  Element.prototype.scrollIntoView = () => {}
  window_ = {
    ...(await import('../src/renderer/new-conversation/NewConversation.tsx')),
    ...(await import('../src/renderer/composer/Composer.tsx')),
    ...(await import('../src/renderer/composer/ConnectAccount.tsx')),
  }
}, 60_000)
beforeEach(() => {
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
})
afterAll(() => void vi.restoreAllMocks())
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})

const opus: Model = {
  ...{ id: 'opus', name: 'Opus 5.5', isDefault: true },
  ...{ efforts: ['low', 'medium', 'high'], defaultEffort: 'high' },
}
const info = (email: string, more: Partial<NonNullable<Account['info']>> = {}): NonNullable<Account['info']> => ({
  ...{ signedIn: true, email, plan: 'Max', models: [opus] },
  limits: [{ period: 'week', model: null, usedPercent: 10, resetsAt: null, minutes: null }],
  ...more,
})
const accountOf = (id: string, family: Family, more: Partial<Account> = {}): Account => ({
  ...{ id, family, label: 'Claude', home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, info: null, email: null, checkedAt: null, removedAt: null },
  ...more,
})
/** An account that somebody signed in to once, and that is signed out now. */
const signedOut = (id: string, family: Family, label: string) =>
  accountOf(id, family, { label, email: 'me@example.com', info: info('me@example.com', { signedIn: false }) })

const project: Project = {
  ...{ id: crypto.randomUUID(), name: 'Shop', path: '/Users/me/shop', git: false, branch: null },
  ...{ usedAt: null, createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
}
const settings = {
  ...{ askBefore: { push: true, publish: true, branch: false }, lastUsed: {}, defaults: {}, splitDefaults: {} },
  ...{ autoSwitch: false, modelOrder: [], menuModels: [], decider: DECIDER_DEFAULTS },
} as unknown as NonNullable<EngineData['settings']>

const FAMILIES = ['claude', 'codex', 'antigravity'] as const

type Installed = Result<'agent.install'>

/** An engine of its own for each window: its sign-ins end only when the test ends them, like a browser would. */
function engine(first: Account[] = []) {
  let accounts = first
  const calls: [string, Record<string, unknown>][] = []
  const heard = new Set<(accounts: Account[]) => void>()
  const kept = () => accounts.filter(({ removedAt }) => removedAt === null)
  const change = (id: unknown, more: Partial<Account>) => {
    accounts = accounts.map((account) => (account.id === id ? { ...account, ...more } : account))
    for (const listener of heard) listener(kept())
  }
  const byId = (id: unknown) => {
    const account = accounts.find((one) => one.id === id)
    if (!account) throw new Error('No such account')
    if (account.removedAt !== null) throw new Error(`"${account.label}" was removed`)
    return account
  }
  const waiting = new Map<string, { back: () => void; fail: (message: string) => void }>()
  const state = {
    missing: [] as Family[],
    /** Who the CLIs are signed in as on this computer. */
    here: {} as Partial<Record<Family, string>>,
    /** How an installer ends, and when, if it is a promise. */
    installs: { ok: true, output: 'Done' } as Installed | Promise<Installed>,
    /** Another screen installs an agent already. */
    maintenance: {} as Pick<Agent, 'maintenance'>,
    /** The end of an installer that is cancelled. */
    cancelled: Promise.resolve() as Promise<unknown>,
  }
  const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
    'agent.list': ({ programsOnly }) =>
      FAMILIES.map(
        (family): Partial<Agent> => ({
          ...{ family, path: state.missing.includes(family) ? null : `/bin/${family}`, version: '1' },
          ...state.maintenance,
          defaultLogin: programsOnly
            ? null
            : { signedIn: Boolean(state.here[family]), email: state.here[family] ?? null, plan: null },
        }),
      ),
    'agent.install': async () => {
      const done = await state.installs
      if (done.ok) state.missing = []
      return done
    },
    'agent.cancelUpdate': () => state.cancelled,
    'account.list': kept,
    'account.add': ({ id, family, label, home }) => {
      if (!accounts.some((account) => account.id === id)) {
        accounts = [
          ...accounts,
          accountOf(String(id), family as Family, { label: String(label), home: home === null ? null : '/own' }),
        ]
        change(id, {})
      }
      return accounts.find((account) => account.id === id)
    },
    'account.check': ({ id }) => {
      const { family, home } = byId(id)
      const email = home === null && state.here[family]
      if (email) change(id, { email, info: info(email) })
      return byId(id)
    },
    'account.login': ({ id }) =>
      new Promise((resolve, reject) => {
        byId(id)
        waiting.set(String(id), {
          back: () => {
            change(id, { email: 'me@example.com', info: info('me@example.com') })
            resolve(byId(id))
          },
          fail: (message) => reject(new Error(message)),
        })
      }),
    'account.stopLogin': ({ id }) => waiting.get(String(id))?.fail('The sign-in was stopped.'),
    'account.signInState': () => null,
    'account.remove': ({ id }) => change(id, { removedAt: 1 }),
  }
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      calls.push([method, params])
      return (await answers[method]?.(params)) ?? []
    },
  } as unknown as EngineClient
  /** The sign-in that waits, of the account of an agent. */
  const signIn = (family: Family) => {
    const account = kept().findLast((one) => one.family === family)
    const one = account && waiting.get(account.id)
    if (!one) throw new Error(`No sign-in of ${family} waits`)
    return one
  }
  return {
    ...{ client, state, change, kept, signIn },
    asked: (method: string) => calls.filter(([one]) => one === method).map(([, params]) => params),
    listen: (listener: (accounts: Account[]) => void) => {
      heard.add(listener)
      return () => void heard.delete(listener)
    },
  }
}
type Engine = ReturnType<typeof engine>

/** What the shell gives the screens: the accounts as the engine says them, and with what a box connects one. */
function Window({
  engine,
  openAccounts,
  screen,
}: {
  engine: Engine
  openAccounts: (adding: boolean) => void
  screen: (accounts: Account[]) => ReactElement
}) {
  const [accounts, setAccounts] = useState(engine.kept())
  useEffect(() => engine.listen(setAccounts), [engine])
  const value = useMemo(() => ({ client: engine.client, accounts, openAccounts }), [engine, accounts, openAccounts])
  return createElement(window_.Connecting, { value }, screen(accounts))
}

async function show(engine: Engine, screen: (accounts: Account[]) => ReactElement) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const openAccounts = vi.fn()
  await act(async () => root.render(createElement(Window, { engine, openAccounts, screen })))
  return { holder, openAccounts }
}

/** "New conversation", with what it starts. */
async function conversation(engine: Engine, words = '') {
  if (words) saveDraft('new', words)
  const started: { words: string; accountId: string; model: string }[] = []
  const onCommand = vi.fn()
  const { holder, openAccounts } = await show(engine, (accounts) => {
    const data: EngineData = {
      ...NO_DATA,
      loaded: true,
      settings,
      accounts,
      allAccounts: accounts,
      projects: [project],
    }
    return createElement(window_.NewConversation, {
      ...{ state: { client: engine.client } as EngineState, data, projectId: project.id },
      ...{ onOpen: () => {}, onAddAccount: () => {}, onOpenAccounts: () => {}, onCommand },
      onStart: ({ outgoing, choice }) =>
        started.push({ words: outgoing.words, accountId: choice.account.id, model: choice.model }),
    })
  })
  return { holder, openAccounts, started, onCommand }
}

const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find(
    (one) => one.textContent?.includes(name) || one.getAttribute('aria-label') === name,
  )
const press = async (name: string) => {
  const found = button(name)
  if (!found) throw new Error(`no "${name}" in: ${[...document.querySelectorAll('button')].map((b) => b.textContent)}`)
  later += MEANT_MS + 1
  await act(async () => found.click())
}
/** The rows of the menu that is open, by their names and what stands under them. */
const rows = () => [...document.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent ?? '')
const line = () => document.querySelector('[role="status"]')?.textContent ?? ''
const words = () => document.querySelector('[data-composer]')?.textContent

test('without an account the box offers to connect one of the three agents, and no model that nobody can run', async () => {
  const one = engine()
  const { holder, openAccounts } = await conversation(one)
  expect(holder.textContent).toContain('Connect an account')
  expect(holder.textContent).not.toContain('Open Accounts')
  await press('Connect an account')
  expect(rows()).toEqual([
    expect.stringMatching(/^ClaudeNeeds a paid Claude plan/),
    expect.stringMatching(/^CodexNeeds a ChatGPT account/),
    expect.stringMatching(/^AntigravityNeeds a personal Google account/),
    'Use an API key…',
  ])
  await press('Use an API key…')
  expect(openAccounts).toHaveBeenCalledWith(true)
})

test('the shortcut of a model opens that menu too while there is no account, and chooses nothing', async () => {
  const one = engine()
  await conversation(one, 'Ship it')
  const pressed = new KeyboardEvent('keydown', { key: '2', ctrlKey: true, metaKey: true, cancelable: true })
  await act(async () => void window.dispatchEvent(pressed))
  expect(pressed.defaultPrevented).toBe(true)
  expect(rows()).toHaveLength(4)
  expect(rows()[0]).toMatch(/^Claude/)
  expect(one.asked('account.add')).toEqual([])
  expect(words()).toBe('Ship it')
})

test('Send without an account opens that menu, sends nothing and keeps the words', async () => {
  const one = engine()
  const { started } = await conversation(one, 'ဈေးဆိုင် စာမျက်နှာကို ပြင်ပေးပါ')
  await press('Send')
  expect(document.querySelector('[role="menu"]')?.textContent).toContain(
    'Connect an account to send your message. It stays in the box.',
  )
  expect(started).toEqual([])
  expect(words()).toBe('ဈေးဆိုင် စာမျက်နှာကို ပြင်ပေးပါ')
  expect(one.asked('account.add')).toEqual([]) // nothing was picked yet
})

test('the words stay through the sign-in, are not sent by it, and can be sent right after it', async () => {
  const one = engine()
  const { holder, started } = await conversation(one, 'Ship it')
  await press('Send')
  await press('Claude')
  expect(document.querySelector('[role="menu"]')).toBeNull()
  expect(line()).toContain('Waiting for your browser')
  expect(line()).toContain('Your message stays here.')
  // Send meanwhile says that nothing was sent, and begins nothing twice.
  await press('Send')
  expect(line()).toContain('Not sent yet. Your message waits here until Claude is connected.')
  expect(one.asked('account.login')).toHaveLength(1)
  expect(started).toEqual([])

  await act(async () => one.signIn('claude').back())
  expect(line()).toBe('Claude is connected. Your message is ready to send.')
  expect(started).toEqual([])
  expect(words()).toBe('Ship it')
  expect(readDraft('new')).toBe('Ship it')
  expect(button('Connect an account', holder)).toBeUndefined()
  expect(holder.textContent).toContain('Opus 5.5')
  await press('Send')
  expect(started).toEqual([{ words: 'Ship it', accountId: one.kept()[0]?.id, model: 'opus' }])
})

test('who is signed in on this computer already is told so, and needs no browser', async () => {
  const one = engine()
  one.state.here.codex = 'me@example.com'
  await conversation(one, 'Ship it')
  await press('Connect an account')
  expect(rows()[1]).toBe('CodexSigned in on this computer. One click, and it is ready')
  await press('Codex')
  expect(line()).toBe('Codex is connected. Your message is ready to send.')
  expect(one.asked('account.login')).toEqual([])
})

test('Cancel frees the box with the click, and an account that nobody signed in to does not stay', async () => {
  const one = engine()
  await conversation(one, 'Ship it')
  await press('Connect an account')
  await press('Claude')
  const [first] = one.kept()
  await press('Cancel')
  expect(line()).toBe('')
  expect(one.asked('account.stopLogin')).toEqual([{ id: first?.id }])
  expect(one.kept()).toEqual([])
  expect(words()).toBe('Ship it')
  // The next one is a new account, not the one that went.
  await press('Connect an account')
  await press('Claude')
  await act(async () => one.signIn('claude').back())
  expect(line()).toContain('Claude is connected.')
  expect(one.kept().map(({ id }) => id)).not.toContain(first?.id)
})

test('a sign-in that does not work says why and stays, and Try again adds no second account', async () => {
  const one = engine()
  await conversation(one, 'Ship it')
  await press('Connect an account')
  await press('Claude')
  await act(async () => one.signIn('claude').fail('This account has no plan for Claude Code.'))
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    'Claude is not connected. This account has no plan for Claude Code.',
  )
  expect(line()).toContain('Your message stays here.')
  // Send is about an account again, because none is on its way.
  await press('Send')
  expect(rows()).toHaveLength(4)
  await press('Try again')
  expect(line()).toContain('Waiting for your browser')
  await act(async () => one.signIn('claude').back())
  expect(line()).toContain('Claude is connected.')
  expect(one.kept()).toHaveLength(1)
})

test('picking the same agent once more is a new try of it, and another one takes its place', async () => {
  const one = engine()
  await conversation(one)
  await press('Connect an account')
  await press('Claude')
  await press('Connect an account')
  await press('Claude')
  expect(one.asked('account.login')).toHaveLength(2)
  expect(one.kept()).toHaveLength(1)
  await press('Connect an account')
  await press('Codex')
  expect(line()).toContain('Needs a ChatGPT account')
  expect(one.kept().map(({ family }) => family)).toEqual(['codex'])
})

test('an agent that is not here is installed first, and says why when that does not work', async () => {
  const one = engine()
  one.state.missing = ['claude']
  one.state.installs = { ok: false, output: 'Fetching…\nDownload failed', help: 'Check your internet connection.' }
  await conversation(one, 'Ship it')
  await press('Connect an account')
  expect(rows()[0]).toMatch(/Vecdo installs Claude Code first$/)
  expect(rows()[1]).not.toContain('Vecdo installs')
  await press('Claude')
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    'Claude is not connected. Claude Code did not install. Download failed. Check your internet connection.',
  )
  expect(button('Installation help')).toBeDefined()
  expect(one.kept()).toEqual([])
  one.state.installs = { ok: true, output: 'Done' }
  await press('Try again')
  expect(line()).toContain('Waiting for your browser')
  expect(one.kept()).toHaveLength(1)
})

const CANCELLED: Installed = {
  ...{ ok: false, cancelled: true },
  output: 'The installation of Claude Code was cancelled.',
}
/** A box that waits for an installer, with what ends that. */
async function installing(maintenance: Pick<Agent, 'maintenance'> = {}) {
  const one = engine()
  let end: (result: Installed) => void = () => {}
  Object.assign(one.state, { missing: ['claude'], maintenance })
  one.state.installs = new Promise((resolve) => {
    end = resolve
  })
  await conversation(one, 'Ship it')
  await press('Connect an account')
  await press('Claude')
  expect(line()).toContain('Installing Claude Code')
  return { one, end: (result: Installed) => act(async () => end(result)) }
}

test('Cancel while an agent is installed frees the box and ends the installer, and a new try waits for that', async () => {
  const { one, end } = await installing()
  let ended = () => {}
  one.state.cancelled = new Promise<void>((resolve) => {
    ended = resolve
  })
  await press('Cancel')
  expect(line()).toBe('')
  expect(one.asked('agent.cancelUpdate')).toEqual([{ what: 'claude' }])
  await press('Connect an account')
  one.state.installs = { ok: true, output: 'Done' }
  await press('Claude')
  await end(CANCELLED)
  expect(one.asked('agent.install')).toHaveLength(1)
  expect(line()).toContain('Connecting Claude')
  await act(async () => ended())
  expect(one.asked('agent.install')).toHaveLength(2)
  expect(line()).toContain('Waiting for your browser')
  expect(words()).toBe('Ship it')
})

test('Cancel in a box leaves an installer that another screen began, and ends that of its own first try', async () => {
  const other = await installing({ maintenance: 'install' })
  await press('Cancel')
  expect(line()).toBe('')
  expect(other.one.asked('agent.cancelUpdate')).toEqual([])
  for (const unmount of unmounts.splice(0)) unmount()

  const { one } = await installing()
  one.state.maintenance = { maintenance: 'install' } // which is that of this box
  await press('Connect an account')
  await press('Claude')
  expect(line()).toContain('Installing Claude Code')
  await press('Cancel')
  expect(one.asked('agent.cancelUpdate')).toEqual([{ what: 'claude' }])
})

test('an installer that is cancelled on another screen, like Accounts, leaves the box free without a word', async () => {
  const { one, end } = await installing()
  await end(CANCELLED)
  expect(line()).toBe('')
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(one.asked('agent.cancelUpdate')).toEqual([])
  expect(words()).toBe('Ship it')
})

test('an account that is signed out is offered to sign in again, as the same account', async () => {
  const one = engine([signedOut('work', 'claude', 'Work'), signedOut('gemini', 'antigravity', 'Antigravity')])
  const { holder } = await conversation(one, 'Ship it')
  expect(holder.textContent).toContain('2 accountsSigned out')
  await press('Signed out')
  // Antigravity has one login for the whole computer, so there is no other one of it to connect.
  expect(rows().map((row) => row.slice(0, 10))).toEqual([
    'WWorkme@ex',
    'AAntigravi',
    'ClaudeNeed',
    'CodexNeeds',
    'Use an API',
  ])
  await press('Work')
  expect(one.asked('account.login')).toEqual([{ id: 'work' }])
  await press('Cancel')
  expect(one.kept().map(({ id }) => id)).toEqual(['work', 'gemini']) // an account of theirs never goes
  await press('Signed out')
  await press('Work')
  await act(async () => one.signIn('claude').back())
  expect(line()).toBe('Work is connected. Your message is ready to send.')
})

test('an account that is paused or has nothing left is not none: its models stay', async () => {
  const used = info('me@example.com', {
    limits: [{ period: 'week', model: null, usedPercent: 100, resetsAt: null, minutes: null }],
  })
  // One that is paused Vecdo never chooses by itself, so the user picks it.
  for (const [more, says] of [
    [{ pause: { from: 0, until: null } }, 'Choose account'],
    [{ info: used }, 'Opus 5.5'],
  ] as const) {
    const one = engine([accountOf('work', 'claude', { info: info('me@example.com'), ...more })])
    const { holder } = await conversation(one)
    expect(button('Connect an account')).toBeUndefined()
    expect(line()).toBe('')
    await press(says)
    expect(document.querySelector('[data-model-menu]')?.textContent).toContain('Opus 5.5')
    holder.remove()
  }
})

test('an account that another window connects, or a sign-in of another screen, is the same here', async () => {
  const one = engine()
  const { holder } = await conversation(one, 'Ship it')
  // Like the setup, which goes on after it was left.
  await act(async () => void one.client.request('account.add', { id: 'theirs', family: 'claude', label: 'Claude' }))
  await act(async () => {
    void runSignIn(one.client, 'theirs', 'account.login', () => one.client.request('account.login', { id: 'theirs' }))
  })
  expect(line()).toContain('Waiting for your browser')
  await press('Send')
  expect(line()).toContain('Not sent yet.')
  // Its own box says what goes wrong with it from the moment that it is tried again there.
  await press('Try again')
  expect(one.kept()).toHaveLength(1)
  await act(async () => one.signIn('claude').fail('No plan.'))
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('Claude is not connected. No plan.')
  // Another window signs in to it meanwhile: nothing has to be connected any more.
  await act(async () => one.change('theirs', { email: 'me@example.com', info: info('me@example.com') }))
  expect(holder.textContent).toContain('Opus 5.5')
  expect(line()).toBe('')
})

test('a sign-in of another screen that failed stands in the box too, with the way on', async () => {
  const one = engine()
  await act(async () => void one.client.request('account.add', { id: 'fails', family: 'claude', label: 'Claude' }))
  const began = runSignIn(one.client, 'fails', 'account.login', () =>
    one.client.request('account.login', { id: 'fails' }),
  ).catch(() => {})
  await act(async () => one.signIn('claude').fail('No plan.'))
  await began
  // Only now does the user come to a message box, like after the setup.
  await conversation(one, 'Ship it')
  const alert = () => document.querySelector('[role="alert"]')?.textContent
  expect(alert()).toBe('Claude is not connected. No plan.')
  await press('Try again')
  expect(line()).toContain('Waiting for your browser')
  expect(one.kept()).toHaveLength(1)
  await act(async () => one.signIn('claude').fail('Still no plan.'))
  expect(alert()).toBe('Claude is not connected. Still no plan.')
  await press('Close')
  expect(line()).toBe('')
  // It was there before the box, so it stays.
  expect(one.kept()).toHaveLength(1)
})

test('why the sign-in of a box failed stands in Accounts too, and a new try there ends it in both', async () => {
  const one = engine()
  const accountsPage = () =>
    show(one, (accounts) =>
      createElement(AccountsPage, {
        state: { client: one.client } as EngineState,
        data: { ...NO_DATA, loaded: true, settings, accounts },
        ...{ adding: false, onAdding: () => {} },
      }),
    )
  await conversation(one, 'Ship it')
  await press('Connect an account')
  await press('Claude')
  await act(async () => one.signIn('claude').fail('No plan.'))
  unmounts.pop()?.()
  await accountsPage()
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('No plan.')
  await press('Try again')
  expect(document.body.textContent).toContain('Waiting for your browser')
  unmounts.pop()?.()
  await conversation(one, 'Ship it')
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(line()).toContain('Waiting for your browser')
  // Tried again in the box now, it is still the same account, which does not go for another one.
  const [account] = one.kept()
  await press('Try again')
  expect(one.asked('account.remove')).toEqual([])
  expect(one.kept()).toEqual([account])
  await act(async () => one.signIn('claude').back())
  expect(one.kept()).toHaveLength(1)
  expect(one.kept()[0]?.info?.signedIn).toBe(true)
})

test('Accounts shows and cancels the sign-in of a box whose account was there before', async () => {
  // One that nobody ever signed in to, like after the setup was closed: the box takes it, under an id of its own.
  const one = engine([accountOf('unfinished', 'claude')])
  await conversation(one, 'Ship it')
  await press('Connect an account')
  await press('Claude')
  expect(one.asked('account.login')).toEqual([{ id: 'unfinished' }])
  unmounts.pop()?.()
  await show(one, (accounts) =>
    createElement(AccountsPage, {
      state: { client: one.client } as EngineState,
      data: { ...NO_DATA, loaded: true, settings, accounts },
      ...{ adding: false, onAdding: () => {} },
    }),
  )
  expect(document.body.textContent).toContain('Waiting for your browser')
  await press('Cancel')
  expect(one.asked('account.stopLogin')).toEqual([{ id: 'unfinished' }])
  expect(document.body.textContent).not.toContain('Waiting for your browser')
})

test('what Vecdo does itself, like "/mcp", needs no account', async () => {
  const { onCommand } = await conversation(engine(), '/mcp')
  await press('Send')
  expect(onCommand).toHaveBeenCalledWith('mcp')
})

/** The box of something else than a new conversation, with an account that it cannot use now. */
const box = (
  accounts: Account[],
  more: { onChoose?: (choice: Choice) => void; onSend?: () => void; sendless?: boolean },
) =>
  createElement(window_.Composer, {
    ...{ text: 'Go on', onText: () => {}, placeholder: 'Message', account: null, model: null, left: null },
    ...{ onSend: more.onSend ?? (() => {}), sendless: more.sendless ?? false },
    picker: { accounts, settings, choice: null, onChoose: more.onChoose ?? (() => {}) },
  })

test('in a task, the account that is connected in its box is the one that it goes on with', async () => {
  const one = engine([signedOut('work', 'claude', 'Work')])
  const onChoose = vi.fn()
  await show(one, (accounts) => box(accounts, { onChoose }))
  await press('Signed out')
  await press('Codex')
  expect(onChoose).not.toHaveBeenCalled()
  await act(async () => one.signIn('codex').back())
  expect(onChoose).toHaveBeenCalledOnce()
  expect(onChoose.mock.calls[0]?.[0]).toMatchObject({ account: { family: 'codex' }, model: 'opus' })
})

/** The box of Vecdo Bot itself, which can use only an account of Claude. */
const botBox = (accounts: Account[]) =>
  createElement(window_.Composer, {
    ...{ text: 'Lead it', onText: () => {}, placeholder: 'Message', account: null, model: null, left: null },
    onSend: () => {},
    picker: botPicker(
      {
        bot: { worksOn: null, next: null, problem: 'No Claude account is ticked.' } as unknown as VecdoBot,
        ...{ accounts, chats: [] },
        settings: { ...settings, vecdoBot: { ...BOT_DEFAULTS, on: true } },
      },
      () => {},
    ),
  })
/** Presses a button of one of several boxes. */
const pressIn = (holder: HTMLElement, name: string) =>
  act(async () => {
    later += MEANT_MS + 1
    button(name, holder)?.click()
  })
const saysIn = (holder: HTMLElement) => holder.querySelector('[role="status"]')?.textContent

test('the box of Vecdo Bot does not wait for an account of another agent, and says when it would stop that one', async () => {
  const one = engine()
  const { holder: chat } = await conversation(one, 'Ship it')
  const { holder: bot } = await show(one, botBox)
  await pressIn(chat, 'Connect an account')
  await press('Codex')
  expect(saysIn(chat)).toContain('Waiting for your browser')
  expect(saysIn(bot)).toBe('')
  // Send is about the account that it needs, not about the one that comes.
  await pressIn(bot, 'Send')
  expect(saysIn(bot)).toBe('')
  expect(rows()).toEqual([
    expect.stringMatching(/^ClaudeNeeds a paid Claude plan.*\. Stops connecting Codex$/),
    'CodexVecdo Bot itself works only with Claude for now',
    'AntigravityVecdo Bot itself works only with Claude for now',
  ])
  // What went wrong with it, and that it worked, stand in the box of the chat alone.
  await act(async () => one.signIn('codex').fail('No plan.'))
  expect(chat.querySelector('[role="alert"]')?.textContent).toBe('Codex is not connected. No plan.')
  expect(saysIn(bot)).toBe('')
  expect(rows()[0]).toMatch(/not the free plan$/)
  await pressIn(chat, 'Try again')
  await act(async () => one.signIn('codex').back())
  expect(saysIn(chat)).toContain('Codex is connected.')
  expect(saysIn(bot)).toBe('')

  // One of Claude is the same in each box, and there the message waits for it.
  await press('Claude')
  expect(saysIn(bot)).toContain('Your message stays here.')
  await pressIn(bot, 'Send')
  expect(saysIn(bot)).toContain('Not sent yet. Your message waits here until Claude is connected.')
  await act(async () => one.signIn('claude').back())
  expect(one.kept().map(({ family }) => family)).toEqual(['codex', 'claude'])
  expect(button('Connect an account', bot)).toBeUndefined()
})

test('picking Claude in the box of Vecdo Bot ends the connect of another agent, whose account does not stay', async () => {
  const one = engine()
  const { holder: chat } = await conversation(one, 'Ship it')
  const { holder: bot } = await show(one, botBox)
  await pressIn(chat, 'Connect an account')
  await press('Codex')
  await pressIn(bot, 'Connect an account')
  await press('Claude')
  expect(one.kept().map(({ family }) => family)).toEqual(['claude'])
  for (const holder of [chat, bot]) expect(saysIn(holder)).toContain('Needs a paid Claude plan')
})

test('of the sign-ins of other screens the box of Vecdo Bot shows only one of Claude', async () => {
  const one = engine([signedOut('work', 'claude', 'Work'), signedOut('other', 'codex', 'Codex')])
  const { holder } = await show(one, botBox)
  const begin = (id: string) =>
    act(async () => {
      void runSignIn(one.client, id, 'account.login', () => one.client.request('account.login', { id }))
    })
  await begin('other')
  expect(saysIn(holder)).toBe('')
  await press('Send')
  expect(rows()[0]).toMatch(/^WWork/)
  await begin('work')
  await begin('other') // the last one that began is not the one of this box
  expect(saysIn(holder)).toContain('Needs a paid Claude plan')
  await pressIn(holder, 'Send')
  expect(saysIn(holder)).toContain('until Work is connected.')
})

test('words that are only kept, like those of an automation, are kept without an account', async () => {
  const onSend = vi.fn()
  await show(engine(), (accounts) => box(accounts, { onSend, sendless: true }))
  const editor = document.querySelector('[data-composer]')
  await act(async () => editor?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(onSend).toHaveBeenCalledOnce()
  expect(button('Connect an account')).toBeDefined()
})

test('an account that was removed while its sign-in was tried again stays removed', async () => {
  const one = engine([accountOf('gone', 'claude', { removedAt: 1 })])
  const made: string[] = []
  void connectLogin(
    one.client,
    'gone',
    'claude',
    '',
    'local',
    undefined,
    (step, { id }) => step === 'made' && made.push(id),
  )
  await vi.waitFor(() => expect(one.asked('account.login')).toHaveLength(1))
  expect(made).toHaveLength(1)
  expect(made).not.toContain('gone')
  expect(one.asked('account.login')).toEqual([{ id: made[0] }])
})
