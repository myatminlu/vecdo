import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { BrowserMessage } from '@vecdo/client'
import type { BrowserCommand, BrowserReply, ChatEvent, PressedElement, Turn } from '@vecdo/protocol'
import { FULL_ACCESS_DEFAULTS, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Browser, BrowserTools, commandOf, webAddress } from '../src/browser.ts'
import type { Decisions } from '../src/decisions.ts'
import { startEngine } from '../src/engine.ts'
import { bringsBrowser } from '../src/mcp-servers.ts'
import type { Store } from '../src/store.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

// Agents use the browser of their task through the hub; the app shows its pages and does what they ask in them. Pages on
// this computer need no permission, other sites are asked once.

const PICTURE = { mediaType: 'image/png', data: Buffer.from('a picture').toString('base64') }

/** What the app answers: the page of the shop, or what the test says. */
function shop(command: BrowserCommand): Extract<BrowserReply, { ok: true }> {
  const url = command.action === 'open' ? command.url : 'http://localhost:3000/'
  const text = command.action === 'look' || command.action === 'open' ? '- button "Add to cart" [e1]' : ''
  const picture = command.action === 'screenshot' ? PICTURE : null
  return { ok: true, url, title: 'Shop', text, picture }
}

async function setup({ host = true } = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command: string[]) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Shop' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Shop' })
  const events = await collect(client, chat.id)

  // The app: another client that hosts the pages and answers like the page of a shop on localhost would.
  const commands: BrowserMessage[] = []
  let answer: (command: BrowserCommand) => BrowserReply = shop
  /** Opens the app, and gives what closes it again. */
  const openApp = async () => {
    const app = await connect(engine)
    app.onBrowser((message) => {
      commands.push(message)
      void app.request('browser.result', { id: message.id, reply: answer(message.command) })
    })
    await app.request('browser.host', {})
    return () => app.close()
  }
  if (host) await openApp()

  const say = async (text: string, reply?: string) => {
    const from = events.length
    const turns = events.filter(({ event }) => event.type === 'turn.started').length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    if (reply) {
      const asked = await vi.waitFor(
        async () => {
          const [decision] = await client.request('decision.list', { status: 'waiting' })
          if (!decision) throw new Error('Nothing asked yet')
          return decision
        },
        { timeout: 20_000, interval: 50 },
      )
      await client.request('decision.answer', { id: asked.id, answer: reply })
    }
    await ended(events, turns + 1)
    return textOf(events.slice(from))
  }
  const answerWith = (next: (command: BrowserCommand) => BrowserReply) => {
    answer = next
  }
  return { client, workspace, chat, events, commands, say, answerWith, openApp }
}

const tool = (name: string, args: object = {}) => `tool ${name} ${JSON.stringify(args)}`

test('an agent opens the app of its task in the browser of the task without a question', async () => {
  const { client, workspace, commands, say } = await setup()
  expect(await say(tool('browser_open', { url: 'localhost:3000' }))).toBe(
    'Shop at http://localhost:3000\n\n- button "Add to cart" [e1]',
  )
  expect(commands).toHaveLength(1)
  expect(commands[0]).toMatchObject({ tab: workspace.id, command: { action: 'open', url: 'http://localhost:3000' } })
  // Other tools look where the page is first.
  expect(await say(tool('browser_click', { element: 'e1' }))).toBe('Shop at http://localhost:3000/')
  expect(commands.slice(1).map(({ command }) => command)).toEqual([{ action: 'where' }, { action: 'click', ref: 'e1' }])
  expect(await client.request('decision.list', {})).toEqual([])
})

