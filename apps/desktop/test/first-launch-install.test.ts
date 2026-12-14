// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Agent, Params, Result } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import styles from '../src/renderer/first-launch/FirstLaunch.module.css'

// The Install buttons of the first launch on Windows, where Vecdo installs the CLIs itself. A tester clicked Install of
// Claude Code and then of Codex (2026-12-12): Claude Code's row showed Install again while its install still ran.

let FirstLaunch: typeof import('../src/renderer/first-launch/FirstLaunch.tsx').FirstLaunch
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // What the window says about light and dark, which jsdom does not have.
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  // The bridge of the app on Windows, which the screen reads when it is loaded.
  ;(window as unknown as { vecdo: unknown }).vecdo = { platform: 'win32', home: 'C:\\Users\\me' }
  ;({ FirstLaunch } = await import('../src/renderer/first-launch/FirstLaunch.tsx'))
})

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
function engine() {
  const installed = new Set<Agent['family']>()
  const installs = new Map<string, (result: Result<'agent.install'>) => void>()
  const started: string[] = []
  const answers = () => ({
    'agent.list': (['claude', 'codex'] as const).map((family) => agent(family, installed.has(family))),
    'settings.get': { askBefore: { push: true, publish: true, branch: false } },
    'git.find': { path: 'C:\\Program Files\\Git\\cmd\\git.exe' },
    'import.scan': [],
  })
  const client = {
    request: (method: string, params: Params<'agent.install'>) => {
      if (method !== 'agent.install') return Promise.resolve(answers()[method as keyof ReturnType<typeof answers>])
      started.push(params.what)
      return new Promise((resolve) => installs.set(params.what, resolve))
    },
  } as unknown as EngineClient
  /** Ends the install of `family`, as the engine answers it. */
  const end = (family: Agent['family'], result: Result<'agent.install'>) =>
    act(async () => {
      if (result.ok) installed.add(family)
      installs.get(family)?.(result)
    })
  return { client, started, end }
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
      /^(Install|Installing…|Sign in|Signing in…)$/.test(one.textContent ?? ''),
    )
    if (!found) throw new Error(`${name} has no button`)
    return { text: found.textContent, disabled: found.disabled, click: () => act(async () => found.click()) }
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
  expect(button('Claude Code')).toMatchObject({ text: 'Installing…', disabled: true })
  expect(button('Codex')).toMatchObject({ text: 'Install', disabled: false })

  // B: Codex too, while A still installs: both run in the engine.
  await button('Codex').click()
  expect(button('Claude Code')).toMatchObject({ text: 'Installing…', disabled: true })
  expect(button('Codex')).toMatchObject({ text: 'Installing…', disabled: true })
  expect(started).toEqual(['claude', 'codex'])

  // A ends: its row goes on with the sign-in, and B still installs.
  await end('claude', { ok: true, output: 'Installation complete!' })
  expect(button('Claude Code')).toMatchObject({ text: 'Sign in', disabled: false })
  expect(button('Codex')).toMatchObject({ text: 'Installing…', disabled: true })

  // B fails: its row can be tried again, and the problem names it, with what the user can do.
  await end('codex', {
    ok: false,
    output: 'Downloading Codex\nChecksum verification failed',
    help: 'The antivirus of this computer may have stopped it. You can install Codex yourself: run  irm https://chatgpt.com/codex/install.ps1 | iex  in PowerShell.',
  })
  expect(button('Codex')).toMatchObject({ text: 'Install', disabled: false })
  expect(button('Claude Code')).toMatchObject({ text: 'Sign in', disabled: false })
  expect(holder.textContent).toContain(
    'Codex did not install. Checksum verification failed The antivirus of this computer may have stopped it. You can install Codex yourself: run  irm https://chatgpt.com/codex/install.ps1 | iex  in PowerShell.',
  )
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
