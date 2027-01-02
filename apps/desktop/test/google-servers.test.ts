import type { McpServer } from '@vecdo/protocol'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { dispatch, FakeEvent, type HTMLElement, type HTMLInputElement, installDom, textOf } from './dom.ts'

// Adding Gmail and Google Calendar in Settings › MCP and skills, drawn by react-dom in a small DOM: what the user sees,
// where the secret of their client goes, and the sign-ins one after the other.

const dom = installDom()
let React: typeof import('react')
let client: typeof import('react-dom/client')
let SkillsPage: typeof import('../src/renderer/settings/SkillsPage.tsx').SkillsPage

beforeAll(async () => {
  React = await import('react')
  client = await import('react-dom/client')
  SkillsPage = (await import('../src/renderer/settings/SkillsPage.tsx')).SkillsPage
})

const ID = '1234-own.apps.googleusercontent.com'
const SECRET = 'the-secret-of-the-client'

/** A server as the engine lists it. */
const server = (name: string, url: string, more: Partial<McpServer> = {}): McpServer => ({
  ...{ id: `id-${name}`, name, url, command: null, headers: [], env: [], folders: [], trusted: false },
  ...{ status: 'login', error: null, tools: [], logins: [], createdAt: 1 },
  ...more,
})
const GMAIL = server('gmail', 'https://gmailmcp.googleapis.com/mcp/v1self')
const CALENDAR = server('google-calendar', 'https://calendarmcp.googleapis.com/mcp/v1self')

/** The engine, with the sign-ins that wait for the browser until a test ends them. */
let servers: McpServer[]
let asked: { method: string; params: Record<string, unknown> }[]
/** Why the engine refuses a server that it should add, by its name. */
let refused: Record<string, string>
let browser: { id: string; back: (how?: Error | 'cancelled') => void }[]
const of = (method: string) => asked.filter((each) => each.method === method).map(({ params }) => params)

async function request(method: string, params: Record<string, unknown>) {
  asked.push({ method, params })
  if (method === 'mcp.add') {
    const because = refused[String(params.name)]
    if (because) throw new Error(because)
    const added = server(String(params.name), String(params.url), { id: String(params.id) })
    servers = [...servers, added]
    return added
  }
  if (method === 'mcp.login') {
    const id = String(params.id)
    const now = (more: Partial<McpServer>) => {
      servers = servers.map(({ signingIn: _, ...each }) => (each.id === id ? { ...each, ...more } : each))
      return servers.find((each) => each.id === id)
    }
    now({ signingIn: true })
    return new Promise((resolve, reject) =>
      browser.push({
        id,
        back: (how) => {
          const after = now(how === undefined ? { status: 'connected' } : {})
          if (how instanceof Error) reject(how)
          else resolve(after)
        },
      }),
    )
  }
  if (method === 'mcp.stopLogin') {
    for (const { id, back } of browser) if (id === params.id) back('cancelled')
    return {}
  }
  return []
}

let root: { render: (element: unknown) => void; unmount: () => void } | null = null
let container: HTMLElement
const draw = () =>
  React.act(async () => {
    const data = { servers, projects: [], accounts: [], skills: [] } as unknown as EngineData
    root?.render(
      React.createElement(SkillsPage, {
        ...{ state: { client: { request } } as unknown as EngineState, data, onAskAgent: () => {} },
      }),
    )
  })

beforeEach(async () => {
  servers = []
  asked = []
  refused = {}
  browser = []
  container = dom.document.createElement('div')
  dom.document.body.appendChild(container)
  root = client.createRoot(container as unknown as Element) as unknown as NonNullable<typeof root>
})
afterEach(() => {
  React.act(() => root?.unmount())
  vi.restoreAllMocks()
})

const text = () => textOf(container)
const find = (tag: string, words: string) => {
  const found = container.all().find((each) => each.localName === tag && each.textContent.includes(words))
  if (!found) throw new Error(`no ${tag} "${words}" in:\n${text()}`)
  return found
}
const click = (words: string) =>
  React.act(async () => void dispatch(find('button', words), new FakeEvent('click', { detail: 0 })))
/** Enter in a field, or the button that adds. */
const submit = () =>
  React.act(async () => void dispatch(container.querySelector('form') as HTMLElement, new FakeEvent('submit')))
const inputs = () => container.all().filter((each) => each.localName === 'input') as HTMLInputElement[]
const field = (placeholder: string) => inputs().find((each) => each.getAttribute('placeholder')?.includes(placeholder))
const type = (placeholder: string, words: string) =>
  React.act(async () => {
    const place = field(placeholder)
    if (!place) throw new Error(`no field "${placeholder}"`)
    place.value = words
    dispatch(place, new FakeEvent('input'))
  })
const untick = (name: string) =>
  React.act(async () => {
    const box = inputs().find((each) => each.getAttribute('id') === `google-${name}`)
    if (!box) throw new Error(`no box for ${name}`)
    box.checked = false
    dispatch(box, new FakeEvent('click'))
  })
const comesBack = async (error?: Error) => {
  await React.act(async () => browser.at(-1)?.back(error))
  await draw()
}
const openForm = async () => {
  await draw()
  await click('Add server')
  await click('Gmail or Calendar')
}