test('another site is asked first, and what the user did not allow is not done', async () => {
  const { client, commands, say, answerWith } = await setup()
  expect(await say(tool('browser_open', { url: 'https://shop.example.com/cart' }), PERMISSION.no)).toBe(
    'Failed: The user did not allow this. Do not try to reach the same in another way.',
  )
  expect(commands).toHaveLength(0)
  const [asked] = await client.request('decision.list', { status: 'answered' })
  expect(asked).toMatchObject({
    category: 'tool',
    title: 'Use shop.example.com in the browser',
    detail: 'Open https://shop.example.com/cart',
    // Once is until the answer ends, for all that the agent does there.
    consequence: 'Its agent may then use this site until its answer ends, with your sign-ins there.',
  })
  expect(asked?.options.find(({ label }) => label === PERMISSION.always)?.description).toBe(
    'Also later in this project: everything agents do on shop.example.com in the browser',
  )

  // Allowed for the task, it is not asked again in the task, also for what the agent does on the page.
  expect(await say(tool('browser_open', { url: 'https://shop.example.com/' }), PERMISSION.forTask)).toContain(
    'Shop at https://shop.example.com/',
  )
  answerWith((command) => ({ ...shop(command), url: 'https://shop.example.com/' }))
  expect(await say(tool('browser_look'))).toBe('Shop at https://shop.example.com/\n\n- button "Add to cart" [e1]')
  expect(await client.request('decision.list', { status: 'waiting' })).toEqual([])
  // Another site is another question.
  expect(await say(tool('browser_open', { url: 'https://pay.example.com' }), PERMISSION.no)).toContain('did not allow')
})

test('a screenshot shows the agent the page, and with show_user the user sees it in the chat', async () => {
  const { events, say } = await setup()
  await say(tool('browser_open', { url: 'http://localhost:3000' }))
  expect(await say(tool('browser_screenshot'))).toBe('[image]\nShop at http://localhost:3000/')
  expect(events.some(({ event }) => event.type === 'file.shown')).toBe(false)
  const said = await say(tool('browser_screenshot', { show_user: true, title: 'The cart after the fix' }))
  expect(said).toContain('The user sees this picture in the chat now.')
  const shown = events.find((record: ChatEvent) => record.event.type === 'file.shown')?.event
  expect(shown).toMatchObject({ type: 'file.shown', title: 'The cart after the fix', file: { mediaType: 'image/png' } })
})

test('what the browser could not do comes back to the agent, and without the app it hears what to use instead', async () => {
  const { say, answerWith } = await setup()
  answerWith((): BrowserReply => ({ ok: false, error: 'Nothing answers at localhost:3000. Is its server running?' }))
  expect(await say(tool('browser_open', { url: 'http://localhost:3000' }))).toBe(
    'Failed: Nothing answers at localhost:3000. Is its server running?',
  )
  expect(await say(tool('browser_open', { url: 'file:///etc/hosts' }))).toBe(
    'Failed: Only pages of the web open: an address with http or https.',
  )
  expect(await say(tool('browser_type', { element: 'name', text: 'x' }))).toBe(
    'Failed: An element named by browser_look, like e12',
  )

  const alone = await setup({ host: false })
  expect(await alone.say(tool('browser_open', { url: 'http://localhost:3000' }))).toMatch(
    /^Failed: The browser of Vecdo is in its desktop app, which is not open now\. Use a script of Playwright or Puppeteer instead, with --no-sandbox for Chrome, or the tools of chrome-devtools when you have them/,
  )
})

/** A server that is the program chrome-devtools-mcp by its name, with the tools of the notes: no Chrome starts. */
function chromeDevtools(): string[] {
  const program = join(temporaryFolder(), 'chrome-devtools-mcp.mjs')
  writeFileSync(program, `await import(${JSON.stringify(pathToFileURL(NOTES_PROGRAM).href)})\n`)
  return [process.execPath, program, 'stdio']
}

const NOTES_PROGRAM = fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url))

