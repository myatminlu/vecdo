// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, Agent, InstallNow, Settings, SignInState } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import styles from '../src/renderer/first-launch/FirstLaunch.module.css'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import type { UpdateStatus } from '../src/shared/updates.ts'

// The sign-ins of the first launch on Windows. A user clicked all of them (2026-12-26). The account of Claude had no paid
// plan, so its browser said no and nothing ever came back: the row said "Signing in…" for good, nothing could be
// cancelled, and "Start using Vecdo" could not be pressed.

let FirstLaunch: typeof import('../src/renderer/first-launch/FirstLaunch.tsx').FirstLaunch
let GeneralPage: typeof import('../src/renderer/settings/GeneralPages.tsx').GeneralPage
let AccountsPage: typeof import('../src/renderer/accounts/AccountsPage.tsx').AccountsPage
/** So much later it is than the clock says, so that the tests need not wait before a press counts (`useMeant`). */
let later = 0
/** What the app says about its own update, and what the window asked it to do. */
const update = { tell: (_: UpdateStatus) => {}, restarts: [] as string[] }
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  // What the window says about light and dark, which jsdom does not have.
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  // The bridge of the app on Windows, which the screen reads when it is loaded.
  ;(window as unknown as { vecdo: unknown }).vecdo = {
    ...{ platform: 'win32', home: 'C:\\Users\\me', lidAwake: async () => null },
    updates: {
      status: async () => null,
      onStatus: (listener: (status: UpdateStatus) => void) => {
        update.tell = listener
      },
      restart: async (when: string) => {
        update.restarts.push(when)
        return 0
      },
    },
  }
  ;({ FirstLaunch } = await import('../src/renderer/first-launch/FirstLaunch.tsx'))
  ;({ GeneralPage } = await import('../src/renderer/settings/GeneralPages.tsx'))
  ;({ AccountsPage } = await import('../src/renderer/accounts/AccountsPage.tsx'))
}, 60_000)
afterAll(() => void vi.restoreAllMocks())

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  vi.useRealTimers()
})

/** A new version that waits for a restart. */
const READY = {
  ...{ version: '0.1.6', auto: false, checkedAt: 0, updatedFrom: null, notInstalled: null, waitingFor: null },
  state: { kind: 'ready', version: '0.1.7' },
} as unknown as UpdateStatus

type Family = Agent['family']
const NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' } as const
const FAMILIES = ['claude', 'codex', 'antigravity'] as const

const accountOf = (id: string, family: Family, more: Partial<Account> = {}): Account => ({
  ...{ id, family, label: family, home: null, kind: 'login', budget: null, spent: 0, keyHint: null, createdAt: 0 },
  ...{ info: null, email: null, checkedAt: null, removedAt: null },
  ...more,
})
const signedIn = { signedIn: true, email: null, plan: 'Plus', models: [], limits: [] } as unknown as Account['info']

/** An engine whose sign-ins end only when the test ends them, like those of a browser that never comes back. */
function engine({ missing = [], known = [] }: { missing?: Family[]; known?: Account[] } = {}) {
  const accounts = [...known]
  const calls: { method: string; id?: string; params: Record<string, unknown> }[] = []
  const waiting: { id: string; answer: (info: Account['info']) => void; fail: (message: string) => void }[] = []
  const never = new Set<string>()
  /** What it installs or updates now, whoever began it. */
  const installing: InstallNow[] = []
  /** How the sign-ins of Antigravity and Claude Code get their answer. */
  const how: { state: SignInState | null } = { state: null }
  const byId = (id: unknown) => accounts.find((account) => account.id === id)
  const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
    'agent.list': () =>
      FAMILIES.map((family) => ({
        ...{ family, path: missing.includes(family) ? null : `C:\\bin\\${family}.exe`, version: '1.0.0' },
        defaultLogin: missing.includes(family) ? null : { signedIn: false, email: null, plan: null },
      })),
    'settings.get': () => ({ askBefore: { push: true, publish: true, branch: false } }),
    'git.find': () => ({ path: 'C:\\Program Files\\Git\\cmd\\git.exe' }),
    'import.scan': () => [],
    'engine.status': () => ({ running: 0, ...(installing.length > 0 && { installing: [...installing] }) }),
    'agent.install': () => ({ ok: false, output: 'Download failed' }),
    'account.list': () => accounts,
    'account.add': ({ id, family }) => {
      if (!byId(id)) accounts.push(accountOf(String(id), family as Family))
      return byId(id)
    },
    'account.check': ({ id }) => byId(id),
    'account.login': ({ id }) =>
      new Promise((resolve, reject) =>
        waiting.push({
          id: String(id),
          answer: (info) => resolve(Object.assign(byId(id) ?? {}, { info })),
          fail: (message) => reject(new Error(message)),
        }),
      ),
    // The engine has to end a program for it: the screen never waits for that.
    'account.stopLogin': () => new Promise(() => {}),
    'account.signInState': ({ id }) => (byId(id)?.family === 'codex' ? null : how.state),
  }
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params, ...(params.id ? { id: String(params.id) } : {}) })
      if (never.has(method)) return new Promise(() => {})
      return answers[method]?.(params) ?? {}
    },
  } as unknown as EngineClient
  /** The sign-ins that wait for the browser, by agent, the newest last. */
  const signInsOf = (family: Family) => waiting.filter(({ id }) => byId(id)?.family === family)
  const asked = (method: string) => calls.filter((call) => call.method === method)
  return { client, accounts, asked, signInsOf, never, installing, how }
}

