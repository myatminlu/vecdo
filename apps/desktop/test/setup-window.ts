import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Agent,
  type FoundProject,
  type GithubRepo,
  type InstallNow,
  type LookedFolder,
  type Project,
  RequestError,
  type Result,
  type Settings,
  type SignInState,
} from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import type { UpdateStatus } from '../src/shared/updates.ts'

// The setup in its window, over an engine that a test plays. An install, a sign-in and a download end only when the test
// ends them, like those of somebody who does not come back from their browser, and time passes only when the test says so.

type AnyParams = Record<string, unknown>
type AgentName = 'claude' | 'codex' | 'antigravity'
type Installs = AgentName | 'git'
const AGENTS = ['claude', 'codex', 'antigravity'] as const

/** What the app says about its own update, what the window asked it to do, and which folder the user picks. */
export const app = {
  tell: (_: UpdateStatus) => {},
  restarts: [] as string[],
  folder: null as string | null,
  opened: [] as string[],
}
/** A new version that waits for a restart. */
export const READY = {
  ...{ version: '0.1.6', auto: false, checkedAt: 0, updatedFrom: null, notInstalled: null, waitingFor: null },
  state: { kind: 'ready', version: '0.1.7' },
} as unknown as UpdateStatus

/** So much later it is than the clock says, so that a test need not wait before a press counts (`useMeant`). */
let later = 0

/**
 * What jsdom has not, and the bridge of the app on this system, which the window reads once when it is loaded: a test
 * loads the screens after this.
 */
export function fillSetup(platform: 'darwin' | 'win32'): void {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView ??= () => {}
  // Chromium stops the "submit" of a form at the form around it, which jsdom does not. React listens further up, so it
  // never hears of it: on 2027-01-01 "Continue" beside the code of a sign-in did nothing in the setup by that.
  const stops = (event: Event) => event.stopPropagation()
  const sent = ({ target }: Event) =>
    (target as Element).parentElement?.closest('form')?.addEventListener('submit', stops, { once: true })
  window.addEventListener('submit', sent, true)
  ;(window as unknown as { vecdo: unknown }).vecdo = {
    ...{ platform, home: HOME[platform], lidAwake: async () => null },
    pickFolder: async () => app.folder,
    pathOf: (file: File & { path?: string }) => file.path ?? '',
    open: async (page: string) => void app.opened.push(page),
    reveal: async (path: string) => void app.opened.push(path),
    updates: {
      status: async () => null,
      onStatus: (listener: (status: UpdateStatus) => void) => {
        app.tell = listener
      },
      restart: async (when: string) => {
        app.restarts.push(when)
        return 0
      },
    },
  }
}
export const HOME = { darwin: '/Users/me', win32: 'C:\\Users\\me' }

export const accountOf = (id: string, family: Agent['family'], more: Partial<Account> = {}): Account => ({
  ...{ id, family, label: family, home: null, kind: 'login', budget: null, spent: 0, keyHint: null, createdAt: 0 },
  ...{ info: null, email: null, checkedAt: null, removedAt: null },
  ...more,
})
export const PLUS = {
  ...{ signedIn: true, email: 'ayeaye@example.com', plan: 'Plus', models: [], limits: [] },
} as unknown as NonNullable<Account['info']>

export const foundOf = (name: string, daysAgo: number, more: Partial<FoundProject> = {}): FoundProject => ({
  ...{ name, path: `/Users/me/Code/${name}`, worktrees: 0, families: ['claude'], chats: 3, projectId: null },
  lastUsedAt: Date.now() - daysAgo * 24 * 60 * 60 * 1000,
  ...more,
})
export const lookedOf = (path: string, more: Partial<LookedFolder> = {}): LookedFolder => ({
  ...{ path, name: path.split(/[\\/]/).at(-1) ?? path, closed: null, holds: null, git: false, hasCode: false },
  ...{ empty: false, folders: [], more: 0 },
  ...more,
})

