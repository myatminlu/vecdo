// @vitest-environment jsdom
import type { Account, Settings } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import {
  accountOf,
  app,
  type Begins,
  closeAll,
  fillSetup,
  foundOf,
  open,
  openSetup,
  PLUS,
  pass,
  pretend,
  READY,
  stopTime,
} from './setup-window.ts'

// The sign-ins of the setup on Windows. A user clicked all of them (2026-12-26). The account of Claude had no paid plan,
// so its browser said no and nothing ever came back: the row said "Signing in…" for good, nothing could be cancelled, and
// the setup could not be left. Since 2026-12-31 there is one question on each screen, and an account comes first.

const load = async () => ({
  ...(await import('../src/renderer/first-launch/FirstLaunch.tsx')),
  ...(await import('../src/renderer/settings/GeneralPages.tsx')),
  ...(await import('../src/renderer/accounts/AccountsPage.tsx')),
})
let screens: Awaited<ReturnType<typeof load>>
beforeAll(async () => {
  fillSetup('win32')
  screens = await load()
}, 60_000)
afterAll(() => void vi.restoreAllMocks())
beforeEach(() => void stopTime())
afterEach(() => {
  closeAll()
  vi.useRealTimers()
})

const WHICH = 'Which account do you have?'
async function setup(begins: Begins = {}) {
  const engine = pretend(begins)
  return { engine, ...(await openSetup(engine, screens)) }
}

test('the screen says before the click what each account needs, and that one is enough', async () => {
  const { title, text, buttons } = await setup()
  expect(title()).toBe(WHICH)
  expect(text()).toContain('One is enough')
  expect(buttons().filter((words) => words?.startsWith('Continue'))).toEqual([
    'Continue with ClaudeNeeds a paid plan, like Pro or Max.Paid plan',
    'Continue with ChatGPTBest with a paid plan. A free one is limited.Free or paid',
    'Continue with GoogleA free personal account works. 18 or older, not in every country.Free',
  ])
  // Nothing goes past it without an account, and nothing is called "Skip".
  expect(buttons()).toEqual([...buttons().slice(0, 3), 'I have none of these'])
})

test('a sign-in that the browser refused is cancelled at once, and never keeps the user from another account', async () => {
  const { engine, press, title, text, buttons } = await setup()
  await press('Continue with Claude')
  expect(engine.signIns('claude')).toHaveLength(1)
  expect(title()).toBe('Connect Claude')
  expect(text()).toContain('Your browser is open. Sign in there.')
  expect(buttons()).toEqual(['2. Project', 'Open it again', 'It says no to my account', 'Cancel'])
  const [claude] = engine.accounts

  // Neither the sign-in nor its end has answered, like with a program that does not end: the screen is free all the same.
  await press('Cancel')
  expect(title()).toBe(WHICH)
  expect(text()).toContain('Cancelled. Nothing was changed.')
  expect(engine.asked('account.stopLogin')).toEqual([{ id: claude?.id }])
  // An account that nobody signed in to does not stay.
  expect(engine.accounts).toEqual([])

  await press('Continue with ChatGPT')
  expect(text()).not.toContain('Cancelled')
  await engine.signIns('codex')[0]?.comesBack()
  expect(title()).toBe('ChatGPT is connected')
  expect(engine.accounts).toMatchObject([{ family: 'codex' }])
})

test('what the browser says after Cancel is not taken, and is no problem that the user has to read either', async () => {
  for (const answer of ['comesBack', 'fails'] as const) {
    const { engine, press, title, alerts, close } = await setup()
    await press('Continue with Claude')
    const [signIn] = engine.signIns('claude')
    await press('Cancel')
    await (answer === 'fails' ? signIn?.fails('Claude said no') : signIn?.comesBack())
    expect(title(), answer).toBe(WHICH)
    expect(alerts()).toEqual([])
    close()
  }
})

test('who has an account that the browser says no to is shown the others, and what this one needs', async () => {
  const { engine, press, title, text, buttons } = await setup()
  await press('Continue with Claude')
  await press('It says no to my account')
  expect(title()).toBe('Take another account')
  expect(text()).toContain('Claude said no to this account. Needs a paid plan, like Pro or Max. Nothing was changed.')
  expect(engine.asked('account.stopLogin')).toHaveLength(1)
  expect(buttons().map((words) => words?.split(/Best|A free/)[0])).toEqual([
    ...['Continue with ChatGPT', 'Continue with Google', 'Back', 'Try Claude again'],
  ])
  await press('Continue with Google')
  await engine.signIns('antigravity')[0]?.comesBack()
  expect(title()).toBe('Google is connected')
  // What Vecdo calls it is said once, where it is another name than the one that they know.
  expect(text()).toContain('Plus plan. Vecdo calls it Antigravity')
})