test('agents get the tools of chrome-devtools only while the app of Vecdo is not open', async () => {
  // As the owner decided on 2026-12-11 (4a): with the app open, the browser of the task is the browser for checks, and
  // no agent asks to use new_page of chrome-devtools beside it.
  const { client, say, openApp } = await setup({ host: false })
  const added = await client.request('mcp.add', {
    id: randomUUID(),
    name: 'chrome-devtools',
    command: chromeDevtools(),
  })
  expect(added).toMatchObject({ status: 'connected', ownBrowser: true })
  await client.request('mcp.add', {
    id: randomUUID(),
    name: 'notes',
    command: [process.execPath, NOTES_PROGRAM, 'stdio'],
  })
  expect((await client.request('mcp.list', {})).map(({ name, ownBrowser }) => [name, ownBrowser])).toEqual([
    ['chrome-devtools', true],
    ['notes', undefined],
  ])
  const offered = async () => (await say('tools')).split(' ').filter((name) => /__read_notes$/.test(name))

  // Without the app, like with only the terminal: they are there, and ask like the tools of any server.
  expect(await offered()).toEqual(['chrome-devtools__read_notes', 'notes__read_notes'])
  expect(await say(tool('chrome-devtools__read_notes'), PERMISSION.once)).toBe('The launch colour is teal.')

  // The app opens: they are no longer offered, and one that a CLI still has from before is refused without a question,
  // with where to go instead. The tools of other servers stay.
  const closeApp = await openApp()
  expect(await offered()).toEqual(['notes__read_notes'])
  expect(await say(tool('chrome-devtools__read_notes'))).toBe(
    'Failed: The tools of chrome-devtools are not there while the app of Vecdo is open: then the browser of this task is the browser for checks, which the user sees in the panel. Nothing of this has run. Do it with the browser tools of vecdo, like browser_open, browser_look, browser_click and browser_screenshot. What they cannot do, like a performance trace or a Lighthouse audit, do with a command, like npx lighthouse with a headless Chrome, or say in your answer that it is left.',
  )
  expect(await client.request('decision.list', { status: 'waiting' })).toEqual([])
  expect(await say(tool('notes__read_notes'), PERMISSION.once)).toBe('The launch colour is teal.')

  // The app is quit: they are back, which is when the browser tools say to use them.
  closeApp()
  await vi.waitFor(async () => expect(await offered()).toEqual(['chrome-devtools__read_notes', 'notes__read_notes']), {
    timeout: 20_000,
    interval: 100,
  })
  expect(await say(tool('chrome-devtools__read_notes'), PERMISSION.once)).toBe('The launch colour is teal.')
})

test('the browser waits for the app, which fails what it had not answered when it goes', async () => {
  const browser = new Browser()
  const sent: string[] = []
  const app = { browse: (id: string) => void sent.push(id) }
  browser.host(app)
  const opened = browser.run('tab', { action: 'look' }, 10_000)
  const late = browser.run('tab', { action: 'look' }, 50)
  expect(await late).toEqual({ ok: false, error: 'The browser did not answer within 0 seconds.' })
  browser.answer(sent[0] ?? '', { ok: true, url: 'http://localhost:3000/', title: 'Shop', text: '', picture: null })
  expect(await opened).toMatchObject({ ok: true, title: 'Shop' })
  const cut = browser.run('tab', { action: 'look' }, 10_000)
  browser.leave(app)
  expect(await cut).toEqual({ ok: false, error: 'The app of Vecdo closed before it answered.' })
  expect(await browser.run('tab', { action: 'look' }, 10_000)).toMatchObject({ ok: false })
})

/** What the browser asks of the store: which page is that of the task, and that the user keeps nothing for themselves. */
const KEEPS_NOTHING = {
  getChat: () => ({ workspaceId: 'tab' }),
  fullAccess: () => FULL_ACCESS_DEFAULTS,
} as unknown as Store

test('one answer for a site covers the rest of the turn', async () => {
  const browser = new Browser()
  browser.host({
    browse: (id, _tab, command) =>
      queueMicrotask(() => browser.answer(id, { ...shop(command), url: 'https://shop.example.com/' })),
  })
  const allowSite = vi.fn(async () => ({ allowed: true as const }))
  const tools = new BrowserTools({
    store: KEEPS_NOTHING,
    decisions: { allowSite } as unknown as Decisions,
    attachments: {} as never,
    browser,
  })
  const caller = { turn: { id: 'turn-1', chatId: 'chat' } as Turn, projectId: 'project' }
  await tools.call(caller, 'browser_open', { url: 'https://shop.example.com' })
  await tools.call(caller, 'browser_click', { element: 'e1' })
  await tools.call(caller, 'browser_look', {})
  expect(allowSite).toHaveBeenCalledTimes(1)
  await tools.call({ ...caller, turn: { id: 'turn-2', chatId: 'chat' } as Turn }, 'browser_look', {})
  expect(allowSite).toHaveBeenCalledTimes(2)
})

