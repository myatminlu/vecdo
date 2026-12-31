// @vitest-environment jsdom
import { FULL_PERMISSION_RISK, STILL_GUARDED } from '@vecdo/protocol'
import { afterAll, afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import {
  accountOf,
  app,
  type Begins,
  closeAll,
  fillSetup,
  foundOf,
  lookedOf,
  openSetup,
  PLUS,
  pass,
  pretend,
  stopTime,
} from './setup-window.ts'

// The way through the setup on a Mac, from the first screen to the message box, as the owner chose it on 2026-12-31: one
// question on each screen. No git, no GitHub, no folder of their own and no sign-in that ends holds anybody up, nothing
// is installed or made before the press that says so, and nobody has full permission who did not choose it.

let screens: typeof import('../src/renderer/first-launch/FirstLaunch.tsx')
beforeAll(async () => {
  fillSetup('darwin')
  screens = await import('../src/renderer/first-launch/FirstLaunch.tsx')
}, 60_000)
afterAll(() => void vi.restoreAllMocks())
beforeEach(() => void stopTime())
afterEach(() => {
  closeAll()
  vi.useRealTimers()
})

const HOW_MUCH = 'How much may Claude do by itself?'
const askBefore = { push: true, publish: true, branch: false }
async function setup(begins: Begins = {}) {
  const engine = pretend(begins)
  return { engine, ...(await openSetup(engine, screens)) }
}
type SetUp = Awaited<ReturnType<typeof setup>>

/** To the last question, with the new folder that the setup proposes. */
async function toPermission({ press }: Pick<SetUp, 'press'>) {
  await press('Go on')
  await press('Just a folder')
  await press('Use my-first-project')
}
const signedIn = { claude: 'Max' }

test('a newcomer comes to the message box with one press on each screen, and nothing is made before Start', async () => {
  const { engine, press, tick, title, text, done } = await setup()
  expect(title()).toBe('Which account do you have?')
  await press('Continue with Claude')
  await engine.signIns('claude')[0]?.comesBack()
  await press('Go on')
  expect(title()).toBe('How do you want to start?')
  await press('Just a folder')
  expect(title()).toBe('Which folder?')
  await press('Use my-first-project')
  expect(title()).toBe(HOW_MUCH)
  // What they chose stands above, and can be opened again.
  expect(text()).toContain('2. Projectmy-first-project')
  expect(engine.asked('project.add')).toEqual([])
  expect(engine.asked('settings.set')).toEqual([])

  await tick('Ask me first')
  await press('Start')
  expect(engine.asked('project.add')).toMatchObject([{ path: '/Users/me/Projects/my-first-project', create: true }])
  expect(engine.asked('settings.set')).toEqual([{ askBefore, fullPermission: false, cliSetupDone: true }])
  expect(done).toHaveBeenCalledOnce()
  // It is over for this app too: nothing of it is kept.
  expect(localStorage.getItem('vecdo.setup')).toBeNull()
  // The message box has this folder then, and examples of what to write.
  expect(localStorage.getItem('vecdo.first-words')).not.toBeNull()
  expect(engine.installed()).toEqual([])
})

test('nobody has full permission who did not choose it, and its risk is read before Start', async () => {
  const { engine, press, tick, isTicked, text, button, done } = await setup({ signedIn })
  await toPermission({ press })
  expect(isTicked('Full permission')).toBe(false)
  expect(isTicked('Ask me first')).toBe(false)
  expect(text()).toContain('Recommended')
  expect(button('Start')).toBeUndefined()
  expect(button('Choose one of the two')?.disabled).toBe(true)

  await tick('Full permission')
  for (const words of [FULL_PERMISSION_RISK.lead, FULL_PERMISSION_RISK.text, STILL_GUARDED])
    expect(text()).toContain(words)
  expect(text()).not.toContain('Deletes files or data')
  // The other one tells what is still asked, and nothing of a risk that they do not take.
  await tick('Ask me first')
  expect(text()).toContain('Deletes files or data')
  expect(text()).not.toContain(FULL_PERMISSION_RISK.lead)
  expect(engine.asked('settings.set')).toEqual([])

  await tick('Full permission')
  await press('Start')
  expect(engine.asked('settings.set')).toEqual([
    { askBefore, fullPermission: true, answerAfter: 15, cliSetupDone: true },
  ])
  expect(done).toHaveBeenCalledOnce()
})

test('what the chosen one means comes into sight with the press, also where it would stand under the buttons', async () => {
  const seen: string[] = []
  const { scrollIntoView } = Element.prototype
  Element.prototype.scrollIntoView = function () {
    seen.push(this.textContent ?? '')
  }
  onTestFinished(() => {
    Element.prototype.scrollIntoView = scrollIntoView
  })
  const { press, tick } = await setup({ signedIn })
  await toPermission({ press })
  expect(seen).toEqual([])
  await tick('Full permission')
  expect(seen).toEqual([expect.stringContaining(FULL_PERMISSION_RISK.text)])
  await tick('Ask me first')
  expect(seen).toEqual([expect.anything(), expect.stringContaining('Deletes files or data')])
})

test('what was said of it before counts, and an engine that does not know it asks as it always did', async () => {
  for (const [fullPermission, name] of [
    [true, 'Full permission'],
    [false, 'Ask me first'],
  ] as const) {
    const { press, isTicked, button, close } = await setup({ signedIn, settings: { fullPermission } })
    await toPermission({ press })
    expect(isTicked(name)).toBe(true)
    expect(button('Start')?.disabled).toBe(false)
    close()
    localStorage.clear()
  }
  const { engine, press, text } = await setup({ signedIn, settings: { fullPermission: undefined } })
  await toPermission({ press })
  expect(text()).not.toContain('Full permission')
  expect(text()).toContain('Deletes files or data')
  await press('Start')
  expect(engine.asked('settings.set')).toEqual([{ askBefore, cliSetupDone: true }])
})

test('a Mac without git holds nobody up: git comes only with their press, and they go on without it too', async () => {
  const { engine, press, tick, title, text, done } = await setup({ signedIn, git: false })
  await press('Go on')
  await press('Just a folder')
  expect(title()).toBe('First, install git')
  // What it is, where it comes from and how large it is, before the press.
  expect(text()).toContain('Vecdo gets the git of GitHub Desktop.')
  expect(text()).toContain('48 MB')
  expect(engine.installed()).toEqual([])

  await press('Go on without it')
  expect(title()).toBe('Which folder?')
  await press('Use my-first-project')
  // The first task needs it, so this says it once more, and still holds nobody up.
  expect(text()).toContain('Every project needs git, and it is not on this Mac yet.')
  await tick('Ask me first')
  await press('Start')
  expect(done).toHaveBeenCalledOnce()
  expect(engine.installed()).toEqual([])
})

test('git that comes, and git that did not come, let them go on as well, also who wanted their code of GitHub', async () => {
  const { engine, press, title, text, alerts } = await setup({ signedIn, git: false })
  await press('Go on')
  await press('With git')
  await press('Install git')
  expect(engine.installed()).toEqual(['git'])
  expect(title()).toBe('Installing git')
  await engine.ends('git', { ok: false, output: 'This computer does not reach github.com.' })
  await pass(1_100)
  expect(title()).toBe('Git could not be installed')
  expect(alerts()).toEqual(['This computer does not reach github.com.'])
  // Not to the projects on GitHub, for which it is needed, but to what works without it.
  await press('Go on without it')
  expect(title()).toBe('Which folder?')
  expect(text()).toContain('Git could not be installed.')
  await press('Back')
  await press('Back')
  expect(title()).toBe('Claude is connected')
  await press('Go on')
  await press('Just a folder')
  await press('Try again')
  await press('Go on meanwhile')
  expect(title()).toBe('Which folder?')
  await engine.ends('git')
  await pass(1_100)
  expect(text()).not.toContain('git, which every project needs')
})

test('once git is there, the page that asked for it goes on by itself', async () => {
  const { engine, press, title } = await setup({ signedIn, git: false })
  await press('Go on')
  await press('With git')
  await press('Install git')
  await engine.ends('git')
  await pass(1_100)
  expect(title()).toBe('Which project?')
})

test('GitHub is connected only after they read what it lets an agent do, is cancelled, and is never needed', async () => {
  const { engine, press, title, text, button } = await setup({ signedIn })
  await press('Go on')
  await press('With git')
  expect(title()).toBe('Which project?')
  await press('Connect GitHub')
  expect(title()).toBe('Connect GitHub')
  expect(text()).toContain('It can then also read your private projects there.')
  expect(text()).toContain('Vecdo never sees your password.')
  expect(engine.asked('github.connect')).toEqual([])

  await press('Connect GitHub')
  expect(engine.asked('github.connect')).toHaveLength(1)
  engine.github.waits('ABCD-1234')
  await pass(1_100)
  expect(title()).toBe('Paste this code in your browser')
  expect(text()).toContain('ABCD-1234')
  await press('Cancel')
  expect(engine.asked('github.stop')).toHaveLength(1)
  expect(title()).toBe('Connect GitHub')
  expect(text()).toContain('Cancelled. Nothing was changed.')

  // While it waits they start with a folder instead.
  await press('Connect GitHub')
  engine.github.waits('EFGH-5678')
  await pass(1_100)
  await press('Start with a folder instead')
  expect(title()).toBe('Which folder?')
  await press('Use my-first-project')
  expect(title()).toBe(HOW_MUCH)
  expect(button('Choose one of the two')).toBeDefined()
})

test('their projects on GitHub are searched, and the one that they take is only cloned with Start', async () => {
  const repos = ['me/shop', 'me/notes', 'club/site'].map((name, n) => ({
    ...{ name, private: n === 1, pushedAt: Date.now() - n * 1_000, url: `https://github.com/${name}.git` },
    description: null,
  }))
  const { engine, press, tick, title, text, type, button, done } = await setup({ signedIn, github: 'me', repos })
  await press('Go on')
  expect(text()).toContain('GitHub is connected, as me.')
  await press('With git')
  expect(button('Use shop')).toBeDefined()
  await type('Search your projects, or paste an address', 'note')
  expect(text()).toContain('GitHub, private')
  await press('Use notes')
  expect(title()).toBe(HOW_MUCH)
  expect(engine.asked('project.clone')).toEqual([])
  await tick('Ask me first')
  await press('Start')
  expect(done).toHaveBeenCalledOnce()
  expect(engine.asked('project.clone')).toMatchObject([
    { url: 'https://github.com/me/notes.git', path: '/Users/me/Projects/notes', create: true },
  ])
})

test('closed half way, the setup goes on where it was, with all that was said, and makes everything once', async () => {
  const first = await setup()
  await first.press('Continue with Claude')
  await first.engine.signIns('claude')[0]?.comesBack()
  await toPermission(first)
  await first.tick('Ask me first')
  first.close()
  expect(first.engine.asked('project.add')).toEqual([])

  const accounts = [accountOf('mine', 'claude', { label: 'Claude', info: PLUS, email: 'ayeaye@example.com' })]
  const { engine, press, title, text, isTicked, done } = await setup({ accounts })
  expect(title()).toBe(HOW_MUCH)
  expect(text()).toContain('You closed Vecdo half way. Everything is as you left it.')
  expect(text()).toContain('2. Projectmy-first-project')
  expect(isTicked('Ask me first')).toBe(true)
  await press('Start')
  expect(engine.asked('project.add')).toMatchObject([{ path: '/Users/me/Projects/my-first-project' }])
  expect(engine.asked('account.add')).toEqual([])
  expect(done).toHaveBeenCalledOnce()
})

test('closed while an account was being connected, it asks for that again and keeps the rest', async () => {
  const first = await setup()
  await first.press('Continue with Claude')
  await first.press('2. Project')
  await first.press('Just a folder')
  await first.press('Use my-first-project')
  first.close()

  const { engine, press, title, text } = await setup()
  expect(title()).toBe('Which account do you have?')
  expect(text()).toContain('Connect your account again. The rest is as you left it.')
  await press('Continue with Claude')
  await engine.signIns('claude')[0]?.comesBack()
  // Straight to what was not answered yet.
  await press('Go on')
  expect(title()).toBe(HOW_MUCH)
  expect(text()).toContain('2. Projectmy-first-project')
})

test('who has projects and agents already has all of it on one screen, and only says how much they may do', async () => {
  const found = ['shop', 'notes', 'club', 'old'].map((name, n) => foundOf(name, 1 + n * 40))
  const { engine, tick, press, title, text, button, done } = await setup({
    signedIn: { claude: 'Max', codex: 'Plus' },
    found,
  })
  expect(title()).toBe('Everything is here already')
  expect(text()).toContain('of 4 projects')
  expect(button('Choose one of the two')?.disabled).toBe(true)
  await tick('Full permission')
  expect(text()).toContain(FULL_PERMISSION_RISK.lead)
  await press('Start')
  expect(done).toHaveBeenCalledOnce()
  expect(engine.asked('account.add').map(({ family }) => family)).toEqual(['claude', 'codex'])
  // The one used last is the one that the next conversation is about.
  expect(engine.asked('project.add').at(-1)).toMatchObject({ path: '/Users/me/Code/shop' })
  expect(localStorage.getItem('vecdo.place')).toContain(String(engine.asked('project.add').at(-1)?.id))
})

test('Downloads gives no warning but the folders in it, with the likely one chosen, and a home folder is not taken', async () => {
  const inside = (parent: string, name: string, more: object = {}) => ({
    ...{ name, path: `${parent}/${name}`, git: false, hasCode: false, changedAt: Date.now() },
    ...more,
  })
  const downloads = '/Users/me/Downloads'
  const folders = [
    lookedOf(downloads, {
      ...{ holds: 'many' as const },
      folders: [inside(downloads, 'website', { hasCode: true }), inside(downloads, 'photos')],
    }),
    lookedOf(`${downloads}/website`, { hasCode: true }),
    lookedOf('/Users/me', { holds: 'all', folders: [inside('/Users/me', 'website')] }),
  ]
  const { press, title, text, alerts, isTicked } = await setup({ signedIn, folders })
  await press('Go on')
  await press('Just a folder')
  app.folder = downloads
  await press('A folder that I have')
  expect(title()).toBe('Which folder in Downloads?')
  expect(alerts()).toEqual([])
  expect(isTicked('website')).toBe(true)
  expect(text()).toContain('All of Downloads')
  await press('Use website')
  expect(title()).toBe(HOW_MUCH)

  await press('2. Project')
  await press('Back')
  app.folder = '/Users/me'
  await press('A folder that I have')
  expect(title()).toBe('Which folder should it be?')
  expect(text()).not.toContain('All of me')
})
