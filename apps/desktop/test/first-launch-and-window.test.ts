// @vitest-environment jsdom
import { EngineClient } from '@vecdo/client'
import { type Account, BOT_DEFAULTS, FULL_ACCESS_DEFAULTS, type Settings } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { closeSetUp } from '../src/renderer/bot/setting-up.ts'
import { SET_UP } from '../src/renderer/bot/setup.ts'
import { botOf, botTask, engineOf, fillPage, type PlayedEngine, reads, SETTINGS, settle } from './chat-window.ts'
import { accountOf, type Begins, PLUS, pretend } from './setup-window.ts'

// The first launch and the window after it, as the app shows them. How much agents may do is asked in the first launch, in
// Settings › When to ask, and told by the notice of an update, and Vecdo Bot has a setup of its own: never two of them at
// once, none asks what another one asked already, and who had Vecdo before never comes into the first launch.

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/App.tsx')
}, 60_000)
afterEach(() => {
  closeSetUp()
  localStorage.clear()
})

type Params = Record<string, unknown>
/** What the setup asks the engine for, which `pretend` plays. */
const OF_THE_SETUP = [
  ...['agent.list', 'import.scan', 'engine.status', 'account.list', 'account.add', 'account.check', 'account.login'],
  ...['account.signInState', 'git.find', 'github.state', 'folder.look', 'project.list', 'project.add'],
]

/** An engine of a computer without any task, which keeps what is set, with a Vecdo Bot that is off. */
function computer(begins: Begins = {}) {
  const setup = pretend(begins)
  let settings = {
    ...{ ...SETTINGS, cliSetupDone: false, fullPermission: null, fullAccess: FULL_ACCESS_DEFAULTS },
    vecdoBot: BOT_DEFAULTS,
    ...begins.settings,
  } as unknown as Settings
  const off = { on: false, projectId: null, workspaceId: null, chatId: null, worksOn: null }
  const engine: PlayedEngine = engineOf({
    tasks: [],
    answers: {
      ...Object.fromEntries(
        OF_THE_SETUP.map((method) => [
          method,
          (params: Params) => setup.client.request(method as never, params as never),
        ]),
      ),
      'settings.get': () => settings,
      'settings.set': (more) => {
        settings = { ...settings, ...more }
        engine.tells({ kind: 'settings', settings })
        return settings
      },
      'bot.get': () => ({ ...botOf(botTask()), ...off }),
    },
  })
  return { ...engine, settings: () => settings, signIns: setup.signIns }
}