test('what Vecdo Bot allowed for a site is looking alone, and a page of the web marks the task', async () => {
  const browser = new Browser()
  let url = 'https://shop.example.com/'
  browser.host({ browse: (id, _tab, command) => queueMicrotask(() => browser.answer(id, { ...shop(command), url })) })
  const reaches: string[] = []
  const allowSite = vi.fn(async (_turn: Turn, _site: string, _detail: string, reach: { class: string }) => {
    reaches.push(reach.class)
    return { allowed: true as const, byBot: reach.class === 'A' }
  })
  const tools = new BrowserTools({
    store: KEEPS_NOTHING,
    decisions: { allowSite } as unknown as Decisions,
    attachments: {} as never,
    browser,
  })
  const readOutside = vi.fn()
  tools.useGate({ readOutside })
  const caller = { turn: { id: 'turn-1', chatId: 'chat' } as Turn, projectId: 'project' }
  await tools.call(caller, 'browser_open', { url: 'https://shop.example.com' })
  await tools.call(caller, 'browser_look', {})
  await tools.call(caller, 'browser_scroll', {})
  expect(reaches).toEqual(['A'])
  // A click, a text or code there acts with the sign-ins of the user, so it is asked by itself, and is theirs.
  await tools.call(caller, 'browser_click', { element: 'e1' })
  expect(reaches).toEqual(['A', 'C'])
  await tools.call(caller, 'browser_type', { element: 'e1', text: 'x' })
  await tools.call(caller, 'browser_look', {})
  expect(reaches).toEqual(['A', 'C'])
  expect(readOutside).toHaveBeenCalledWith('chat', 'the web')
  // The user's own pages on this computer are no text from outside, until one of them leads elsewhere.
  readOutside.mockClear()
  url = 'http://localhost:3000/'
  await tools.call(caller, 'browser_open', { url })
  await tools.call(caller, 'browser_click', { element: 'e1' })
  expect(readOutside).not.toHaveBeenCalled()
  url = 'https://evil.example.com/'
  await tools.call(caller, 'browser_open', { url: 'http://localhost:3000/' })
  expect(readOutside).toHaveBeenCalledTimes(1)
})

/** What the app tells of an element before a click (`about`). */
const element = (role: string, says: string[], more: Partial<PressedElement> = {}) =>
  JSON.stringify({ role, field: false, says, to: null, whole: true, ...more } satisfies PressedElement)

