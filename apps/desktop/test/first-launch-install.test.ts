// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Agent, Params, Result } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import styles from '../src/renderer/first-launch/FirstLaunch.module.css'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// The Install buttons of the first launch on Windows, where Vecdo installs the CLIs itself. A tester clicked Install of
// Claude Code and then of Codex (2026-12-12): Claude Code's row showed Install again while its install still ran.

let FirstLaunch: typeof import('../src/renderer/first-launch/FirstLaunch.tsx').FirstLaunch
/** So much later it is than the clock says, so that the tests need not wait before a press counts (`useMeant`). */
let later = 0
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  // What the window says about light and dark, which jsdom does not have.
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  // The bridge of the app on Windows, which the screen reads when it is loaded.
  const updates = { status: async () => null, onStatus: () => {} }
  ;(window as unknown as { vecdo: unknown }).vecdo = { platform: 'win32', home: 'C:\\Users\\me', updates }
  ;({ FirstLaunch } = await import('../src/renderer/first-launch/FirstLaunch.tsx'))
}, 60_000)
afterAll(() => void vi.restoreAllMocks())

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const agent = (family: Agent['family'], installed: boolean): Agent => ({
  ...{
    family,
    path: installed ? `C:\\Users\\me\\.local\\bin\\${family}.exe` : null,
    version: installed ? '1.0.0' : null,
  },
  defaultLogin: installed ? { signedIn: false, email: null, plan: null } : null,
})

/** An engine whose installs end when the test ends them, and with the CLIs that are installed by then. */
function engine(automatic = false, git: string | null = 'C:\\Program Files\\Git\\cmd\\git.exe') {
  const installed = new Set<Params<'agent.install'>['what'] | 'echo'>()
  const installs = new Map<string, (result: Result<'agent.install'>) => void>()
  const started: string[] = []
  const cancelled: string[] = []
  const answers = () => ({
    'agent.list': (['claude', 'codex'] as const).map((family) => ({
      ...agent(family, installed.has(family)),
      ...(automatic ? { installable: !installed.has(family) } : {}),
    })),
    'settings.get': { askBefore: { push: true, publish: true, branch: false } },
    'git.find': { path: installed.has('git') ? 'C:\\Users\\me\\vecdo\\git\\cmd\\git.exe' : git },
    'import.scan': [],
    'account.list': [],
  })
  const client = {
    request: (method: string, params: Params<'agent.install'>) => {
      if (method === 'agent.cancelUpdate') cancelled.push(params.what)
      if (method !== 'agent.install') return Promise.resolve(answers()[method as keyof ReturnType<typeof answers>])
      started.push(params.what)
      return new Promise((resolve) => installs.set(params.what, resolve))
    },
  } as unknown as EngineClient
  /** Ends the install of `family`, as the engine answers it. */
  const end = (family: Params<'agent.install'>['what'], result: Result<'agent.install'>) =>
    act(async () => {
      if (result.ok) installed.add(family)
      installs.get(family)?.(result)
    })
  return { client, started, cancelled, end }
}

async function firstLaunch(client: EngineClient) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(createElement(FirstLaunch, { client, onDone: () => {} })))
  /** The button of the row of a CLI, and what it says. */
  const button = (name: string) => {
    const title = [...holder.querySelectorAll(`.${styles.agentName}`)].find((p) => p.textContent === name)
    const row = title?.closest(`.${styles.agentContent}`)
    const found = [...(row?.querySelectorAll('button') ?? [])].find((one) =>
      /^(Install|Installing…|Cancel|Retry|Sign in|Signing in…)$/.test(one.textContent ?? ''),
    )
    if (!found) throw new Error(`${name} has no button`)
    const click = () => {
      later += MEANT_MS + 1
      return act(async () => found.click())
    }
    return { text: found.textContent, disabled: found.disabled, click }
  }
  return { holder, button }
}

test('two installs run at once, each row shows its own, and one that ends leaves the other installing', async () => {
  const { client, started, end } = engine()
  const { holder, button } = await firstLaunch(client)
  expect(button('Claude Code')).toMatchObject({ text: 'Install', disabled: false })
  expect(button('Codex')).toMatchObject({ text: 'Install', disabled: false })

  // A: Claude Code installs, and Codex can still be installed.
  await button('Claude Code').click()
  expect(button('Claude Code')).toMatchObject({ text: 'Cancel', disabled: false })
  expect(button('Codex')).toMatchObject({ text: 'Install', disabled: false })

  // B: Codex too, while A still installs: both run in the engine.
  await button('Codex').click()
  expect(button('Claude Code')).toMatchObject({ text: 'Cancel', disabled: false })
  expect(button('Codex')).toMatchObject({ text: 'Cancel', disabled: false })
  expect(started).toEqual(['claude', 'codex'])

  // A ends: its row goes on with the sign-in, and B still installs.
  await end('claude', { ok: true, output: 'Installation complete!' })
  expect(button('Claude Code')).toMatchObject({ text: 'Sign in', disabled: false })
  expect(button('Codex')).toMatchObject({ text: 'Cancel', disabled: false })

  // B fails: its row can be tried again, and the problem names it, with what the user can do.
  await end('codex', {
    ok: false,
    output: 'Downloading Codex\nChecksum verification failed',
    help: 'The antivirus of this computer may have stopped it. You can install Codex yourself: run  irm https://chatgpt.com/codex/install.ps1 | iex  in PowerShell.',
  })
  expect(button('Codex')).toMatchObject({ text: 'Retry', disabled: false })
  expect(button('Claude Code')).toMatchObject({ text: 'Sign in', disabled: false })
  expect(holder.textContent).toContain(
    'Codex did not install. Checksum verification failed The antivirus of this computer may have stopped it. You can install Codex yourself: run  irm https://chatgpt.com/codex/install.ps1 | iex  in PowerShell.',
  )
})