async function firstLaunch(client: EngineClient) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const done = vi.fn()
  await act(async () => root.render(createElement(FirstLaunch, { client, onDone: done })))
  const press = async (button: HTMLButtonElement | undefined, name: string) => {
    if (!button) throw new Error(`There is no "${name}"`)
    if (button.disabled) throw new Error(`"${name}" is off`)
    later += MEANT_MS + 1
    await act(async () => button.click())
  }
  const row = (family: keyof typeof NAMES) => {
    const title = [...holder.querySelectorAll(`.${styles.agentName}`)].find((p) => p.textContent === NAMES[family])
    const at = title?.closest(`.${styles.agent}`)
    if (!at) throw new Error(`${family} has no row`)
    const buttons = () => [...at.querySelectorAll('button')]
    return {
      text: at.textContent ?? '',
      buttons: buttons().map((button) => button.textContent),
      press: (name: string) =>
        press(
          buttons().find((button) => button.textContent === name),
          `${name} of ${family}`,
        ),
    }
  }
  const button = (name: string) => [...document.querySelectorAll('button')].find((one) => one.textContent === name)
  return { ...{ holder, row, button, done }, press: (name: string) => press(button(name), name) }
}

test('a sign-in that the browser refused is cancelled at once, and never keeps the user from starting', async () => {
  const { client, accounts, asked, signInsOf } = engine()
  const { row, press, button, done } = await firstLaunch(client)
  await row('claude').press('Sign in')
  expect(signInsOf('claude')).toHaveLength(1)
  expect(row('claude').buttons).toEqual(['Try again', 'Cancel'])
  expect(button('Start using Vecdo')?.disabled).toBe(false)

  // Neither the sign-in nor its end has answered, like with a program that does not end: the row is free all the same.
  await row('claude').press('Cancel')
  expect(row('claude').buttons).toEqual(['Sign in'])
  expect(asked('account.stopLogin').map(({ id }) => id)).toEqual([accounts[0]?.id])

  // What the browser says after that is not taken, and is no problem that the user has to read either.
  await act(async () => signInsOf('claude')[0]?.answer(signedIn))
  expect(row('claude').buttons).toEqual(['Sign in'])
  expect(row('claude').text).not.toContain('Signed in')

  await press('Start using Vecdo')
  expect(done).toHaveBeenCalledOnce()
  expect(asked('settings.set').at(-1)?.params).toMatchObject({ cliSetupDone: true })
  expect(asked('account.remove')).toEqual([])
})

test('every sign-in is by itself: one is cancelled, one fails and one works, whatever the others do', async () => {
  const { client, signInsOf, asked } = engine()
  const { row, press, done } = await firstLaunch(client)
  for (const family of FAMILIES) await row(family).press('Sign in')
  for (const family of FAMILIES) expect(row(family).buttons, family).toEqual(['Try again', 'Cancel'])

  await row('claude').press('Cancel')
  expect(row('claude').buttons).toEqual(['Sign in'])
  expect(row('codex').buttons).toEqual(['Try again', 'Cancel'])

  await act(async () => signInsOf('codex')[0]?.fail('Codex could not sign in: the port is taken'))
  expect(row('codex').buttons).toEqual(['Sign in'])
  expect(row('codex').text).toContain('Codex could not sign in: the port is taken')
  expect(document.querySelector('[role=alert] [role=img]')?.getAttribute('aria-label')).toBe('It did not work')
  expect(row('claude').text).not.toContain('port')
  expect(row('antigravity').buttons).toEqual(['Try again', 'Cancel'])

  await act(async () => signInsOf('antigravity')[0]?.answer(signedIn))
  expect(row('antigravity').text).toContain('Signed in, Plus plan')

  // One is enough.
  await press('Start using Vecdo')
  expect(done).toHaveBeenCalledOnce()
  expect(asked('account.remove')).toEqual([])
})