test('both are added at once with one client, whose secret goes to the engine once, and sign in one after the other', async () => {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null)
  await openForm()
  expect(text()).toContain('no other account can use it')
  await click('Open Google’s page')
  expect(opened.mock.calls[0]?.[0]).toBe(
    'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true',
  )

  // Nothing is sent without both.
  await submit()
  expect(text()).toContain('Paste the client ID and the client secret from Google’s page.')
  expect(of('mcp.add')).toEqual([])

  expect(field('keychain')?.type).toBe('password')
  await type('googleusercontent', ` ${ID}\n`)
  await type('keychain', ` ${SECRET} `)
  expect(text()).toContain('Then Google asks you twice, once for each.')
  await submit()
  const [gmail, calendar] = of('mcp.add')
  expect(gmail).toMatchObject({ name: 'gmail', url: GMAIL.url, client: { id: ID, secret: SECRET } })
  expect(calendar).toMatchObject({ name: 'google-calendar', url: CALENDAR.url, client: { of: gmail?.id } })
  expect(JSON.stringify(asked).split(SECRET)).toHaveLength(2)

  // The form with the secret is gone, and the browser is asked for one after the other.
  await draw()
  expect(field('keychain')).toBeUndefined()
  expect(text()).toContain('Waiting for Google in your browser: Gmail')
  expect(text()).toContain('client_user_mismatch')
  expect(of('mcp.login')).toEqual([{ id: gmail?.id }])
  await comesBack()
  expect(text()).toContain('Waiting for Google in your browser: Google Calendar')
  expect(of('mcp.login')).toEqual([{ id: gmail?.id }, { id: calendar?.id }])
  await comesBack()
  expect(text()).not.toContain('Waiting')
})

test('a sign-in that never comes back from the browser is cancelled, also the one after it', async () => {
  await openForm()
  await type('googleusercontent', ID)
  await type('keychain', SECRET)
  await submit()
  await draw()
  // Cancel stands there for a moment first, so that a double click on the button before it does not press it.
  const later = performance.now() + MEANT_MS + 1
  vi.spyOn(performance, 'now').mockReturnValue(later)
  await click('Cancel')
  await draw()
  expect(of('mcp.stopLogin')).toEqual([{ id: of('mcp.add')[0]?.id, all: true }])
  expect(of('mcp.login')).toHaveLength(1)
  expect(text()).not.toContain('Waiting')
  // The user did it themselves, so it is no problem to be told about.
  expect(text()).not.toContain('was cancelled')
})

test('a sign-in that fails says why, and the next one does not open', async () => {
  await openForm()
  await type('googleusercontent', ID)
  await type('keychain', SECRET)
  await submit()
  await comesBack(new Error('You did not allow Vecdo to read Gmail.'))
  expect(text()).toContain('You did not allow Vecdo to read Gmail.')
  expect(of('mcp.login')).toHaveLength(1)
})

test('one that comes later uses the client of the one that is here, or another', async () => {
  servers = [GMAIL]
  await openForm()
  expect(inputs().flatMap((each) => each.getAttribute('id') ?? [])).toEqual(['google-google-calendar'])
  expect(text()).toContain('It uses the client that you made for Gmail, with the same Google Account.')
  expect(field('keychain')).toBeUndefined()
  await submit()
  expect(of('mcp.add')).toMatchObject([{ name: 'google-calendar', client: { of: GMAIL.id } }])

  await draw()
  await React.act(async () => root?.render(null))
  servers = [GMAIL]
  await openForm()
  await click('Use another client')
  await type('googleusercontent', ID)
  await type('keychain', SECRET)
  await submit()
  expect(of('mcp.add').at(-1)).toMatchObject({ client: { id: ID, secret: SECRET } })
})

test('only what is ticked is added, and when both are here there is nothing to add', async () => {
  await openForm()
  await untick('gmail')
  expect(text()).toContain('Then Google asks you.')
  await type('googleusercontent', ID)
  await type('keychain', SECRET)
  await submit()
  expect(of('mcp.add')).toMatchObject([{ name: 'google-calendar' }])

  await React.act(async () => root?.render(null))
  servers = [GMAIL, CALENDAR]
  await openForm()
  expect(text()).toContain('Gmail and Google Calendar are here already.')
  expect(text()).not.toContain('Add and sign in')
})

test('when the second one fails, trying again adds only that one with the same client, and signs in to both', async () => {
  // The name of a server of another company is not taken away from it.
  servers = [server('gmail', 'https://mail.example.com/mcp')]
  refused = { 'google-calendar': 'The keychain is locked' }
  await openForm()
  await type('googleusercontent', ID)
  await type('keychain', SECRET)
  await submit()
  expect(text()).toContain('The keychain is locked')
  expect(of('mcp.login')).toEqual([])
  await draw()
  expect(text()).toContain('It uses the client that you made for Gmail')

  refused = {}
  await submit()
  expect(of('mcp.add').map(({ name }) => name)).toEqual(['gmail-2', 'google-calendar', 'google-calendar'])
  const [gmail, , calendar] = of('mcp.add')
  expect(calendar?.client).toEqual({ of: gmail?.id })
  await comesBack()
  expect(of('mcp.login')).toEqual([{ id: gmail?.id }, { id: calendar?.id }])
})

test('a client that the engine does not take stays in the form, with why', async () => {
  refused = { gmail: 'A client ID of Google ends with ".apps.googleusercontent.com".' }
  await openForm()
  await type('googleusercontent', 'something')
  await type('keychain', SECRET)
  await submit()
  expect(text()).toContain('A client ID of Google ends with')
  expect(of('mcp.login')).toEqual([])
  // Trying again asks for the same server, so that nothing is added twice.
  refused = {}
  await type('googleusercontent', ID)
  await submit()
  const [first, again] = of('mcp.add')
  expect(again?.id).toBe(first?.id)
  expect(of('mcp.login')).toHaveLength(1)
})

test('before a server of Google goes, the user reads what only they can end at Google', async () => {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null)
  servers = [GMAIL]
  await draw()
  await click('gmail')
  await click('Remove server')
  expect(text()).toContain('What you allowed at Google ends in')
  await click('your Google Account')
  expect(opened.mock.calls[0]?.[0]).toBe('https://myaccount.google.com/permissions')
  expect(of('mcp.remove')).toEqual([])
})