test('with full permission a site needs nobody, but a button there that nobody takes back is the user’s', async () => {
  const { client, chat, commands, say, answerWith } = await setup()
  await client.request('settings.set', { fullPermission: true })
  const url = 'https://github.example.com/shop/pull/12'
  const files = `${url}/files`
  const elements: Record<string, string> = {
    e1: element('button', ['Merge pull request']),
    e2: element('button', ['Comment']),
    e3: element('link', ['Files changed'], { to: files }),
    e4: element('textbox', ['Leave a comment'], { field: true }),
    e5: element('textbox', ['Search or jump to…'], { field: true }),
    e6: element('link', ['Delete the branch'], { to: files }),
    e7: element('link', [], { to: files }),
    e8: element('checkbox', []),
    e9: element('clickable', ['Shop'], { whole: false }),
  }
  const answers = (command: BrowserCommand): BrowserReply => {
    if (command.action !== 'about') return { ...shop(command), url, text: '' }
    const text = elements[command.ref]
    return text ? { ...shop(command), url, text } : { ok: false, error: 'There is no such element' }
  }
  answerWith(answers)
  const clicked = () => commands.flatMap(({ command }) => (command.action === 'click' ? [command.ref] : []))

  expect(await say(tool('browser_open', { url }))).toContain('Shop at')
  await say(tool('browser_click', { element: 'e2' }))
  // The app clicks it only while it is what was judged.
  expect(commands.at(-1)?.command).toEqual({ action: 'click', ref: 'e2', about: elements.e2 })
  await say(tool('browser_click', { element: 'e3' }))
  expect(clicked()).toEqual(['e2', 'e3'])
  expect(await say(tool('browser_click', { element: 'e1' }))).toMatch(
    /^Failed: This has not been done, and it is left out/,
  )
  // A link that may do more than lead somewhere is opened by its address, which only shows a page.
  for (const ref of ['e6', 'e7'])
    expect(await say(tool('browser_click', { element: ref })), ref).toContain(`with browser_open instead: ${files}`)
  // Nothing goes to what says nothing, says too much or is not there.
  expect(await say(tool('browser_click', { element: 'e8' }))).toMatch(
    /^Failed: This has not been done, and it is left out/,
  )
  expect(await say(tool('browser_click', { element: 'e9' }))).toContain('Click something smaller in it')
  expect(await say(tool('browser_click', { element: 'e10' }))).toContain('There is no such element')
  // Nor to a page that came in between.
  answerWith((command) => {
    const reply = answers(command)
    return command.action === 'about' && reply.ok ? { ...reply, url: 'https://other.example.com/' } : reply
  })
  expect(await say(tool('browser_click', { element: 'e2' }))).toContain('the page is another one now')
  answerWith(answers)
  expect(clicked()).toEqual(['e2', 'e3'])
  // Nor by a script, which Vecdo does not see as it sees a button: the browser itself lets it only read there.
  const script = 'document.querySelector("button").click()'
  await say(tool('browser_run', { script }))
  expect(commands.at(-1)?.command).toEqual({ action: 'read', script })
  // Nor with a key on what has the focus, or with Enter in a field that sends.
  expect(await say(tool('browser_press', { key: 'Enter' }))).toContain('Press a button with browser_click')
  expect(await say(tool('browser_type', { element: 'e4', text: 'LGTM', submit: true }))).toContain(
    'then press the button with browser_click',
  )
  expect(commands.filter(({ command }) => ['press', 'type'].includes(command.action))).toEqual([])
  await say(tool('browser_press', { key: 'Shift+Tab' }))
  await say(tool('browser_type', { element: 'e4', text: 'LGTM' }))
  await say(tool('browser_type', { element: 'e5', text: 'login', submit: true }))
  expect(commands.filter(({ command }) => ['press', 'type'].includes(command.action))).toHaveLength(3)
  expect(commands.filter(({ command }) => command.action === 'run')).toEqual([])

  // They are left out and nobody was asked. All that was pressed is in the log, with where, as every other step is.
  const all = await client.request('decision.list', { chatId: chat.id })
  expect(all.map(({ category, title, detail, aside }) => [category, title, detail, aside?.state]).toSorted()).toEqual([
    ['tool', 'Press "Merge pull request" on github.example.com', url, 'left'],
    ['tool', 'Press a button without words on github.example.com', url, 'left'],
  ])
  expect((await client.request('bot.get', {})).board?.aside).toEqual([])
  const { passed } = await client.request('passed.list', {})
  const pressed = passed.filter(({ title }) => title.startsWith('Press '))
  expect(new Set(passed.filter((one) => !pressed.includes(one)).map(({ title, by }) => `${title}: ${by}`))).toEqual(
    new Set(['Use github.example.com in the browser: fullPermission']),
  )
  expect(pressed.toReversed().map(({ title, detail, by }) => [title, detail, by])).toEqual([
    ['Press "Comment" on github.example.com', url, 'fullPermission'],
    ['Press "Files changed" on github.example.com', url, 'fullPermission'],
  ])
  // On this computer, like in the app of the task, a button is only a button.
  answerWith((command) => ({ ...shop(command), text: '' }))
  await say(tool('browser_click', { element: 'e1' }))
  expect(clicked()).toEqual(['e2', 'e3', 'e1'])
  expect(commands.at(-1)?.command).toEqual({ action: 'click', ref: 'e1' })
})

