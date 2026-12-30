// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Agent, McpServer, Params, Result } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { AccountsPage } from '../src/renderer/accounts/AccountsPage.tsx'
import { AgentsPage } from '../src/renderer/settings/AgentsPage.tsx'
import { SkillsPage } from '../src/renderer/settings/SkillsPage.tsx'
import { type EngineData, type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// What runs for minutes, like the installer of an agent (15) or the sign-in to an MCP server (5), has its Cancel in the
// place of the button that began it, on every screen and whoever began it: before, the user could only wait for it.

let later = 0
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
beforeEach(() => {
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
})
const unmounts: (() => void)[] = []
const leave = () => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
}
afterEach(() => {
  leave()
  vi.restoreAllMocks()
})

/** Shows a screen, and gives what shows it anew, like after a word of the engine. */
async function show(element: ReactElement) {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  const render = (next: ReactElement) => act(async () => root.render(next))
  await render(element)
  return render
}
const text = () => document.body.textContent ?? ''
const buttons = () => [...document.querySelectorAll('button')].map((button) => button.textContent)
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent)
/** The marks that say how something is, by the words that they have for the pointer and for who hears the screen. */
const marks = () =>
  [...document.querySelectorAll('[role="img"][title]')].map((mark) => {
    expect(mark.getAttribute('aria-label')).toBe(mark.getAttribute('title'))
    return mark.getAttribute('title')
  })
/** The press of a button. `after`: so long after the one before, which counts as one of its own from `MEANT_MS` on. */
const press = async (name: string, after = MEANT_MS + 1) => {
  const button = [...document.querySelectorAll('button')].find((one) => one.textContent === name)
  if (!button) throw new Error(`no "${name}" in: ${buttons().join(', ')}`)
  if (button.disabled) throw new Error(`"${name}" is off`)
  later += after
  await act(async () => button.click())
}

const MISSING: Agent = { family: 'claude', path: null, version: null, defaultLogin: null, installable: true }
const HERE: Agent = { family: 'claude', path: '/bin/claude', version: '2.1.346', defaultLogin: null, updateable: true }
const CANCELLED = { ok: false, cancelled: true, output: 'The installation of Claude Code was cancelled.' }

/** An engine whose installer ends only when the test ends it, and so does a Cancel, which waits for that. */
function engine(first: Agent) {
  let agent = first
  const calls: [string, unknown][] = []
  let installed: (result: Result<'agent.install'>) => void = () => {}
  let cancelled: () => void = () => {}
  const client = {
    request: async (method: string, params: Params<'agent.install'>) => {
      calls.push([method, params])
      if (method === 'agent.list') return [agent]
      if (method === 'agent.install') {
        agent = { ...agent, maintenance: params.update ? 'update' : 'install' }
        return new Promise((resolve) => {
          installed = resolve
        })
      }
      if (method === 'agent.cancelUpdate')
        return new Promise<object>((resolve) => {
          cancelled = () => resolve({})
        })
      return []
    },
  } as unknown as EngineClient
  /** The work has ended with this, and with this CLI on the computer. Who cancelled it hears of that too. */
  const end = (result: Result<'agent.install'>, left: Agent) =>
    act(async () => {
      agent = left
      installed(result)
      cancelled()
    })
  const asked = (method: string) => calls.filter(([one]) => one === method).map(([, params]) => params)
  return { client, asked, end }
}

const settings = {
  ...{ cliPaths: {}, defaults: {}, cliAutoUpdate: true, autoSwitch: false },
  ...{ askBefore: { push: true, publish: true, branch: false } },
} as unknown as NonNullable<EngineData['settings']>
const data: EngineData = { ...NO_DATA, loaded: true, settings }
const accountsPage = (client: EngineClient) =>
  createElement(AccountsPage, { state: { client } as EngineState, data, adding: false, onAdding: () => {} })
const settingsPage = (client: EngineClient) => createElement(AgentsPage, { state: { client } as EngineState, data })
const SCREENS = [
  ['Accounts', accountsPage],
  ['Settings', settingsPage],
] as const

test.each(SCREENS)(
  '%s: an install that runs is cancelled in its row, which is no failure, and begins again at once',
  async (_, screen) => {
    const { client, asked, end } = engine(MISSING)
    await show(screen(client))
    await press('Install')
    expect(asked('agent.install')).toEqual([{ what: 'claude' }])
    expect(text()).toContain('Installing…')
    expect(marks()).toEqual(['Installing… It can take a few minutes, and nothing waits for it.'])
    await press('Cancel')
    expect(asked('agent.cancelUpdate')).toEqual([{ what: 'claude' }])
    // Until the engine has ended it, another press does nothing.
    await press('Cancelling…')
    expect(asked('agent.cancelUpdate')).toHaveLength(1)
    await end(CANCELLED, MISSING)
    expect(alerts()).toEqual([])
    expect(text()).not.toMatch(/cancel/i)
    await press('Install')
    expect(asked('agent.install')).toHaveLength(2)
    expect(buttons()).toContain('Cancel')
  },
)

