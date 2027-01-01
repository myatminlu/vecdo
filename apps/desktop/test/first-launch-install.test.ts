// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { app, type Begins, closeAll, fillSetup, openSetup, pass, pretend, stopTime } from './setup-window.ts'

// What the setup installs on Windows, where Vecdo runs the installers of the agents itself: only the agent of the account
// that the user pressed, and git, which comes by itself there. A tester clicked Install of Claude Code and then of Codex
// (2026-12-12), and the row of the first one showed Install again while its install still ran.

let screens: typeof import('../src/renderer/first-launch/FirstLaunch.tsx')
beforeAll(async () => {
  fillSetup('win32')
  screens = await import('../src/renderer/first-launch/FirstLaunch.tsx')
}, 60_000)
afterAll(() => void vi.restoreAllMocks())
beforeEach(() => void stopTime())
afterEach(() => {
  closeAll()
  vi.useRealTimers()
})

const ALL: Begins['missing'] = ['claude', 'codex', 'antigravity']
const ANTIVIRUS =
  'The antivirus of this computer may have stopped it. You can install Codex yourself: run  irm https://chatgpt.com/codex/install.ps1 | iex  in PowerShell.'
async function setup(begins: Begins = {}) {
  const engine = pretend(begins)
  return { engine, ...(await openSetup(engine, screens)) }
}

test('nothing is installed before a press, and then only the agent of that account', async () => {
  const { engine, press, title, text, buttons } = await setup({ missing: ALL })
  expect(engine.installed()).toEqual([])
  await press('Continue with ChatGPT')
  expect(engine.installed()).toEqual(['codex'])
  expect(title()).toBe('Connect ChatGPT')
  // What it does, that nobody has to wait for it, and what comes after it.
  expect(text()).toContain('Vecdo is installing what ChatGPT needs')
  expect(text()).toContain('Your browser opens by itself after that')
  expect(buttons()).toEqual(['2. Project', 'Cancel', 'Go on meanwhile'])
  expect(engine.signIns('codex')).toEqual([])

  await engine.ends('codex')
  expect(engine.signIns('codex')).toHaveLength(1)
  expect(text()).toContain('Your browser is open. Sign in there.')
  await engine.signIns('codex')[0]?.comesBack()
  expect(title()).toBe('ChatGPT is connected')
  expect(engine.installed()).toEqual(['codex'])
})

test('nobody waits for an install: they answer the other questions, and Start waits for the account alone', async () => {
  const { engine, press, tick, title, text, button, done } = await setup({ missing: ALL })
  await press('Continue with Claude')
  await press('Go on meanwhile')
  expect(title()).toBe('How do you want to start?')
  expect(text()).toContain('Installing what Claude needs')
  await press('Just a folder')
  await press('Use my-first-project')
  await tick('Ask me first')
  expect(button('Waiting for Claude…')?.disabled).toBe(true)

  await engine.ends('claude')
  expect(text()).toContain('Your browser is open. Sign in to Claude there')
  await engine.signIns('claude')[0]?.comesBack()
  expect(text()).not.toContain('Your browser is open')
  await press('Start')
  expect(done).toHaveBeenCalledOnce()
})

test('an install is cancelled with one press, which is no failure, and begins again with the next one', async () => {
  const { engine, press, title, text, alerts } = await setup({ missing: ALL })
  await press('Continue with ChatGPT')
  await press('Cancel')
  // Its installer ends too, and the screen is free at once.
  expect(engine.asked('agent.cancelUpdate')).toEqual([{ what: 'codex' }])
  expect(title()).toBe('Which account do you have?')
  await engine.ends('codex', { ok: false, cancelled: true, output: 'The installation of Codex was cancelled.' })
  expect(alerts()).toEqual([])
  expect(text()).not.toContain('was cancelled')
  await press('Continue with ChatGPT')
  expect(engine.installed()).toEqual(['codex', 'codex'])
})

test('an install that fails says why and what helps, with a new try, the page of its maker and the other accounts', async () => {
  const { engine, press, title, text, alerts, buttons } = await setup({ missing: ALL })
  await press('Continue with ChatGPT')
  await engine.ends('codex', { ok: false, output: 'Downloading Codex\nChecksum verification failed', help: ANTIVIRUS })
  expect(title()).toBe('ChatGPT is not connected')
  expect(alerts()[0]).toContain(`Codex did not install. Checksum verification failed. ${ANTIVIRUS}`)
  // The account is not what was wrong, so nothing is said of its plan.
  expect(alerts()[0]).not.toContain('paid plan')
  await press('Installation help')
  expect(app.opened).toHaveLength(1)
  expect(buttons().filter((words) => words?.startsWith('Continue'))).toHaveLength(2)

  // Another one is not held up by it, and says nothing of it any more.
  await press('Try again')
  expect(engine.installed()).toEqual(['codex', 'codex'])
  await press('Go on meanwhile')
  await engine.ends('codex', { ok: false, output: 'Checksum verification failed' })
  expect(title()).toBe('How do you want to start?')
  expect(text()).toContain('ChatGPT is not connected.')
  await press('See why')
  await press('Continue with Google')
  expect(engine.installed()).toEqual(['codex', 'codex', 'antigravity'])
  expect(alerts()).toEqual([])
})

test('a Windows without git gets it with the first press that needs it, nobody waits, and a failure is tried again', async () => {
  const { engine, press, tick, title, text, button, done } = await setup({ git: false, signedIn: { claude: 'Max' } })
  await press('Go on')
  expect(engine.installed()).toEqual([])
  await press('Just a folder')
  expect(engine.installed()).toEqual(['git'])
  // Nobody is asked, and no page is in the way.
  expect(title()).toBe('Which folder?')
  expect(text()).toContain('Installing git, which every project needs')
  await press('Use my-first-project')

  const help = 'Or install Git for Windows yourself, from https://git-scm.com/downloads/win.'
  const output = 'Vecdo could not download Git: this computer does not reach github.com.'
  await engine.ends('git', { ok: false, output, help })
  await pass(1_100)
  expect(text()).toContain(`Git could not be installed. ${output} ${help}`)
  // The first task waits for it by itself, so the setup does not.
  await tick('Ask me first')
  expect(button('Start')?.disabled).toBe(false)

  await press('Try again')
  expect(engine.installed()).toEqual(['git', 'git'])
  await engine.ends('git')
  await pass(1_100)
  expect(text()).not.toContain('could not be installed')
  await press('Start')
  expect(done).toHaveBeenCalledOnce()
})

test('another account gets a folder of its own, but where its agent has none on this computer yet', async () => {
  const { engine, press, title, text } = await setup({ signedIn: { claude: 'Max' } })
  const added = (family: string) => engine.asked('account.add').filter((account) => account.family === family)
  // The sign-in of Claude Code is ticked already, and becomes an account with Start.
  await press('Another account, or an API key')
  await press('Connect account')
  expect(added('claude')).toHaveLength(1)
  expect(added('claude')[0]).not.toHaveProperty('home', null)
  await engine.signIns('claude')[0]?.comesBack()

  await press('Another account, or an API key')
  await press('Codex')
  await press('Connect account')
  expect(added('codex')).toMatchObject([{ home: null }])
  await engine.signIns('codex')[0]?.comesBack()
  expect(title()).toBe('Your accounts are connected')
  expect(text()).toContain('ChatGPT')
})