test('a sign-in that fails after the setup was left says why in Accounts', async () => {
  const { client, accounts, signInsOf } = engine()
  const { row, press, done } = await firstLaunch(client)
  await row('claude').press('Sign in')
  await press('Start using Vecdo')
  expect(done).toHaveBeenCalledOnce()
  unmounts.pop()?.()
  document.body.replaceChildren()
  await act(async () => signInsOf('claude')[0]?.fail('This account has no plan for Claude Code.'))

  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  const data = { accounts, chats: [], settings: undefined } as unknown as EngineData
  const page = { state: { client } as EngineState, data, adding: false, onAdding: () => {} }
  await act(async () => root.render(createElement(AccountsPage, page)))
  expect(document.querySelector('[role=alert]')?.textContent).toBe('This account has no plan for Claude Code.')
})

test('a sign-in that ends without anybody signed in, or with its engine, says so in the setup', async () => {
  const { client, signInsOf } = engine()
  const { row } = await firstLaunch(client)
  await row('claude').press('Sign in')
  await act(async () => signInsOf('claude')[0]?.answer(null))
  expect(row('claude').text).toContain('The sign-in ended, but claude is not signed in yet. Try again.')
  await row('claude').press('Sign in')
  expect(row('claude').text).not.toContain('The sign-in ended')
  await act(async () => signInsOf('claude')[1]?.fail('The connection to the engine was closed'))
  expect(row('claude').text).toContain('The connection to the engine was lost, which ended the sign-in. Try again.')
})

test('Try again asks for a new page of the same account, and what the old one says after that is no answer', async () => {
  const { client, accounts, asked, signInsOf } = engine()
  const { row } = await firstLaunch(client)
  await row('claude').press('Sign in')
  await row('claude').press('Try again')
  expect(asked('account.stopLogin')).toHaveLength(1)
  expect(signInsOf('claude')).toHaveLength(2)
  expect(accounts).toHaveLength(1)
  await act(async () => signInsOf('claude')[0]?.fail('The sign-in was cancelled.'))
  expect(row('claude').buttons).toEqual(['Try again', 'Cancel'])
  expect(row('claude').text).not.toContain('was cancelled')
  await act(async () => signInsOf('claude')[1]?.answer(signedIn))
  expect(row('claude').text).toContain('Signed in, Plus plan')
})

test('the second click of a double click neither cancels what the first one began nor begins it again', async () => {
  const { client, asked, signInsOf } = engine()
  const { holder, row } = await firstLaunch(client)
  const place = () => [...(holder.querySelector(`.${styles.agent}`)?.querySelectorAll('button') ?? [])].at(-1)
  const twice = async () => {
    later += MEANT_MS + 1
    for (const detail of [1, 2]) {
      await act(async () => {
        const at = place()
        at?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
        at?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
      })
    }
  }
  await twice()
  expect(row('claude').buttons).toEqual(['Try again', 'Cancel'])
  expect(signInsOf('claude')).toHaveLength(1)
  expect(asked('account.stopLogin')).toEqual([])
  await twice()
  expect(row('claude').buttons).toEqual(['Sign in'])
  expect(signInsOf('claude')).toHaveLength(1)
})

test('the screen says before the click what each agent needs, that one is enough, and what to do about the browser', async () => {
  const { client } = engine({ missing: ['antigravity'] })
  const { holder, row } = await firstLaunch(client)
  expect(holder.textContent).toContain('One is enough')
  expect(row('claude').text).toContain('Needs a paid Claude plan or a Console account, not the free plan')
  expect(row('codex').text).toContain('Needs a ChatGPT account')
  expect(row('antigravity').text).toContain('Needs a personal Google account')
  expect(holder.textContent).toContain('sign in later')
  expect(holder.textContent).not.toContain('cannot see what the browser shows')
  await row('claude').press('Sign in')
  expect(holder.textContent).toContain('cannot see what the browser shows')
  // It is not known why nothing came back, so nothing claims it.
  expect(holder.textContent).not.toMatch(/refused|was closed/)
  await row('claude').press('Cancel')
  expect(holder.textContent).not.toContain('cannot see what the browser shows')
})