/** What is on the computer of the user when the app opens. */
export interface Begins {
  missing?: AgentName[]
  /** Who is signed in to its CLI already, with their plan. */
  signedIn?: Partial<Record<AgentName, string>>
  accounts?: Account[]
  found?: FoundProject[]
  /** The folders that are there. */
  folders?: LookedFolder[]
  git?: boolean
  /** Whose name git writes, `null` when nobody said it. */
  author?: string | null
  /** Who is connected to GitHub, and their repositories. */
  github?: string | null
  repos?: GithubRepo[]
  settings?: Partial<Settings>
}

export function pretend(begins: Begins = {}) {
  const missing = new Set<Installs>([...(begins.missing ?? []), ...(begins.git === false ? (['git'] as const) : [])])
  const accounts = [...(begins.accounts ?? [])]
  const projects: Project[] = []
  const folders = new Map((begins.folders ?? []).map((folder) => [folder.path, folder]))
  const calls: { method: string; params: AnyParams }[] = []
  /** Methods that never answer. */
  const never = new Set<string>()
  /** Methods that fail, with why. */
  const fails = new Map<string, Error>()
  const installs = new Map<string, (result: Result<'agent.install'>) => void>()
  const waiting: { id: string; answer: (info: Account['info']) => void; fail: (message: string) => void }[] = []
  const clones = new Map<string, { answer: () => void; fail: (message: string) => void }>()
  /** What this computer is and does now, which a test changes. */
  const now = {
    installing: [] as InstallNow[],
    /** How the sign-ins of Antigravity and Claude Code get their answer. */
    how: null as SignInState | null,
    getting: null as number | null,
    author: begins.author === undefined ? 'Aye Aye' : begins.author,
    github: begins.github ?? null,
    connecting: null as Result<'github.state'>['connecting'],
    code: null as string | null,
  }
  let connected = (_: { name: string | null } | Error) => {}
  const byId = (id: unknown) => accounts.find((account) => account.id === id)
  const projectOf = ({ id, path }: AnyParams, git: boolean): Project => {
    const known = projects.find((project) => project.id === id)
    if (known) return known
    const project = {
      ...{ id: String(id), name: lookedOf(String(path)).name, path: String(path), git, branch: git ? 'main' : null },
      ...{ usedAt: null, createdAt: projects.length, repositories: [], hiddenAt: null, access: 'guarded' as const },
      computer: false,
    }
    projects.push(project)
    return project
  }
  const answers: Record<string, (params: AnyParams) => unknown> = {
    'agent.list': () =>
      AGENTS.map((family) => ({
        ...{ family, path: missing.has(family) ? null : `/bin/${family}`, version: '1.0.0' },
        defaultLogin: missing.has(family)
          ? null
          : { signedIn: Boolean(begins.signedIn?.[family]), email: null, plan: begins.signedIn?.[family] ?? null },
      })),
    'settings.get': () => ({
      askBefore: { push: true, publish: true, branch: false },
      ...{ fullPermission: null, answerAfter: null, cliSetupDone: false },
      ...begins.settings,
    }),
    'import.scan': () => begins.found ?? [],
    'engine.status': () => ({ running: 0, ...(now.installing.length > 0 && { installing: [...now.installing] }) }),
    'agent.install': ({ what }) => new Promise((resolve) => installs.set(String(what), resolve)),
    'account.list': () => [...accounts],
    'account.add': ({ id, family, label, home }) => {
      if (!byId(id))
        accounts.push(
          accountOf(String(id), family as AgentName, { label: String(label), home: (home as null) ?? null }),
        )
      return byId(id)
    },
    'account.check': ({ id }) => {
      const account = byId(id)
      const plan = account && begins.signedIn?.[account.family as AgentName]
      return Object.assign(account ?? {}, plan && account?.home === null ? { info: { ...PLUS, plan } } : {})
    },
    'account.remove': ({ id }) => {
      accounts.splice(0, accounts.length, ...accounts.filter((account) => account.id !== id))
      return {}
    },
    'account.login': ({ id }) =>
      new Promise((resolve, reject) =>
        waiting.push({
          id: String(id),
          answer: (info) => resolve(Object.assign(byId(id) ?? {}, { info })),
          fail: (message) => reject(new Error(message)),
        }),
      ),
    // The engine has to end a program for it: no screen waits for that.
    'account.stopLogin': () => new Promise(() => {}),
    'account.signInState': ({ id }) => (byId(id)?.family === 'codex' ? null : now.how),
    'git.find': ({ author }) => ({
      path: missing.has('git') ? null : '/usr/bin/git',
      getting: now.getting,
      ...(missing.has('git') && { offer: { from: 'GitHub Desktop', bytes: 48_000_000 } }),
      ...(author === true && { author: now.author }),
    }),
    'github.state': () => ({ name: now.github, tool: 'there', connecting: now.connecting, problem: null }),
    'github.connect': () => {
      now.connecting = { step: 'begins', ms: 0, part: null }
      return new Promise((resolve, reject) => {
        connected = (end) => {
          now.connecting = null
          if (end instanceof Error) return reject(end)
          now.github = end.name
          resolve(end)
        }
      })
    },
    'github.code': () => now.code && { code: now.code, page: 'https://github.com/login/device', left: 15 * 60 * 1000 },
    'github.openPage': () => ({}),
    'github.stop': () => {
      connected({ name: null })
      return {}
    },
    'github.repos': () => {
      if (!now.github) throw new RequestError('unauthorized', 'GitHub is not connected')
      return begins.repos ?? []
    },
    'folder.look': ({ path }) => folders.get(String(path)) ?? null,
    'folder.describe': () => ({ files: 312, folders: 9, bytes: 8_400_000_000, more: false }),
    'project.list': () => [...projects],
    'project.add': (params) => projectOf(params, folders.get(String(params.path))?.git ?? false),
    'project.connectGit': ({ id }) => {
      const project = projects.find((one) => one.id === id)
      return { project: Object.assign(project ?? {}, { git: true }), left: [] }
    },
    'project.clone': (params) =>
      new Promise((resolve, reject) =>
        clones.set(String(params.id), {
          answer: () => resolve(projectOf(params, true)),
          fail: (message) => reject(new RequestError('invalid', message)),
        }),
      ),
    'mcp.list': () => [],
  }
  const client = {
    request: async (method: string, params: AnyParams = {}) => {
      calls.push({ method, params })
      if (never.has(method)) return new Promise(() => {})
      const failure = fails.get(method)
      if (failure) throw failure
      const answer = answers[method]
      return answer ? answer(params) : {}
    },
  } as unknown as EngineClient

  return {
    ...{ client, accounts, projects, folders, never, fails, now },
    /** What the window asked for with a method, in its order. */
    asked: (method: string) => calls.filter((call) => call.method === method).map(({ params }) => params),
    /** What is installed now, or was. */
    installed: () => calls.filter(({ method }) => method === 'agent.install').map(({ params }) => params.what),
    /** Ends an install, as the engine answers it. */
    ends: (what: Installs, result: Result<'agent.install'> = { ok: true, output: 'Installed' }) =>
      act(async () => {
        if (result.ok) missing.delete(what)
        now.getting = null
        installs.get(what)?.(result)
      }),
    /** The sign-ins of an agent that wait for the browser, the newest last. */
    signIns: (family: AgentName) =>
      waiting
        .filter(({ id }) => byId(id)?.family === family)
        .map(({ answer, fail }) => ({
          comesBack: (info: Account['info'] = PLUS) => act(async () => answer(info)),
          fails: (why: string) => act(async () => fail(why)),
        })),
    clone: (id: string) => clones.get(id),
    github: {
      /** The page of GitHub waits for this code. */
      waits: (code: string) => {
        now.connecting = { step: 'waits', ms: 0, part: null }
        now.code = code
      },
      ends: (end: { name: string | null } | Error) => act(async () => connected(end)),
    },
  }
}
export type Pretended = ReturnType<typeof pretend>