/** The app over this engine, from its start, and what a user sees and does in it. */
async function opened({ client }: Pick<PlayedEngine, 'client'>) {
  const { App } = await import('../src/renderer/App.tsx')
  const connect = vi.spyOn(EngineClient, 'connect').mockImplementation(async () => client)
  location.hash = '#engine=ws://127.0.0.1:1&token=made-up'
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  onTestFinished(() => {
    act(() => root.unmount())
    holder.remove()
    connect.mockRestore()
    location.hash = ''
  })
  await act(async () => root.render(createElement(App)))
  await settle()

  const buttons = () => [...document.querySelectorAll('button')]
  const button = (name: string) =>
    buttons().find((one) => [one.textContent, one.getAttribute('aria-label')].includes(name)) ??
    buttons().find((one) => one.textContent?.startsWith(name))
  const rows = () => [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
  const nameOf = (row: HTMLInputElement) => row.closest('label')?.querySelector('span > span')?.textContent
  const click = async (one: HTMLElement | undefined, name: string) => {
    if (!one) throw new Error(`There is no "${name}", but ${JSON.stringify(buttons().map((each) => each.textContent))}`)
    reads()
    await act(async () => one.click())
    await settle()
  }
  return {
    title: () => holder.querySelector('h1')?.textContent ?? null,
    text: () => document.body.textContent ?? '',
    isFirstLaunch: () => holder.querySelector('[aria-label="Setup"]') !== null,
    /** What stands over all else and waits for an answer. */
    over: () =>
      [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].map((one) =>
        one.getAttribute('aria-label'),
      ),
    /** The ways that can be chosen for how much agents do, and the one that is. */
    ways: () => ({
      all: rows().map(nameOf),
      chosen: rows()
        .filter(({ checked }) => checked)
        .map(nameOf),
    }),
    press: (name: string) => click(button(name), name),
    tick: (name: string) =>
      click(
        rows().find((row) => nameOf(row) === name),
        name,
      ),
  }
}

const HOW_MUCH = 'How much may Claude do by itself?'
/** The parts of the window that ask something by themselves once it is there. */
const begun = ({ asked }: Pick<PlayedEngine, 'asked'>) => asked.filter(({ method }) => method.startsWith('permission.'))

test.each(['Ask me first', 'Full permission'])(
  'who says "%s" in the first launch is asked it there alone, and finds it again in Settings beside Full access',
  async (way) => {
    const engine = computer({ signedIn: { claude: 'Max' } })
    const { title, isFirstLaunch, over, ways, press, tick } = await opened(engine)
    for (const [at, next] of [
      ['Claude is connected', 'Go on'],
      ['How do you want to start?', 'Just a folder'],
      ['Which folder?', 'Use my-first-project'],
    ] as const) {
      expect([title(), isFirstLaunch(), over(), ways().all]).toEqual([at, true, [], []])
      await press(next)
    }
    // No word of the third level here, which says itself what it is and has its own risk to tell.
    expect([title(), over()]).toEqual([HOW_MUCH, []])
    expect(ways()).toEqual({ all: ['Ask me first', 'Full permission'], chosen: [] })
    await tick(way)
    await press('Start')

    // Then the window is there. Nothing of an update is told to who has just said it, and the bot is only offered.
    expect([isFirstLaunch(), over(), begun(engine)]).toEqual([false, [], []])
    expect(engine.settings()).toMatchObject({ cliSetupDone: true, fullPermission: way === 'Full permission' })
    await press(SET_UP)
    expect(over()).toEqual([SET_UP])
    await press('Close')
    expect(over()).toEqual([])

    await press('Settings')
    await press('When to ask')
    expect(ways()).toEqual({ all: ['Ask me first', 'Full permission', 'Full access'], chosen: [way] })
    expect(over()).toEqual([])
  },
)

test('who looks around before the first launch is over is asked nothing there, and comes back into it', async () => {
  const engine = computer()
  const { title, text, isFirstLaunch, over, press } = await opened(engine)
  expect(title()).toBe('Which account do you have?')
  await press('I have none of these')
  await press('Look around without one')
  expect([isFirstLaunch(), over()]).toEqual([false, []])
  expect(text()).toContain('Connect an account to start')
  // Neither full permission nor the notice of it before they said how it shall be.
  expect([begun(engine), engine.settings().fullPermission]).toEqual([[], null])
  await press(SET_UP)
  expect(over()).toEqual([SET_UP])
  await press('Close')
  await press('Connect an account')
  expect([isFirstLaunch(), over(), begun(engine)]).toEqual([true, [], []])
  expect(engine.settings().cliSetupDone).toBe(false)
})

const mine = (more: Partial<Account>) => [accountOf('mine', 'claude', more)]
test.each<[string, boolean, Account[]]>([
  ['finished the setup of 0.1.10', true, mine({ info: PLUS })],
  ['finished it, and removed every account since', true, []],
  ['had Vecdo before it had a setup', false, mine({ info: PLUS })],
])('who %s finds their window after the update, and never the first launch', async (_, cliSetupDone, accounts) => {
  // What their database says is in first-launch.test.ts.
  const fullPermissionBegan = { at: 1, told: true, asks: [] }
  const settings = { ...SETTINGS, cliSetupDone, fullPermission: true, fullPermissionBegan }
  const engine = engineOf({
    tasks: [],
    answers: { 'settings.get': () => settings, 'account.list': () => accounts },
  })
  const { isFirstLaunch, over, text } = await opened(engine)
  expect(isFirstLaunch()).toBe(false)
  expect(text()).toContain('New conversation')
  // They read the notice with 0.1.10, so it does not come once more either.
  expect([over(), begun(engine)]).toEqual([[], []])
  // Nothing of a setup is left behind that would bring it with the next start.
  expect(localStorage.getItem('vecdo.setup')).toBeNull()
})