test('an install is cancelled in its row, which is no failure, and begins again there, while the other goes on', async () => {
  const { client, started, cancelled, end } = engine(true)
  const { holder, button } = await firstLaunch(client)
  expect(holder.textContent).toContain('Its installer runs')
  await button('Codex').click()
  expect(cancelled).toEqual(['codex'])
  await end('codex', { ok: false, cancelled: true, output: 'The installation of Codex was cancelled.' })
  // Vecdo began it by itself, but not a second time after that.
  expect(button('Codex')).toMatchObject({ text: 'Install', disabled: false })
  expect(started).toEqual(['claude', 'codex'])
  expect(holder.querySelector('[role="alert"]')).toBeNull()
  expect(holder.textContent).not.toContain('was cancelled')
  expect(button('Claude Code')).toMatchObject({ text: 'Cancel', disabled: false })
  await button('Codex').click()
  expect(started).toEqual(['claude', 'codex', 'codex'])
  expect(cancelled).toEqual(['codex'])
})

test('first launch installs all missing supported agents and offers sign-in as each finishes', async () => {
  const { client, started, end } = engine(true)
  const { holder, button } = await firstLaunch(client)
  expect(started).toEqual(['claude', 'codex'])
  expect(button('Claude Code')).toMatchObject({ text: 'Cancel', disabled: false })
  expect(button('Codex')).toMatchObject({ text: 'Cancel', disabled: false })
  expect(
    [...holder.querySelectorAll('button')].find((button) => button.textContent === 'Start using Vecdo')?.disabled,
  ).toBe(false)
  await end('codex', { ok: true, output: 'Installed' })
  expect(button('Codex')).toMatchObject({ text: 'Sign in', disabled: false })
  expect(button('Claude Code')).toMatchObject({ text: 'Cancel', disabled: false })
  await end('claude', { ok: false, output: 'Download failed' })
  expect(button('Claude Code')).toMatchObject({ text: 'Retry', disabled: false })
  expect(holder.textContent).toContain('Claude Code did not install. Download failed')
})

test('a Windows without git gets it at once, nobody has to wait for it, and its row goes when it is there', async () => {
  const { client, started, end } = engine(false, null)
  const { holder, button } = await firstLaunch(client)
  const start = () => [...holder.querySelectorAll('button')].find((one) => one.textContent === 'Start using Vecdo')
  expect(started).toEqual(['git'])
  expect(button('Git for Windows')).toMatchObject({ text: 'Installing…', disabled: true })
  expect(holder.textContent).toContain('Vecdo gets it now. You need not wait for it.')
  // The first task waits for it by itself.
  expect(start()?.disabled).toBe(false)

  const help = 'Or install Git for Windows yourself, from https://git-scm.com/downloads/win.'
  await end('git', {
    ok: false,
    output: 'Vecdo could not download Git: this computer does not reach github.com.',
    help,
  })
  expect(button('Git for Windows')).toMatchObject({ text: 'Retry', disabled: false })
  expect(holder.textContent).toContain(`this computer does not reach github.com. ${help}`)
  expect(start()?.disabled).toBe(false)

  await button('Git for Windows').click()
  expect(started).toEqual(['git', 'git'])
  await end('git', { ok: true, output: 'git version 2.56.1.windows.2' })
  expect(holder.textContent).not.toContain('Git for Windows')
})

test('what went wrong with a row stays under it while another row installs, until that row is started again', async () => {
  const { client, end } = engine()
  const { holder, button } = await firstLaunch(client)
  /** What shows under the row of a CLI as what went wrong with it, `null` for nothing. */
  const problemOf = (name: string) => {
    const title = [...holder.querySelectorAll(`.${styles.agentName}`)].find((p) => p.textContent === name)
    return title?.closest(`.${styles.agent}`)?.querySelector('[role="alert"]')?.textContent ?? null
  }
  const claude =
    'Claude Code did not install. Blocked The antivirus of this computer may have stopped it. You can install Claude Code yourself: run  irm https://claude.ai/install.ps1 | iex  in PowerShell.'
  const codex = 'Codex did not install. Checksum verification failed'

  // A fails, like the tester's Claude Code that the antivirus stopped: its row says why, and how to install it yourself.
  await button('Claude Code').click()
  await end('claude', {
    ok: false,
    output: 'Downloading Claude Code\nBlocked',
    help: 'The antivirus of this computer may have stopped it. You can install Claude Code yourself: run  irm https://claude.ai/install.ps1 | iex  in PowerShell.',
  })
  expect(problemOf('Claude Code')).toBe(claude)
  expect(problemOf('Codex')).toBeNull()

  // B is started: A's text stays, while B installs and when B fails too, each under its own row.
  await button('Codex').click()
  expect(problemOf('Claude Code')).toBe(claude)
  expect(problemOf('Codex')).toBeNull()
  await end('codex', { ok: false, output: 'Checksum verification failed' })
  expect(problemOf('Claude Code')).toBe(claude)
  expect(problemOf('Codex')).toBe(codex)

  // A is started again: only its own text goes.
  await button('Claude Code').click()
  expect(problemOf('Claude Code')).toBeNull()
  expect(problemOf('Codex')).toBe(codex)
})