test('a sign-in that fails says why, with a new try and the others, of which one is enough', async () => {
  const { engine, press, title, text, alerts, buttons } = await setup()
  await press('Continue with ChatGPT')
  await engine.signIns('codex')[0]?.fails('Codex could not sign in: the port is taken')
  expect(title()).toBe('ChatGPT is not connected')
  expect(alerts()).toEqual([
    'Codex could not sign in: the port is taken. Best with a paid plan. A free one is limited.Try again',
  ])
  expect(text()).toContain('One is enough.')
  expect(buttons().some((words) => words?.startsWith('Continue with ChatGPT'))).toBe(false)

  await press('Try again')
  expect(alerts()).toEqual([])
  expect(engine.signIns('codex')).toHaveLength(2)
  await engine.signIns('codex')[1]?.fails('Codex could not sign in: the port is taken')
  // Another one is taken in its place, and the first one says nothing any more.
  await press('Continue with Claude')
  await engine.signIns('claude')[0]?.comesBack()
  expect(title()).toBe('Claude is connected')
  expect(alerts()).toEqual([])
})

test('a sign-in that ends without anybody signed in, or with its engine, says so in the setup', async () => {
  const { engine, press, alerts } = await setup()
  await press('Continue with Claude')
  await engine.signIns('claude')[0]?.comesBack(null)
  expect(alerts()[0]).toContain('The sign-in ended, but Claude is not signed in yet. Try again.')
  await press('Try again')
  expect(alerts()).toEqual([])
  await engine.signIns('claude')[1]?.fails('The connection to the engine was closed')
  expect(alerts()[0]).toContain('The connection to the engine was lost, which ended the sign-in. Try again.')
})

test('"Open it again" asks for a new page of the same account, and what the old one says is no answer', async () => {
  const { engine, press, title, alerts } = await setup()
  await press('Continue with Claude')
  await press('Open it again')
  expect(engine.asked('account.stopLogin')).toHaveLength(1)
  expect(engine.signIns('claude')).toHaveLength(2)
  expect(engine.accounts).toHaveLength(1)
  await engine.signIns('claude')[0]?.fails('The sign-in was cancelled.')
  expect(title()).toBe('Connect Claude')
  expect(alerts()).toEqual([])
  await engine.signIns('claude')[1]?.comesBack()
  expect(title()).toBe('Claude is connected')
})

test('the second click of a double click neither cancels what the first one began nor begins it again', async () => {
  // Whatever button of the next screen comes under the pointer.
  for (const under of ['Open it again', 'It says no to my account', 'Cancel']) {
    const { engine, twice, button, title, close } = await setup()
    await twice('Continue with Claude', () => button(under))
    expect(title(), under).toBe('Connect Claude')
    expect(engine.signIns('claude')).toHaveLength(1)
    expect(engine.asked('account.stopLogin')).toEqual([])
    await twice('Cancel', () => button('Continue with Claude'))
    expect(title()).toBe(WHICH)
    expect(engine.signIns('claude')).toEqual([])
    close()
  }
})

test('where the browser does not come back to the agent, the setup asks for the code', async () => {
  const { engine, press, text, type, button } = await setup()
  engine.now.how = { by: 'browser', why: null }
  await press('Continue with Google')
  await pass(1_100)
  expect(text()).toContain('Does the browser show an error instead of coming back?')
  engine.now.how = { by: 'code', why: 'asked' }
  await press('Use a code instead')
  expect(engine.asked('account.signInByCode')).toEqual([{ id: engine.accounts[0]?.id }])
  await pass(1_100)
  expect(text()).toContain('Paste the code from your browser here.')
  expect(text()).toContain('copy it and paste it here')
  // Only what helps now.
  expect(text()).not.toContain('Your browser is open')
  expect(button('Continue')?.disabled).toBe(true)
  await type('Code of the sign-in page', 'pretend-1234')
  await press('Continue')
  expect(engine.asked('account.signInCode')).toEqual([{ id: engine.accounts[0]?.id, code: 'pretend-1234' }])
  expect(document.querySelector<HTMLInputElement>('input')?.value).toBe('')
})