test.each(SCREENS)(
  '%s: so is an update, also one that Vecdo or another window began, and the version of before stays',
  async (_, screen) => {
    const { client, asked, end } = engine({ ...HERE, maintenance: 'update' })
    await show(screen(client))
    expect(text()).toContain('Version 2.1.346. Updating…')
    await press('Cancel')
    expect(asked('agent.cancelUpdate')).toEqual([{ what: 'claude' }])
    expect(buttons()).toContain('Cancelling…')
    await end({ ...CANCELLED, output: 'The update of Claude Code was cancelled.' }, HERE)
    expect(alerts()).toEqual([])
    expect(text()).toContain('version 2.1.346')
    expect(buttons()).toContain('Update')
  },
)

test('Settings: "Cancelling…" stands at the agent whose Cancel was pressed, and not at the next one', async () => {
  const cancelled: unknown[] = []
  const client = {
    request: async (method: string, params: unknown) => {
      if (method === 'agent.list')
        return (['claude', 'codex'] as const).map((family): Agent => ({ ...HERE, family, maintenance: 'update' }))
      if (method !== 'agent.cancelUpdate') return []
      cancelled.push(params)
      return new Promise(() => {})
    },
  } as unknown as EngineClient
  await show(settingsPage(client))
  await press('Cancel')
  expect(buttons()).toContain('Cancelling…')
  await press('Codex')
  expect(buttons()).not.toContain('Cancelling…')
  await press('Cancel')
  expect(cancelled).toEqual([{ what: 'claude' }, { what: 'codex' }])
})

test('a Cancel that comes when the installer is done says what is so: it is installed', async () => {
  const { client, end } = engine(MISSING)
  await show(accountsPage(client))
  await press('Install')
  await press('Cancel')
  await end({ ok: true, output: 'Installed' }, HERE)
  expect(alerts()).toEqual([])
  expect(text()).toContain('version 2.1.346')
  expect(buttons()).not.toContain('Install')
})

test('the second click of a double click never cancels what the first one began', async () => {
  const { client, asked } = engine(MISSING)
  await show(accountsPage(client))
  await press('Install')
  await press('Cancel', 20)
  expect(asked('agent.cancelUpdate')).toEqual([])
  expect(buttons()).toContain('Cancel')
})

test('an install that failed still says why, and Install is there again', async () => {
  const { client, end } = engine(MISSING)
  await show(accountsPage(client))
  await press('Install')
  await end({ ok: false, output: 'Fetching…\nNo space left on device' }, MISSING)
  expect(alerts()).toEqual(['Install failed. No space left on device'])
  expect(buttons()).toContain('Install')
})

const notion = (more: Partial<McpServer> = {}): McpServer => ({
  ...{ id: 'mcp', name: 'notion', command: null, url: 'https://mcp.notion.com/mcp', headers: [], env: [] },
  ...{ trusted: false, folders: [], status: 'login', error: 'Sign in first', tools: [], logins: [], createdAt: 0 },
  ...more,
})

test('MCP: a sign-in that waits for the browser is cancelled in its row, also by who comes back to the page', async () => {
  const calls: [string, unknown][] = []
  let answer: (server: McpServer) => void = () => {}
  const client = {
    request: async (method: string, params: unknown) => {
      calls.push([method, params])
      if (method === 'mcp.login')
        return new Promise((resolve) => {
          answer = resolve
        })
      return []
    },
  } as unknown as EngineClient
  const page = (server: McpServer) =>
    createElement(SkillsPage, {
      state: { client } as EngineState,
      data: { ...data, servers: [server] },
      onAskAgent: () => {},
    })
  const open = async () => {
    const row = [...document.querySelectorAll('button')].find((one) => one.textContent?.startsWith('notion'))
    await act(async () => row?.click())
  }
  const asked = (method: string) => calls.filter(([one]) => one === method).map(([, params]) => params)

  let render = await show(page(notion()))
  await open()
  await press('Sign in')
  expect(asked('mcp.login')).toEqual([{ id: 'mcp' }])
  await render(page(notion({ signingIn: true })))
  expect(marks()).toEqual(['Waiting for the browser…'])
  // That it needs a sign-in is no news while that runs.
  expect(text()).not.toContain('Sign in first')

  // Left, and back: the row says it before it is opened, and it can still be cancelled.
  leave()
  render = await show(page(notion({ signingIn: true })))
  expect(text()).toContain('Signing in…')
  await open()
  await press('Cancel')
  expect(asked('mcp.stopLogin')).toEqual([{ id: 'mcp', all: true }])
  await act(async () => answer(notion()))
  await render(page(notion()))
  expect(text()).toContain('Sign in needed')
  expect(text()).toContain('Sign in first')
  expect(marks()).toEqual([])
  await press('Sign in')
  expect(asked('mcp.login')).toHaveLength(2)
})