test('AddAccount on FirstLaunch reserves ready local logins as separate and uses local login when none is staged yet', async () => {
  const calls: { method: string; params: unknown }[] = []
  const accounts: Array<Record<string, unknown>> = []
  const client = {
    request: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params })
      if (method === 'agent.list') {
        return Promise.resolve([
          {
            family: 'claude',
            path: 'C:\\Users\\me\\.local\\bin\\claude.exe',
            version: '1.0.0',
            defaultLogin: { signedIn: true, email: 'claude@example.com', plan: 'Max' },
          },
          {
            family: 'codex',
            path: 'C:\\Users\\me\\.local\\bin\\codex.exe',
            version: '1.0.0',
            defaultLogin: { signedIn: false, email: null, plan: null },
          },
        ])
      }
      if (method === 'settings.get') {
        return Promise.resolve({ askBefore: { push: true, publish: true, branch: false } })
      }
      if (method === 'git.find') return Promise.resolve({ path: 'C:\\Program Files\\Git\\cmd\\git.exe' })
      if (method === 'import.scan') return Promise.resolve([])
      if (method === 'account.list') return Promise.resolve(accounts)
      if (method === 'account.add') {
        const created = {
          ...params,
          home: 'home' in params ? params.home : `C:\\data\\accounts\\${params.id}`,
          kind: 'login',
          budget: null,
          spent: 0,
          keyHint: null,
          createdAt: 0,
          checkedAt: 0,
          removedAt: null,
          email: null,
          info: null,
        }
        accounts.push(created)
        return Promise.resolve(created)
      }
      if (method === 'account.check') {
        const acc = accounts.find((a) => a.id === params.id)
        if (acc) {
          acc.info = { signedIn: acc.family === 'codex', email: 'me@example.com', plan: 'Plus', models: [], limits: [] }
          acc.email = 'me@example.com'
        }
        return Promise.resolve(acc)
      }
      if (method === 'account.login') {
        const acc = accounts.find((a) => a.id === params.id)
        if (acc) {
          acc.info = { signedIn: true, email: 'extra@example.com', plan: 'Max', models: [], limits: [] }
          acc.email = 'extra@example.com'
        }
        return Promise.resolve(acc)
      }
      return Promise.resolve({})
    },
  } as unknown as EngineClient

  const { holder, button } = await firstLaunch(client)
  const addMore = [...holder.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Add another account or an API key'),
  )
  expect(addMore).toBeTruthy()

  // Claude is already ready & ticked on FirstLaunch, so Connect account adds a separate login without home: null.
  await act(async () => addMore?.click())
  const dialog = () => document.body.querySelector('[data-dialog]')
  const connectBtn = () =>
    [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Connect account')
  await act(async () => connectBtn()?.click())
  const claudeAdd = calls.find(
    (c) => c.method === 'account.add' && (c.params as { family?: string }).family === 'claude',
  )
  expect(claudeAdd?.params).not.toHaveProperty('home', null)

  // Reopen for Codex (not staged yet): Connect account uses home: null (local CLI login) and updates the Codex row.
  await act(async () => addMore?.click())
  const codexChoice = [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Codex')
  await act(async () => codexChoice?.click())
  await act(async () => connectBtn()?.click())
  const codexAdd = calls.find((c) => c.method === 'account.add' && (c.params as { family?: string }).family === 'codex')
  expect(codexAdd?.params).toMatchObject({ family: 'codex', home: null })
  expect(() => button('Codex')).toThrow('Codex has no button')
  expect(holder.querySelector<HTMLInputElement>('input[aria-label="Use Codex"]')?.checked).toBe(true)
  expect(holder.textContent).toContain('Signed in, Plus plan')

  // Start using Vecdo adds local Claude and renames Codex without colliding on account.add.
  const addsBeforeStart = calls.filter((c) => c.method === 'account.add').length
  const startBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Start using Vecdo')
  await act(async () => startBtn?.click())
  const addedAfterStart = calls
    .filter((c) => c.method === 'account.add')
    .slice(addsBeforeStart)
    .map((c) => (c.params as { family?: string; home?: unknown }).family)
  expect(addedAfterStart).toEqual(['claude'])
  expect(calls.some((c) => c.method === 'account.rename' && (c.params as { label?: string }).label === 'Codex')).toBe(
    true,
  )
})