test('Enter in the field of the code gives it too, once, and nothing without one', async () => {
  const { engine, press, type, key } = await setup()
  engine.now.how = { by: 'code', why: 'unreachable' }
  await press('Continue with Google')
  await pass(1_100)
  document.querySelector<HTMLInputElement>('input')?.focus()
  await key('Enter')
  expect(engine.asked('account.signInCode')).toEqual([])
  await type('Code of the sign-in page', 'pretend-5678')
  await key('Enter')
  await key('Enter')
  expect(engine.asked('account.signInCode')).toEqual([{ id: engine.accounts[0]?.id, code: 'pretend-5678' }])
})

test('an account that waits stands in one line at the other questions, with the way back to it', async () => {
  const { engine, press, title, text, buttons } = await setup({ signedIn: { codex: 'Plus' } })
  await press('Claude')
  await press('2. Project')
  expect(title()).toBe('How do you want to start?')
  expect(text()).toContain('Your browser is open. Sign in to Claude there')
  await press('It shows something else')
  expect(title()).toBe('Connect Claude')
  await press('2. Project')
  engine.now.how = { by: 'code', why: 'unreachable' }
  await pass(1_100)
  expect(text()).toContain('Claude asks for a code.')
  await press('Show the code')
  expect(text()).toContain('This computer does not let the browser come back to the agent by itself.')
  await press('2. Project')
  await press('Cancel')
  expect(text()).not.toContain('Claude asks for a code')
  // With another one there is nothing to say any more.
  expect(buttons()).not.toContain('Connect an account')
})

test('a sign-in that fails after the setup was left says why in Accounts', async () => {
  const { engine, press, tick, done, close } = await setup({ signedIn: { codex: 'Plus' } })
  await press('Claude')
  await press('2. Project')
  await press('Just a folder')
  await press('Use my-first-project')
  await tick('Ask me first')
  await press('Start')
  expect(done).toHaveBeenCalledOnce()
  close()
  await engine.signIns('claude')[0]?.fails('This account has no plan for Claude Code.')

  const data = { accounts: engine.accounts, chats: [], settings: undefined } as unknown as EngineData
  const page = { state: { client: engine.client } as EngineState, data, adding: false, onAdding: () => {} }
  const { alerts } = await open(() => createElement(screens.AccountsPage, page))
  expect(alerts()).toEqual(['This account has no plan for Claude Code.'])
})

test('opened again after it was closed in a sign-in, the setup goes on with the same account', async () => {
  const left = accountOf('left', 'claude', { label: 'Claude' })
  const { engine, press, title } = await setup({ accounts: [left] })
  expect(title()).toBe(WHICH)
  await press('Continue with Claude')
  expect(engine.asked('account.login')).toEqual([{ id: 'left' }])
  expect(engine.accounts).toHaveLength(1)
  await engine.signIns('claude')[0]?.comesBack()
  expect(title()).toBe('Claude is connected')
})

test('who is signed in to a CLI already presses nothing for it, and may leave it out', async () => {
  const { engine, title, text, tick, isTicked, button, press } = await setup({ signedIn: { claude: 'Max' } })
  expect(title()).toBe('Claude is connected')
  expect(text()).toContain('Max plan')
  expect(engine.asked('account.add')).toEqual([])
  expect(isTicked('Claude')).toBe(true)
  await tick('Claude')
  expect(button('Go on')?.disabled).toBe(true)
  // Another one is offered below it, and nothing twice.
  await press('ChatGPT')
  await engine.signIns('codex')[0]?.comesBack()
  expect(title()).toBe('Your accounts are connected')
  expect(button('Go on')?.disabled).toBe(false)
})

test('who has none of these is told the quickest way, and may look around, after which the setup comes again', async () => {
  const { engine, press, title, text, buttons, look, done } = await setup()
  await press('I have none of these')
  expect(title()).toBe('No account yet?')
  expect(text()).toContain('The quickest without paying is a Google account.')
  expect(buttons().filter((words) => /^(?:Continue|Use)/.test(words ?? ''))).toHaveLength(2)
  await press('Look around without one')
  expect(look).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
  // Nothing says that it is over.
  expect(engine.asked('settings.set')).toEqual([])
  expect(localStorage.getItem('vecdo.setup')).not.toBeNull()
  await press('Back')
  expect(title()).toBe(WHICH)
})

test('the setup is there after a moment also when the agents or the projects do not answer', async () => {
  const engine = pretend({ signedIn: { claude: 'Max' }, found: [foundOf('shop', 1)] })
  for (const method of ['agent.list', 'import.scan']) engine.never.add(method)
  const { title, text, press } = await openSetup(engine, screens)
  expect(title()).toBeNull()
  expect(text()).toContain('Vecdo looks at what is on this computer already')
  await pass(15_000)
  expect(title()).toBe(WHICH)
  await press('I have none of these')
  expect(title()).toBe('No account yet?')
})