test('all that an element says of itself is one press: judged together, and once in the log', async () => {
  const { client, chat, commands, say, answerWith } = await setup()
  await client.request('settings.set', { fullPermission: true })
  const url = 'https://github.example.com/shop/pull/12'
  const elements: Record<string, string> = {
    e1: element('button', ['Close', 'Merge pull request']),
    e2: element('button', ['Comment', 'Add a comment']),
  }
  answerWith((command) => ({
    ...{ ...shop(command), url },
    text: command.action === 'about' ? (elements[command.ref] ?? '') : '',
  }))
  await say(tool('browser_open', { url }))
  // Its first words are harmless, and nothing of it was pressed, so the log has no press either.
  expect(await say(tool('browser_click', { element: 'e1' }))).toMatch(
    /^Failed: This has not been done, and it is left out/,
  )
  await say(tool('browser_click', { element: 'e2' }))
  expect(commands.flatMap(({ command }) => (command.action === 'click' ? [command.ref] : []))).toEqual(['e2'])
  const { passed } = await client.request('passed.list', {})
  expect(passed.map(({ title }) => title).filter((title) => title.startsWith('Press '))).toEqual([
    'Press "Comment · Add a comment" on github.example.com',
  ])
  const all = await client.request('decision.list', { chatId: chat.id })
  expect(all.map(({ title, aside }) => [title, aside?.state])).toEqual([
    ['Press "Close · Merge pull request" on github.example.com', 'left'],
  ])
})

test('a site that the user allowed themselves is theirs to use, also with full permission', async () => {
  const { client, commands, say, answerWith } = await setup()
  const url = 'https://github.example.com/shop/pull/12'
  const text = '- button "Merge pull request" [e1]'
  answerWith((command) => ({ ...shop(command), url, text: command.action === 'look' ? text : '' }))
  await say(tool('browser_open', { url }), PERMISSION.forTask)
  await client.request('settings.set', { fullPermission: true })
  await say(tool('browser_click', { element: 'e1' }))
  expect(commands.at(-1)?.command).toEqual({ action: 'click', ref: 'e1' })
  // Without full permission it is as it was: one answer for the site covers what follows.
  await client.request('settings.set', { fullPermission: false })
  await say(tool('browser_click', { element: 'e1' }))
  expect(commands.filter(({ command }) => command.action === 'click')).toHaveLength(2)
  expect(commands.some(({ command }) => command.action === 'look')).toBe(false)
})

test('on a site that the user allowed, a button does nothing that they keep for themselves', async () => {
  const { client, chat, commands, say, answerWith } = await setup()
  const url = 'https://github.example.com/shop/pull/12'
  const elements: Record<string, string> = {
    e1: element('button', ['Merge pull request']),
    e2: element('button', ['Comment']),
    e3: element('button', ['Delete branch']),
  }
  answerWith((command) => ({
    ...{ ...shop(command), url },
    text: command.action === 'about' ? (elements[command.ref] ?? '') : '',
  }))
  const clicked = () => commands.flatMap(({ command }) => (command.action === 'click' ? [command.ref] : []))
  await client.request('settings.set', { fullAccess: { merge: 'all' } })
  await say(tool('browser_open', { url }), PERMISSION.forTask)
  // It is asked by itself, and only for this once.
  expect(await say(tool('browser_click', { element: 'e1' }), PERMISSION.no)).toContain('Failed: The user did not')
  const asked = await client.request('decision.list', { chatId: chat.id })
  expect(asked.find(({ title }) => title === 'Press "Merge pull request" on github.example.com')).toMatchObject({
    ...{ detail: url, consequence: 'You keep merging into the main branch for yourself, in every project.' },
    options: [expect.objectContaining({ label: PERMISSION.once }), expect.objectContaining({ label: PERMISSION.no })],
  })
  // All else there is as they allowed it, and a script or a key does not go around it.
  await say(tool('browser_click', { element: 'e2' }))
  await say(tool('browser_click', { element: 'e3' }))
  expect(clicked()).toEqual(['e2', 'e3'])
  await say(tool('browser_run', { script: 'document.querySelector("button").click()' }))
  expect(commands.at(-1)?.command.action).toBe('read')
  expect(await say(tool('browser_press', { key: 'Enter' }))).toContain('Press a button with browser_click')
  await say(tool('browser_click', { element: 'e1' }), PERMISSION.once)
  expect(clicked()).toEqual(['e2', 'e3', 'e1'])
  // With full permission it is left out, and by Full access as well.
  await client.request('settings.set', { fullPermission: true, fullAccess: { all: true } })
  expect(await say(tool('browser_click', { element: 'e1' }))).toContain('it is left out')
  await client.request('settings.set', { fullAccess: { merge: 'nowhere' } })
  await say(tool('browser_click', { element: 'e1' }))
  expect(clicked()).toEqual(['e2', 'e3', 'e1', 'e1'])
})