test('where the browser does not come back to Antigravity, the setup asks for the code below the rows', async () => {
  const { client, asked, how } = engine()
  const { holder, row, press } = await firstLaunch(client)
  how.state = { by: 'browser', why: null }
  await row('antigravity').press('Sign in')
  await act(() => new Promise((resolve) => setTimeout(resolve, 1_100)))
  how.state = { by: 'code', why: 'asked' }
  await press('Use a code instead')
  expect(asked('account.signInByCode')).toHaveLength(1)
  await act(() => new Promise((resolve) => setTimeout(resolve, 1_100)))
  expect(row('antigravity').text).toContain('Waiting for the code')
  expect(holder.textContent).toContain('copy it and paste it here')
  // Only what helps the one that waits.
  expect(holder.textContent).not.toContain('cannot see what the browser shows')
  expect(holder.querySelector('input[aria-label="Code of the sign-in page of Antigravity"]')).not.toBeNull()
})

test('where two agents wait side by side, the setup says of which one it asks', async () => {
  const { client, asked, how, accounts } = engine()
  const { holder, row } = await firstLaunch(client)
  how.state = { by: 'browser', why: null }
  await row('claude').press('Sign in')
  await row('antigravity').press('Sign in')
  await act(() => new Promise((resolve) => setTimeout(resolve, 1_100)))
  const asks = [...holder.querySelectorAll('p')].filter((each) => each.textContent?.startsWith('Does the browser'))
  expect(asks.map((each) => each.textContent)).toEqual([
    'Does the browser show an error instead of coming back to Claude Code?',
    'Does the browser show an error instead of coming back to Antigravity?',
  ])
  const button = asks[0]?.parentElement?.querySelector('button')
  await act(() => new Promise((resolve) => setTimeout(resolve, 600)))
  await act(async () => button?.click())
  const claude = accounts.find(({ family }) => family === 'claude')
  expect(asked('account.signInByCode').map(({ params }) => params)).toEqual([{ id: claude?.id }])
})

test('an install that failed is tried again or left out, and nothing waits for one that runs', async () => {
  const { client, never } = engine({ missing: ['claude', 'codex'] })
  const { row, press, done } = await firstLaunch(client)
  await row('claude').press('Install')
  expect(row('claude').text).toContain('Claude Code did not install. Download failed')
  expect(row('claude').buttons).toEqual(['Retry', 'Skip'])
  await row('claude').press('Skip')
  expect(row('claude').text).not.toContain('did not install')
  expect(row('claude').buttons).toEqual(['Install'])

  never.add('agent.install')
  await row('codex').press('Install')
  expect(row('codex').text).toContain('can take a few minutes')
  await press('Start using Vecdo')
  expect(done).toHaveBeenCalledOnce()
})

test('Start is there after a moment also when the agents or the projects of this computer do not answer', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { client, never } = engine()
  never.add('agent.list')
  never.add('import.scan')
  const { press, button, done } = await firstLaunch(client)
  expect(button('Start using Vecdo')?.disabled).toBe(true)
  await act(async () => void vi.advanceTimersByTime(15_000))
  expect(button('Start using Vecdo')?.disabled).toBe(false)
  await press('Start using Vecdo')
  expect(done).toHaveBeenCalledOnce()
})

test('a check of a login that hangs does not keep Start waiting', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { client, never, asked } = engine()
  const ready = {
    request: (method: string, params: Record<string, unknown>) =>
      method === 'agent.list'
        ? Promise.resolve([
            {
              family: 'claude',
              path: 'C:\\bin\\claude.exe',
              version: '1',
              defaultLogin: { signedIn: true, plan: 'Max' },
            },
          ])
        : client.request(method as 'account.list', params),
  } as unknown as EngineClient
  never.add('account.check')
  const { press, done } = await firstLaunch(ready)
  await press('Start using Vecdo')
  expect(asked('settings.set').at(-1)?.params).toMatchObject({ cliSetupDone: true })
  await act(async () => void vi.advanceTimersByTime(5_000))
  expect(done).toHaveBeenCalledOnce()
})