test('a check of an account that hangs does not keep Start waiting', async () => {
  const { engine, press, tick, done } = await setup({ signedIn: { claude: 'Max' } })
  engine.never.add('account.check')
  await press('Go on')
  await press('Just a folder')
  await press('Use my-first-project')
  await tick('Ask me first')
  await press('Start')
  expect(engine.asked('settings.set')).toMatchObject([{ cliSetupDone: true }])
  expect(done).not.toHaveBeenCalled()
  await pass(5_000)
  expect(done).toHaveBeenCalledOnce()
})

test('when looking for the agents works again, the setup no longer says why it did not', async () => {
  const engine = pretend()
  engine.fails.set('agent.list', new Error('The disk did not answer'))
  const { title, text, press, alerts } = await openSetup(engine, screens)
  expect(title()).toBe(WHICH)
  expect(alerts()[0]).toContain('The disk did not answer')
  engine.fails.clear()
  await press('Look again')
  expect(title()).toBe(WHICH)
  expect(text()).not.toContain('The disk did not answer')
})

test('a ready update shows in the setup too, and asks before it cuts off a sign-in', async () => {
  const { press, text, button } = await setup()
  expect(text()).not.toContain('is ready')
  await act(async () => app.tell(READY))
  expect(text()).toContain('Vecdo 0.1.7 is ready')
  await press('Restart')
  expect(app.restarts).toEqual(['ask'])

  await press('Continue with Claude')
  await press('Restart')
  expect(app.restarts).toEqual(['ask'])
  expect(text()).toContain('A sign-in still waits for your browser')
  expect(button('Restart now')).toBeDefined()
  await press('Restart now')
  // Tasks that run are asked about after that, as always.
  expect(app.restarts).toEqual(['ask', 'ask'])
})

test('Settings asks too before a restart that cuts off a sign-in or an install, which went on after the setup', async () => {
  const { engine, press, close } = await setup({ signedIn: { codex: 'Plus' } })
  await press('Claude')
  engine.now.installing.push({ what: 'codex', update: false })
  close() // the user started
  const settings = { goOnAfterRestart: true, reviewer: null } as unknown as Settings
  const page = { state: { client: engine.client } as EngineState, settings, accounts: [] as Account[] }
  const general = await open(() => createElement(screens.GeneralPage, page))
  await act(async () => app.tell(READY))
  await general.press('Restart')
  expect(app.restarts).toEqual([])
  expect(general.text()).toContain('A sign-in still waits for your browser')
  expect(general.text()).toContain('Codex is still being installed')
})

test('a restart asks before it cuts off an update of an agent too, also of one that Vecdo began by itself', async () => {
  const { engine, press, text, button } = await setup()
  await act(async () => app.tell(READY))
  // It began after the screen was drawn, and nobody told this window of it.
  engine.now.installing.push({ what: 'codex', update: true })
  await press('Restart')
  expect(app.restarts).toEqual([])
  expect(text()).toContain('Codex is still being updated. Restarting now stops that')
  await press('Not now')
  expect(button('Restart now')).toBeUndefined()
  expect(app.restarts).toEqual([])
  await press('Restart')
  await press('When it is done')
  expect(app.restarts).toEqual(['idle'])
  await press('Restart')
  await press('Restart now')
  // Tasks that run are asked about after that, as always.
  expect(app.restarts).toEqual(['idle', 'ask'])

  engine.now.installing.length = 0
  await press('Restart')
  expect(button('Restart now')).toBeUndefined()
  expect(app.restarts).toEqual(['idle', 'ask', 'ask'])
})

test('an engine that does not answer keeps nobody from a restart', async () => {
  const { engine, press } = await setup()
  await act(async () => app.tell(READY))
  engine.fails.set('engine.status', new Error('The connection to the engine was closed'))
  await press('Restart')
  expect(app.restarts).toEqual(['ask'])
})

test('an account that another window or the terminal connected is there when the user comes back', async () => {
  const { engine, title } = await setup()
  engine.accounts.push(accountOf('elsewhere', 'claude', { label: 'Work', info: PLUS }))
  expect(title()).toBe(WHICH)
  await act(async () => void window.dispatchEvent(new Event('focus')))
  expect(title()).toBe('Claude is connected')
})