const unmounts: (() => void)[] = []
/** Closes what a test has opened. */
export function closeAll(): void {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
  app.restarts.length = 0
  app.opened.length = 0
  app.folder = null
}

/** Draws a screen, and gives what a user reads and does on it. `part`: made anew with each `again`. */
export async function open(part: () => React.ReactElement) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const close = () => act(() => root.unmount())
  unmounts.push(close)
  await act(async () => root.render(part()))

  const all = () => [...document.querySelectorAll<HTMLButtonElement>('button')]
  /** By all that it says, or by how that begins, like a card with a second line. */
  const button = (name: string) =>
    all().find((one) => one.textContent === name || one.getAttribute('aria-label') === name) ??
    all().find((one) => one.textContent?.startsWith(name))
  const wait = () => {
    later += MEANT_MS + 1
  }
  const row = (name: string) =>
    [...document.querySelectorAll('label')].find((one) => one.textContent?.trim().startsWith(name))
  return {
    ...{ holder, button },
    /** Closed by the user, or left for another screen. */
    close: () => {
      unmounts.splice(unmounts.indexOf(close), 1)
      close()
      holder.remove()
    },
    again: () => act(async () => root.render(part())),
    text: () => document.body.textContent ?? '',
    title: () => holder.querySelector('h1')?.textContent ?? null,
    alerts: () => [...document.querySelectorAll('[role=alert]')].map((one) => one.textContent),
    buttons: () => all().map((one) => one.textContent),
    press: async (name: string) => {
      const found = button(name)
      if (!found) throw new Error(`There is no "${name}", but ${JSON.stringify(all().map((one) => one.textContent))}`)
      if (found.disabled) throw new Error(`"${name}" is off`)
      wait()
      await act(async () => found.click())
    },
    /** Ticks a box or chooses a row, by what stands in it. */
    tick: async (name: string) => {
      const input = row(name)?.querySelector('input') ?? null
      if (!input) throw new Error(`There is no "${name}" to tick`)
      if (input.disabled) throw new Error(`"${name}" is off`)
      wait()
      await act(async () => input.click())
    },
    isTicked: (name: string) => row(name)?.querySelector('input')?.checked,
    type: async (label: string, words: string) => {
      const field =
        document.querySelector<HTMLInputElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`) ??
        [...document.querySelectorAll('label')].find((one) => one.textContent === label)?.querySelector('input')
      if (!field) throw new Error(`There is no field "${label}"`)
      const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      await act(async () => {
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, words)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    /** A key where the cursor is. */
    key: async (key: string) => {
      wait()
      await act(
        async () =>
          void document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
          ),
      )
    },
    /** The same button gets both halves of a double click, or what stands in its place by the second. */
    twice: async (name: string, then: () => Element | undefined) => {
      wait()
      const half = (at: Element | undefined, detail: number) =>
        act(async () => {
          at?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
          at?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
        })
      await half(button(name), 1)
      await half(then(), 2)
    },
  }
}
export type Opened = Awaited<ReturnType<typeof open>>

/** Lets time pass, for what looks again and again or waits so long at most. */
export const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

/** Time stands still but for `pass`. The clock goes on, so that `Date.now` is what it is. */
export const stopTime = () =>
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })

/** The setup over this engine, as `App` shows it. */
export async function openSetup(
  { client }: Pick<Pretended, 'client'>,
  { FirstLaunch }: Pick<typeof import('../src/renderer/first-launch/FirstLaunch.tsx'), 'FirstLaunch'>,
) {
  const [done, look] = [vi.fn(), vi.fn()]
  const opened = await open(() => createElement(FirstLaunch, { client, onDone: done, onLook: look }))
  return { ...opened, done, look }
}