test('opened again after it was closed in a sign-in, the row is free and goes on with the same account', async () => {
  const left = accountOf('left', 'claude', { label: 'Claude' })
  const { client, accounts, asked, signInsOf } = engine({ known: [left] })
  const { row } = await firstLaunch(client)
  expect(row('claude').buttons).toEqual(['Sign in'])
  await row('claude').press('Sign in')
  expect(asked('account.login').map(({ id }) => id)).toEqual(['left'])
  expect(accounts).toHaveLength(1)
  await act(async () => signInsOf('claude')[0]?.answer(signedIn))
  expect(row('claude').text).toContain('Signed in, Plus plan')
})

test('a ready update shows in the setup too, and asks before it cuts off a sign-in', async () => {
  const { client } = engine()
  const { holder, row, press, button } = await firstLaunch(client)
  expect(holder.textContent).not.toContain('is ready"')
  await act(async () => update.tell(READY))
  expect(holder.textContent).toContain('Vecdo 0.1.7 is ready')
  await press('Restart')
  expect(update.restarts).toEqual(['ask'])

  await row('claude').press('Sign in')
  await press('Restart')
  expect(update.restarts).toEqual(['ask'])
  expect(document.body.textContent).toContain('A sign-in still waits for your browser')
  expect(button('Restart now')).toBeDefined()
  await press('Restart now')
  // Tasks that run are asked about after that, as always.
  expect(update.restarts).toEqual(['ask', 'ask'])
})

test('Settings asks too before a restart that cuts off a sign-in or an install, which went on after the setup', async () => {
  const { client, never, installing } = engine({ missing: ['codex'] })
  never.add('agent.install')
  const { row } = await firstLaunch(client)
  await row('claude').press('Sign in')
  await row('codex').press('Install')
  installing.push({ what: 'codex', update: false })
  unmounts.pop()?.() // the user started
  update.restarts.length = 0
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  const settings = { goOnAfterRestart: true, reviewer: null } as unknown as Settings
  await act(async () =>
    root.render(createElement(GeneralPage, { state: { client } as EngineState, settings, accounts: [] })),
  )
  await act(async () => update.tell(READY))
  const restart = [...document.querySelectorAll('button')].find((one) => one.textContent === 'Restart')
  await act(async () => restart?.click())
  expect(update.restarts).toEqual([])
  expect(document.body.textContent).toContain('A sign-in still waits for your browser')
  expect(document.body.textContent).toContain('Codex is still being installed')
})

test('a restart asks before it cuts off an update of an agent too, also of one that Vecdo began by itself', async () => {
  const { client, installing } = engine()
  const { press, button } = await firstLaunch(client)
  await act(async () => update.tell(READY))
  update.restarts.length = 0
  // It began after the screen was drawn, and nobody told this window of it.
  installing.push({ what: 'codex', update: true })
  await press('Restart')
  expect(update.restarts).toEqual([])
  expect(document.body.textContent).toContain('Codex is still being updated. Restarting now stops that')
  await press('Not now')
  expect(button('Restart now')).toBeUndefined()
  expect(update.restarts).toEqual([])
  await press('Restart')
  await press('When it is done')
  expect(update.restarts).toEqual(['idle'])
  await press('Restart')
  await press('Restart now')
  // Tasks that run are asked about after that, as always.
  expect(update.restarts).toEqual(['idle', 'ask'])

  installing.length = 0
  await press('Restart')
  expect(button('Restart now')).toBeUndefined()
  expect(update.restarts).toEqual(['idle', 'ask', 'ask'])
})

test('an engine that does not answer keeps nobody from a restart', async () => {
  const { client } = engine()
  const { press } = await firstLaunch(client)
  await act(async () => update.tell(READY))
  update.restarts.length = 0
  const request = client.request.bind(client) as (method: string, params: unknown) => Promise<unknown>
  ;(client as unknown as { request: typeof request }).request = async (method, params) => {
    if (method === 'engine.status') throw new Error('The connection to the engine was closed')
    return request(method, params)
  }
  await press('Restart')
  expect(update.restarts).toEqual(['ask'])
})

test('when looking for the agents works again, the footer no longer says why it did not', async () => {
  const { client } = engine()
  const request = client.request.bind(client) as (method: string, params: unknown) => Promise<unknown>
  let broken = true
  ;(client as unknown as { request: typeof request }).request = async (method, params) => {
    if (method === 'agent.list' && broken) throw new Error('The disk did not answer')
    return request(method, params)
  }
  const { holder, row, press } = await firstLaunch(client)
  expect(holder.textContent).toContain('The disk did not answer')
  broken = false
  await press('Look again')
  expect(row('claude').buttons).toEqual(['Sign in'])
  expect(holder.textContent).not.toContain('The disk did not answer')
})