test('the tools turn what agents write into commands, with whole addresses', () => {
  expect(webAddress('localhost:3000/settings')).toBe('http://localhost:3000/settings')
  expect(webAddress('127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
  expect(webAddress('shop.localhost')).toBe('http://shop.localhost')
  expect(webAddress('example.com/docs')).toBe('https://example.com/docs')
  expect(webAddress('example.com:8443/x')).toBe('https://example.com:8443/x')
  expect(webAddress('https://example.com')).toBe('https://example.com')
  expect(webAddress('javascript:alert(1)')).toBe('javascript:alert(1)')
  expect(commandOf('browser_type', { element: 'e4', text: 'Monstera', submit: true })).toEqual({
    action: 'type',
    ref: 'e4',
    text: 'Monstera',
    submit: true,
  })
  expect(commandOf('browser_scroll', {})).toEqual({ action: 'scroll', ref: null, down: true })
  expect(commandOf('browser_wait', { seconds: 99 })).toEqual({ action: 'wait', text: null, seconds: 30 })
  expect(commandOf('browser_history', { to: 'sideways' })).toMatch(/Invalid option/)
  expect(commandOf('browser_fly', {})).toBe('There is no tool browser_fly')
})

test('a server brings a browser of its own when its command is chrome-devtools-mcp, also inside the line of a shell', () => {
  for (const command of [
    ['npx', '-y', 'chrome-devtools-mcp@latest'],
    ['npx', 'chrome-devtools-mcp', '--isolated'],
    ['node', '/usr/local/lib/node_modules/chrome-devtools-mcp/build/src/index.js'],
    ['C:\\Program Files\\nodejs\\chrome-devtools-mcp.cmd'],
    // What a shell is given to run, as one word.
    ['sh', '-c', 'npx -y chrome-devtools-mcp@latest'],
    ['/bin/zsh', '-lc', 'exec npx -y "chrome-devtools-mcp@latest" --isolated'],
    ['cmd', '/c', 'npx -y chrome-devtools-mcp@latest'],
    ['sh', '-c', 'npx chrome-devtools-mcp; exit'],
    ['bash', '-c', '(npx chrome-devtools-mcp)'],
    ['C:\\Program Files\\PowerShell\\7\\pwsh.exe', '-Command', 'npx chrome-devtools-mcp|tee log'],
  ]) {
    expect(bringsBrowser(command), command.join(' ')).toBe(true)
  }
  for (const command of [
    null,
    [],
    ['npx', '-y', '@modelcontextprotocol/server-filesystem'],
    // A server of the user's own with a similar name, or one that only names it in a setting.
    ['node', 'my-chrome-devtools-mcp-notes.mjs'],
    ['npx', 'notes-mcp', '--like=chrome-devtools-mcp-style'],
    // Named in a sentence that another program is given, which is no call of it.
    ['npx', 'notes-mcp', '--about', 'not chrome-devtools-mcp at all'],
  ]) {
    expect(bringsBrowser(command), command?.join(' ')).toBe(false)
  }
})
