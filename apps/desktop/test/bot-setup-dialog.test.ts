// @vitest-environment jsdom
import {
  type Account,
  BOT_DEFAULTS,
  type BotSettings,
  type Change,
  RequestError,
  type Settings,
  type VecdoBot,
} from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { closeSetUp, keepSetUp } from '../src/renderer/bot/setting-up.ts'
import { SET_UP } from '../src/renderer/bot/setup.ts'
import { isUnsettled } from '../src/renderer/bot/turn-on.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { accountsAt } from './bot-accounts.ts'
import {
  botOf,
  botTask,
  engineOf,
  fillPage,
  openWindow,
  type PlayedEngine,
  reads,
  SETTINGS,
  settle,
  taskOf,
} from './chat-window.ts'
import { stands } from './states.ts'

// "Set up Vecdo Bot" in the whole window, as the owner chose on 2026-12-31: from each place where it opens to the chat of
// the bot. What it chooses and says is in bot-setup.test.ts. Here is what must never happen: the bot is on without the
// press of the user, half of what they chose is kept, or a key that costs money is ticked by itself.

const NOW = new Date(2026, 11, 31, 15, 0).getTime()
const { week, account, codex, key, paused, signedOut } = accountsAt(NOW)

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
})
afterEach(() => {
  closeSetUp()
  keepSetUp(null)
  localStorage.clear()
  vi.useRealTimers()
  // No test leaves a press behind of which nobody knows how it ended.
  expect(isUnsettled()).toBe(false)
})

type Params = Record<string, unknown>
const LOST = new Error('The connection to the engine was closed')

/** An engine whose Vecdo Bot is off, which keeps its settings and turns it on as the real one does. */
function world({
  accounts,
  own = {},
  used = false,
  settings = {},
  tasks = [],
  keys = [],
}: {
  accounts: Account[]
  own?: Partial<BotSettings>
  /** It was on before, and has its chat. */
  used?: boolean
  settings?: Partial<Settings>
  tasks?: Task[]
  /** As they stand on its board. `null`: this engine is from before its tasks could use any. */
  keys?: VecdoBot['board']['keys'] | null
}) {
  const bot = botTask()
  const { projectId } = bot.workspace
  const nobody = { projectId: null, workspaceId: null, chatId: null }
  const state = {
    ...{ accounts, on: false, own: { ...BOT_DEFAULTS, ...own } as BotSettings },
    settings: { fullPermission: true, fullPermissionBegan: null, ...settings } as Partial<Settings>,
    ids: used ? { projectId, workspaceId: bot.workspace.id, chatId: bot.chat.id } : nobody,
  } as {
    accounts: Account[]
    on: boolean
    own: BotSettings
    settings: Partial<Settings>
    ids: Pick<VecdoBot, 'projectId' | 'workspaceId' | 'chatId'>
  }
  const heard: [string, Params][] = []
  const fails = new Map<string, { error: Error; done: boolean }>()
  /** What waits until the test lets it go on. */
  const holds = new Map<string, Promise<void>>()
  /** The connection of this window ended. */
  let away = false
  /** What turning the bot on still waits for, like for its chat, and the last switch: it does one after the other. */
  let works: Promise<void> | undefined
  let switching: Promise<unknown> = Promise.resolve()
  let engine: PlayedEngine
  const settingsNow = () => ({ ...SETTINGS, ...state.settings, vecdoBot: state.own }) as unknown as Settings
  const botNow = (): VecdoBot => {
    const { board, ...rest } = botOf(bot)
    const works = state.own.worksOn?.accountId ?? state.own.logins[0] ?? ''
    return {
      ...{ ...rest, ...state.ids, on: state.on, worksOn: state.on ? { accountId: works, model: 'opus' } : null },
      board: { ...board, ...(keys && { keys }) },
    }
  }
  /** Its chat, with the ids that the window gave it. */
  const itsTask = (): Task => {
    const { workspaceId, chatId } = state.ids
    const workspace = { ...bot.workspace, id: workspaceId ?? '' }
    return { workspace, chat: { ...bot.chat, id: chatId ?? '', workspaceId: workspace.id } }
  }
  const signIns = new Map<string, { back: () => void; fail: (why: string) => void }>()
  const change = (id: string, more: Partial<Account>, tell = (one: Change) => engine.tells(one)) => {
    state.accounts = state.accounts.map((one) => (one.id === id ? { ...one, ...more } : one))
    const now = state.accounts.find((one) => one.id === id)
    if (now) tell({ kind: 'account', account: now })
  }
  const does: Record<string, (params: Params, tell: (change: Change) => void) => unknown> = {
    'settings.get': settingsNow,
    'account.list': () => state.accounts,
    'bot.get': botNow,
    'settings.set': ({ vecdoBot, ...more }, tell) => {
      state.own = { ...state.own, ...(vecdoBot as object) }
      state.settings = { ...state.settings, ...more }
      tell({ kind: 'settings', settings: settingsNow() })
      return settingsNow()
    },
    // Turned on it keeps with that whether it answers, and turned off it leaves that as it is.
    'bot.switch': ({ on, answers, workspaceId, chatId }, tell) => {
      switching = switching.then(async () => {
        if (on) await works
        if (on && answers !== undefined) {
          state.own = { ...state.own, answers: Boolean(answers) }
          tell({ kind: 'settings', settings: settingsNow() })
        }
        const isFirst = on && state.ids.chatId === null
        if (isFirst) state.ids = { projectId, workspaceId: String(workspaceId), chatId: String(chatId) }
        state.on = Boolean(on)
        if (isFirst) {
          const { workspace, chat } = itsTask()
          tell({ kind: 'workspace', workspace })
          tell({ kind: 'chat', chat })
        }
        // How the bot is the engine tells all windows only a second later (`tells`), and the one that asked in its answer.
        return botNow()
      })
      return switching
    },
    // What Settings asks once there is a bot.
    'bot.notes': () => [],
    'account.pause': ({ id, pause }, tell) => change(String(id), { pause } as Partial<Account>, tell),
    // What a sign-in needs. It waits for the browser until the test brings the user back.
    'agent.list': () =>
      ['claude', 'codex', 'antigravity'].map((family) => ({
        ...{ family, path: `/bin/${family}`, version: '1', defaultLogin: { signedIn: false, email: null, plan: null } },
      })),
    'account.add': ({ id, family, label }, tell) => {
      const made = { ...account(String(label)), id: String(id), family, email: null, info: null } as Account
      state.accounts = [...state.accounts, made]
      tell({ kind: 'account', account: made })
      return made
    },
    'account.check': ({ id }) => state.accounts.find((one) => one.id === id),
    'account.login': ({ id }) =>
      new Promise((resolve, reject) => {
        const back = () => {
          const { email, info } = account(String(id), 0)
          change(String(id), { email, info })
          resolve(state.accounts.find((one) => one.id === id))
        }
        signIns.set(String(id), { back, fail: (why) => reject(new Error(why)) })
      }),
    'account.signInState': () => null,
    'account.remove': ({ id }, tell) => {
      state.accounts = state.accounts.filter((one) => one.id !== id)
      tell({ kind: 'removed', what: 'account', id: String(id) } as Change)
    },
  }
  const answer = (method: string) => async (params: Params) => {
    if (away) throw new Error('The connection to the engine is not open')
    if (method === 'bot.switch' || (method === 'settings.set' && params.vecdoBot)) heard.push([method, params])
    await holds.get(method)
    const failure = fails.get(method)
    fails.delete(method)
    if (failure) away = failure.error === LOST
    if (failure && !failure.done) throw failure.error
    // Of what the engine does while the connection is away, the window hears nothing.
    const result = does[method]?.(params, (one) => !away && engine.tells(one))
    if (failure) throw failure.error
    return result
  }
  const connect = () => {
    away = false
    engine = engineOf({
      tasks: [...(state.ids.chatId ? [itsTask()] : []), ...tasks],
      answers: Object.fromEntries(Object.keys(does).map((method) => [method, answer(method)])),
    })
    return engine
  }
  return {
    ...{ state, heard, connect, change },
    /** The next request of this kind fails. `done`: the engine did it all the same, and only its answer was lost. */
    fail: (method: string, error: Error, done = false) => void fails.set(method, { error, done }),
    /** Turning the bot on takes the engine until what this gives is called. */
    takesTime: () => {
      const { promise, resolve } = Promise.withResolvers<void>()
      works = promise
      return resolve
    },
    /** Requests of this kind get no answer before what this gives is called. */
    hold: (method: string) => {
      const { promise, resolve } = Promise.withResolvers<void>()
      holds.set(method, promise)
      return resolve
    },
    /** Somebody removes an account, which the engine takes out of the settings of the bot too. */
    remove: (id: string) => {
      state.accounts = state.accounts.filter((one) => one.id !== id)
      state.own = { ...state.own, logins: state.own.logins.filter((one) => one !== id) }
      engine.tells({ kind: 'removed', what: 'account', id } as Change)
      engine.tells({ kind: 'settings', settings: settingsNow() })
    },
    tells: () => {
      engine.tells({ kind: 'settings', settings: settingsNow() })
      engine.tells({ kind: 'bot', bot: botNow() })
    },
    /** The sign-in that waits for the browser. */
    signIn: () => {
      const [one] = [...signIns.values()].slice(-1)
      if (!one) throw new Error('No sign-in waits')
      return one
    },
    turns: () => engine.turns(),
  }
}
type World = ReturnType<typeof world>

async function open(at: World) {
  const view = await openWindow(at.connect())
  onTestFinished(view.close)
  return view
}
type View = Awaited<ReturnType<typeof open>>

// ---- What the user sees and does ----

const dialog = () => document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${SET_UP}"]`)
const box = (): HTMLElement => {
  const found = dialog()
  if (!found) throw new Error('The setup is not open')
  return found
}
const nameOf = (button: Element) => button.getAttribute('aria-label') ?? button.textContent?.trim()
const buttonsOf = (within: ParentNode) => [...within.querySelectorAll('button')]
const find = (name: string, within: ParentNode = box()) => {
  const found = buttonsOf(within).find((one) => nameOf(one) === name)
  if (!found) throw new Error(`There is no "${name}" in: ${buttonsOf(within).map(nameOf).join(' | ')}`)
  return found
}
const has = (name: string, within: ParentNode = box()) => buttonsOf(within).some((one) => nameOf(one) === name)
/** Presses a button of the dialog, like a user who has seen it for a moment. */
async function press(name: string, within?: ParentNode) {
  reads()
  await act(async () => find(name, within).click())
}
/** The step that is there, by what it asks. */
const asks = () => box().querySelector('h3')?.textContent
const STEPS = ['Which accounts may it use?', 'Which account does the bot itself work on?', 'What it does once it is on']
/** The line beside the buttons. */
const line = () => box().querySelector('p[role="status"]')?.textContent
const main = () => buttonsOf(box()).at(-1) as HTMLButtonElement
const isOff = () => main().getAttribute('aria-disabled') === 'true'
const boxes = (kind: 'checkbox' | 'radio') => [...box().querySelectorAll<HTMLInputElement>(`input[type="${kind}"]`)]
const labelOf = (input: Element) => (input.getAttribute('aria-label') ?? '').replace('Vecdo Bot may use ', '')
const ticked = () => boxes('checkbox').flatMap((one) => (one.checked ? [labelOf(one)] : []))
const picked = () => boxes('radio').flatMap((one) => (one.checked ? [labelOf(one)] : []))
async function pick(name: string) {
  reads()
  await act(async () => [...boxes('checkbox'), ...boxes('radio')].find((one) => labelOf(one) === name)?.click())
}
/** What stands in the row of an account, and the marks in it by the words that a screen reader says. */
const rowOf = (label: string) => {
  const row = [...box().querySelectorAll('input[type="checkbox"], button')]
    .find((one) => [label, `Sign in to ${label}`].includes(labelOf(one)))
    ?.closest('label, div')
  return {
    text: row?.textContent,
    marks: [...(row?.querySelectorAll('[role="img"]') ?? [])].map((mark) => mark.getAttribute('aria-label')),
  }
}
/** Opens it at the row of the bot in the sidebar. */
const begin = (view: View) => press(SET_UP, view.holder)
const isInItsChat = (view: View) =>
  dialog() === null && view.composer() !== null && document.activeElement === view.editor()
/** Opens Settings › Vecdo Bot, and gives that page. */
async function openSettings(view: View) {
  await view.press('Settings')
  await act(async () =>
    buttonsOf(view.holder)
      .findLast((one) => one.textContent?.trim() === 'Vecdo Bot')
      ?.click(),
  )
  return view.holder.querySelector('main') as HTMLElement
}
/** Where the sidebar has the bot. Only once: its chat is never one of the tasks. */
const botRows = (view: View) =>
  buttonsOf(view.holder).flatMap((one) => nameOf(one)?.match(/^(Vecdo Bot|This computer).*/)?.[0] ?? [])

// ---- From each place where it opens to the chat of the bot ----

test('one button with one name opens it in the sidebar, on the empty page of the bot and in Settings', async () => {
  const at = world({ accounts: [account('Work'), account('Personal')] })
  const view = await open(at)
  await begin(view)
  expect(asks()).toBe(STEPS[0])
  await press('Close')
  // Its page, which says what it is. The button there has all of the name, that of the row only the room for "Set up".
  await view.open('Vecdo Bot')
  const page = view.holder.querySelector('main') as HTMLElement
  expect(page.textContent).toContain('One chat for all your projects')
  await press(SET_UP, page)
  expect(asks()).toBe(STEPS[0])
  await press('Close')
  // In Settings nothing else turns it on, and what is about a bot that is there is not there yet.
  const settings = await openSettings(view)
  expect(settings.querySelector('[role="switch"]')).toBeNull()
  expect(settings.textContent).toContain('What it may do')
  await press(SET_UP, settings)
  expect(asks()).toBe(STEPS[0])
  expect(at.heard).toEqual([])
})

test('four presses and nothing to choose: what can be told is chosen, and the engine hears of it only at the last', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11), codex('ChatGPT', 24)] })
  const view = await open(at)
  await begin(view)
  expect(ticked()).toEqual(['Work', 'Personal', 'ChatGPT'])
  await press('Continue')
  expect(asks()).toBe(STEPS[1])
  expect(picked()).toEqual(['Let Vecdo choose'])
  expect(box().textContent).toContain('The one with the most left. Now Personal, 89%')
  // It never works on ChatGPT itself, so that is not among them.
  expect(boxes('radio').map(labelOf)).toEqual(['Let Vecdo choose', 'Work', 'Personal'])
  await press('Continue')
  expect(asks()).toBe(STEPS[2])
  expect(box().textContent).toContain('Money, passwords and sign-ins stay yours.')
  expect(at.heard).toEqual([])
  expect(at.state.on).toBe(false)

  await press('Turn on')
  await settle()
  const ids = { projectId: expect.any(String), workspaceId: expect.any(String), chatId: expect.any(String) }
  expect(at.heard).toEqual([
    ['settings.set', { vecdoBot: { logins: ['Work', 'Personal', 'ChatGPT'] } }],
    ['bot.switch', { on: true, ...ids, answers: true }],
  ])
  // Straight into its chat, with the keys in its message box, and nothing offers the setup any more.
  expect(isInItsChat(view)).toBe(true)
  expect(has(SET_UP, document)).toBe(false)
  expect(at.turns()).toEqual([])
  // At once, before the engine tells all windows: until then its chat would stand in the list as a task.
  const alone = botRows(view)
  expect(alone).toEqual([expect.stringMatching(/^Vecdo Bot\. /)])
  await act(async () => at.tells())
  expect(botRows(view)).toEqual(alone)
})

test('what the user chooses is what the bot has: fewer accounts, its own one with an effort, and no answers for them', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11), codex('ChatGPT')], own: { keep: 35 } })
  const view = await open(at)
  await begin(view)
  expect(box().textContent).toContain('35% of each account stays for you.')
  await pick('ChatGPT')
  await press('Continue')
  // Vecdo chooses: then the settings keep no model and no effort, so nothing can be chosen there.
  expect(find('Model: Opus 5.6').disabled).toBe(true)
  await pick('Work')
  await press('Effort: Automatic')
  const high = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (one) => one.textContent === 'High',
  )
  await act(async () => high?.click())
  await press('Continue')
  expect(box().textContent).toContain('Work · Opus 5.6 · High')
  await press('Vecdo Bot answers for you')
  expect(box().textContent).toContain('Every question of its tasks comes to you.')
  await press('Turn on')
  await settle()
  const worksOn = { accountId: 'Work', model: 'opus', effort: 'high' }
  expect(at.heard[0]).toEqual(['settings.set', { vecdoBot: { logins: ['Work', 'Personal'], worksOn } }])
  expect(at.heard[1]?.[1]).toMatchObject({ on: true, answers: false })
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Work', 'Personal'], worksOn, keep: 35 } })
})

test('one thing can be changed from the last step, which comes right back to it', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  await begin(await open(at))
  await press('Continue')
  await press('Continue')
  await press('Change Accounts')
  await pick('Work')
  await press('Continue')
  expect(asks()).toBe(STEPS[2])
  // With one account left there is nothing to choose for the bot itself, so "Back" leads over that step too.
  await press('Back')
  expect(asks()).toBe(STEPS[0])
  expect(ticked()).toEqual(['Personal'])
})

// ---- Steps that ask nothing ----

test('one account that the bot can work on: only the last step is there, and two presses turn it on', async () => {
  const at = world({ accounts: [account('Work')] })
  const view = await open(at)
  await begin(view)
  expect(asks()).toBe(STEPS[2])
  expect(has('1 Accounts')).toBe(false)
  expect(has('Not now')).toBe(true)
  await press('Turn on')
  await settle()
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Work'] } })
  expect(isInItsChat(view)).toBe(true)
})

test('one account of Claude beside others: only which it may use is asked, not on which it works', async () => {
  await begin(await open(world({ accounts: [account('Work'), codex('ChatGPT')] })))
  await press('Continue')
  expect(asks()).toBe(STEPS[2])
  expect(box().textContent).toContain('Vecdo chooses · Work now · Opus 5.6 · Automatic effort')
  await press('Back')
  expect(asks()).toBe(STEPS[0])
  // At the first step the same button closes it.
  await press('Not now')
  expect(dialog()).toBeNull()
})

test('it was on before: the last step with what they had then, and nothing is written that is there already', async () => {
  const own = {
    logins: ['Work'],
    worksOn: { accountId: 'Work', model: 'opus', effort: 'low' as const },
    answers: false,
  }
  const at = world({ accounts: [account('Work'), account('Personal')], own, used: true })
  const view = await open(at)
  // Its chat is there, and says that it is off.
  await view.open('Vecdo Bot')
  const page = view.holder.querySelector('main') as HTMLElement
  expect(page.textContent).toContain('Vecdo Bot is off.')
  await press(SET_UP, page)
  expect(asks()).toBe(STEPS[2])
  expect(box().textContent).toContain('Work · Opus 5.6 · Low')
  await press('Turn on')
  await settle()
  expect(at.heard.map(([method, params]) => [method, params.answers])).toEqual([['bot.switch', false]])
  expect(isInItsChat(view)).toBe(true)
})

// ---- Closed half way ----

test('closed half way the engine has heard nothing, and it goes on where it was with what was chosen', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11), codex('ChatGPT')], own: { keep: 35 } })
  const before = structuredClone(at.state)
  const view = await open(at)
  for (const close of ['Close', 'Escape', 'Not now']) {
    keepSetUp(null)
    await begin(view)
    await pick('ChatGPT')
    if (close !== 'Not now') {
      await press('Continue')
      await pick('Work')
    }
    if (close === 'Escape') await keys('Escape')
    else await press(close)
    expect(dialog()).toBeNull()
    expect(at.heard).toEqual([])
    expect(at.state).toEqual(before)
    expect(has(SET_UP, view.holder)).toBe(true)

    await begin(view)
    expect(line()).toBe('Your choices from before are still here.')
    if (close !== 'Not now') {
      expect(asks()).toBe(STEPS[1])
      expect(picked()).toEqual(['Work'])
      await press('Back')
    }
    expect(ticked()).toEqual(['Work', 'Personal'])
    await press('Close')
  }
  // Somebody chose otherwise in Settings meanwhile: that is newer, so it begins with that.
  at.state.own = { ...at.state.own, logins: ['ChatGPT', 'Work'] }
  await act(async () => at.tells())
  await begin(view)
  expect(asks()).toBe(STEPS[0])
  expect(ticked()).toEqual(['Work', 'ChatGPT'])
  expect(at.heard).toEqual([])
})

test('looked at and closed again, nothing was chosen, so the next time it begins as if it never was open', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  const view = await open(at)
  await begin(view)
  await press('Close')
  await act(async () => at.change('Personal', { pause: { from: 1, until: null } }))
  await begin(view)
  expect(line()).toBe('')
  expect(ticked()).toEqual(['Work'])
})

// ---- API keys, which cost money ----

test('an API key is never ticked by itself, says how far it goes, and goes along only when the user ticks it', async () => {
  const at = world({
    accounts: [account('Work', 38), key('API key'), key('No budget', { budget: null }), codex('GPT')],
  })
  await begin(await open(at))
  const part = find('API keysNone ticked, they cost money')
  expect(part.getAttribute('aria-expanded')).toBe('false')
  expect(ticked()).toEqual(['Work', 'GPT'])
  await press('API keysNone ticked, they cost money')
  expect(ticked()).toEqual(['Work', 'GPT'])
  expect(box().textContent).toContain('$12.40 of $20 left')
  expect(box().textContent).toContain('A task gets an API key only when you write so to the bot.')
  const tick = (label: string) => box().querySelector<HTMLInputElement>(`input[aria-label*="${label}"]`)
  // Without a budget nobody can tick it.
  expect(tick('No budget')?.disabled).toBe(true)
  await act(async () => tick('API key')?.click())
  await press('Continue')
  expect(box().textContent).toContain('API key, $12.40 of $20 left')
  expect(at.heard).toEqual([])
  await press('Turn on')
  await settle()
  expect(at.heard[0]).toEqual(['settings.set', { vecdoBot: { logins: ['Work', 'GPT'], keys: ['API key'] } }])
})

test('with only API keys they are shown and none is ticked, and what the bot needs is asked for first', async () => {
  const at = world({ accounts: [key('API key')] })
  await begin(await open(at))
  expect(find('API keysNone ticked, they cost money').getAttribute('aria-expanded')).toBe('true')
  expect(ticked()).toEqual([])
  expect(line()).toBe('The bot itself needs a Claude account. Connect one first.')
  expect(isOff()).toBe(true)
  expect(document.activeElement).toBe(find('Connect Claude'))
  await press('Continue')
  expect(asks()).toBe(STEPS[0])
})

test('an engine from before its tasks could use API keys is never told of one', async () => {
  const at = world({ accounts: [account('Work'), key('API key')], keys: null })
  await begin(await open(at))
  expect(box().textContent).not.toContain('API keys')
  await press('Turn on')
  await settle()
  expect(at.heard[0]).toEqual(['settings.set', { vecdoBot: { logins: ['Work'] } }])
})

// ---- Accounts that cannot be used now ----

test('what cannot be used now is not ticked, and says why with a mark and not with words', async () => {
  const accounts = [
    account('Work', 38),
    paused('Resting'),
    account('Empty', 100),
    signedOut('Away'),
    account('Low', 95),
  ]
  await begin(await open(world({ accounts })))
  expect(ticked()).toEqual(['Work', 'Low'])
  expect(rowOf('Work')).toEqual({ text: 'WWorkClaude · 62% left', marks: [] })
  expect(rowOf('Resting')).toEqual({ text: 'RRestingClaude · 90% left', marks: ['Paused: only you choose it'] })
  expect(rowOf('Empty')).toEqual({
    text: 'EEmptyClaude · 0% left7:00\u00a0PM',
    marks: ['Nothing is left until 7:00\u00a0PM'],
  })
  expect(rowOf('Away')).toEqual({ text: 'AAwayClaudeSign in', marks: ['Signed out'] })
  expect(rowOf('Low').marks).toEqual(['What is left is kept for you, so nothing new starts on it'])
})

test('an account changes while it is open: removed, paused, used up or signed out, it says so at once', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  await begin(await open(at))
  await press('Continue')
  await pick('Work')
  // Removed: it is gone from what was chosen too, also as the account of the bot itself.
  await act(async () => at.remove('Work'))
  expect(boxes('radio').map(labelOf)).toEqual(['Let Vecdo choose', 'Personal'])
  expect(picked()).toEqual(['Let Vecdo choose'])
  // Paused: nothing is left on which it could work, and it can be resumed right there.
  await act(async () => at.change('Personal', { pause: { from: 1, until: null } }))
  expect(isOff()).toBe(true)
  expect(line()).toBe('Personal is paused. Resume it, or connect another Claude account.')
  await press('Resume it')
  expect(isOff()).toBe(false)
  // Used up: it can be turned on all the same, and begins once there is something again.
  const { info } = account('Personal', 100)
  await act(async () => at.change('Personal', { info }))
  expect(line()).toBe('It can begin once Personal has something left again: 7:00\u00a0PM.')
  expect(isOff()).toBe(false)
  // Signed out: that has to be done first.
  await act(async () => at.change('Personal', { info: signedOut('Personal').info }))
  expect(isOff()).toBe(true)
  expect(line()).toBe('The bot itself needs a Claude account. Sign in to Personal first.')
  await press('Continue')
  expect(asks()).toBe(STEPS[1])
  expect(at.heard).toEqual([])
})

test('the account that the user chose for the bot itself is used up meanwhile: it says on which it works then', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  await begin(await open(at))
  await press('Continue')
  await pick('Work')
  await press('Continue')
  const { info } = account('Work', 100)
  await act(async () => at.change('Work', { info: info && { ...info, limits: [week(100)] } }))
  expect(box().textContent).toContain('Work · Opus 5.6 · Automatic effort')
  expect(line()).toBe('Work has nothing left until 7:00\u00a0PM. Meanwhile the bot works on Personal.')
  expect(isOff()).toBe(false)
})

// ---- An account is connected right there ----

test('without an account Claude is connected right in the dialog, is ticked then, and it goes on from there', async () => {
  const at = world({ accounts: [] })
  const view = await open(at)
  await begin(view)
  expect(asks()).toBe(STEPS[0])
  expect(['Claude', 'Codex', 'Antigravity'].filter((name) => has(`Connect ${name}`))).toHaveLength(3)
  expect(isOff()).toBe(true)
  await press('Connect Claude')
  await settle()
  expect(line()).toBe('You can go on once the account is connected.')
  expect(isOff()).toBe(true)
  // It did not work: that is said, and the keys are on what tries it again.
  await act(async () => at.signIn().fail('The browser was closed.'))
  await settle()
  expect(box().textContent).toContain('The browser was closed')
  expect(line()).toBe('The bot itself needs a Claude account. Connect one first.')
  await press('Connect Claude')
  await settle()
  await act(async () => at.signIn().back())
  await settle()
  expect(ticked()).toEqual(['Claude'])
  expect(isOff()).toBe(false)
  expect(document.activeElement).toBe(main())
  expect(at.heard).toEqual([])
  // There is still only one account, so nothing is asked in between.
  await press('Continue')
  expect(asks()).toBe(STEPS[2])
  await press('Turn on')
  await settle()
  expect(at.state).toMatchObject({ on: true, own: { logins: [at.state.accounts[0]?.id] } })
  expect(isInItsChat(view)).toBe(true)
})

// ---- Turning it on fails ----

test('it does not get on: all is as it was, it says why, and the choices are there for another try', async () => {
  const at = world({
    accounts: [account('Work', 38), account('Personal', 11)],
    own: { logins: ['Personal'], keep: 35 },
  })
  const before = structuredClone(at.state)
  const view = await open(at)
  await begin(view)
  expect(ticked()).toEqual(['Personal'])
  await pick('Work')
  await press('Continue')
  await press('Continue')
  at.fail('bot.switch', new RequestError('internal', 'No room on the disk'))
  await press('Turn on')
  await settle()
  expect(line()).toBe('It is not turned on. No room on the disk. Your choices are kept.')
  expect(at.state).toEqual(before)
  expect(has(SET_UP, view.holder)).toBe(true)
  const tries = () => at.heard.filter(([method]) => method === 'bot.switch').map(([, params]) => params)
  expect(tries()).toHaveLength(1)
  // Another try is the same one again, also with the same ids: there is never a second chat.
  await press('Try again')
  await settle()
  expect(tries()[1]).toEqual(tries()[0])
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Personal', 'Work'], keep: 35 } })
  expect(isInItsChat(view)).toBe(true)
})

test('what it said of a try that failed is gone once something else is chosen, and once it was closed', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  const view = await open(at)
  await begin(view)
  await press('Continue')
  await press('Continue')
  at.fail('settings.set', new RequestError('invalid', '"Work" was removed'))
  await press('Turn on')
  await settle()
  expect(line()).toBe('It is not turned on. "Work" was removed. Your choices are kept.')
  // The choices did not get into the settings, so the bot was not turned on with other ones.
  expect(at.heard.map(([method]) => method)).toEqual(['settings.set'])
  await press('Vecdo Bot answers for you')
  expect(line()).toBe('One press stops it again, any time.')
  expect(has('Turn on')).toBe(true)
  at.fail('bot.switch', new RequestError('internal', 'No'))
  await press('Turn on')
  await settle()
  await press('Close')
  await begin(view)
  expect(line()).toBe('Your choices from before are still here.')
})

test('the connection ends in the middle: once it is back Vecdo looks how it ended, and nothing stays half', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)], own: { logins: ['Personal'] } })
  const before = structuredClone(at.state)
  const view = await open(at)
  await begin(view)
  await pick('Work')
  await press('Continue')
  await press('Continue')
  at.fail('bot.switch', LOST)
  await press('Turn on')
  await settle()
  expect(line()).toBe('The connection to the engine was lost. Once it is back, Vecdo looks whether the bot is on.')
  // Nothing of it changes before that is known, but it can be closed.
  expect(isOff()).toBe(true)
  expect(find('Back').disabled).toBe(true)
  expect(find('Close').disabled).toBe(false)
  await view.connects(at.connect())
  await settle()
  expect(line()).toBe('It is not turned on: the connection to the engine was lost. Your choices are kept.')
  expect(at.state).toEqual(before)

  // The same once more, but this time only the answer was lost: it is on, so its chat opens.
  at.fail('bot.switch', LOST, true)
  await press('Try again')
  await settle()
  expect(dialog()).not.toBeNull()
  await view.connects(at.connect())
  await settle()
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Personal', 'Work'] } })
  expect(isInItsChat(view)).toBe(true)
})

test('the engine is still at it when the connection is back: the bot never gets on with other accounts than were seen', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)], own: { logins: ['Personal'] } })
  const view = await open(at)
  await begin(view)
  await pick('Work')
  await press('Continue')
  await press('Continue')
  const ends = at.takesTime()
  at.fail('bot.switch', LOST, true)
  await press('Turn on')
  await settle()
  await view.connects(at.connect())
  await settle()
  // The bot is off, but not for sure yet: nothing is said, and nothing is given back that it would then get on with.
  expect(line()).toBe('The connection to the engine was lost. Once it is back, Vecdo looks whether the bot is on.')
  expect(at.state).toMatchObject({ on: false, own: { logins: ['Personal', 'Work'] } })
  await act(async () => ends())
  await settle()
  expect(line()).toBe('It is not turned on: the connection to the engine was lost. Your choices are kept.')
  expect(at.state).toMatchObject({ on: false, own: { logins: ['Personal'] } })
  expect(botRows(view)).toHaveLength(1)
  await press('Try again')
  await settle()
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Personal', 'Work'] } })
  expect(isInItsChat(view)).toBe(true)
})

test('"Answers for you" was turned off in a press that did not work: Settings has it as before, and the dialog keeps it', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  const view = await open(at)
  await begin(view)
  await press('Continue')
  await press('Continue')
  await press('Vecdo Bot answers for you')
  const ends = at.takesTime()
  at.fail('bot.switch', LOST, true)
  await press('Turn on')
  await settle()
  await view.connects(at.connect())
  await settle()
  await act(async () => ends())
  await settle()
  expect(line()).toBe('It is not turned on: the connection to the engine was lost. Your choices are kept.')
  expect(at.state).toMatchObject({ on: false, own: { logins: [], answers: true } })
  await press('Close')
  const isOn = (within: ParentNode) => find('Vecdo Bot answers for you', within).getAttribute('aria-checked')
  const page = await openSettings(view)
  expect(isOn(page)).toBe('true')
  // What was chosen is still there, as it said, and the next press is that one.
  await press(SET_UP, page)
  expect(line()).toBe('Your choices from before are still here.')
  expect(isOn(box())).toBe('false')
  await press('Turn on')
  await settle()
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Work', 'Personal'], answers: false } })
})

test('the connection is away while it is open: the choices stay, and it can be turned on once it is back', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  const view = await open(at)
  await begin(view)
  await pick('Personal')
  await press('Continue')
  expect(asks()).toBe(STEPS[2])
  // The window over a new connection knows nothing for a moment, and all that is chosen stays there.
  const next = at.connect()
  let answers = () => {}
  const request = next.client.request.bind(next.client)
  next.client.request = (async (...params: Parameters<typeof request>) => {
    if (params[0] === 'bot.get') await new Promise<void>((resolve) => (answers = resolve))
    return request(...params)
  }) as typeof next.client.request
  await view.connects(next)
  expect(line()).toBe('The connection to the engine was lost. Your choices stay here until it is back.')
  expect(isOff()).toBe(true)
  await act(async () => answers())
  await settle()
  expect(isOff()).toBe(false)
  await press('Turn on')
  await settle()
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Work'] } })
})

// ---- Presses that were not meant ----

test('a double click on "Continue" goes one step, and on "Turn on" asks once', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  await begin(await open(at))
  await press('Continue')
  await act(async () => main().click())
  expect(asks()).toBe(STEPS[1])
  await press('Continue')
  await act(async () => main().click())
  expect(asks()).toBe(STEPS[2])
  expect(at.heard).toEqual([])
  const goesOn = at.hold('bot.switch')
  await press('Turn on')
  expect(main().textContent).toBe('Turning on…')
  // It cannot be closed as if that took it back.
  expect(['Close', 'Back'].map((name) => find(name).disabled)).toEqual([true, true])
  await keys('Escape')
  await act(async () => main().click())
  expect(dialog()).not.toBeNull()
  await act(async () => goesOn())
  await settle()
  expect(dialog()).toBeNull()
  expect(at.heard.map(([method]) => method)).toEqual(['settings.set', 'bot.switch'])
})

test('it was turned on elsewhere meanwhile, like in another window: the dialog closes and shows nothing', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11)] })
  const view = await open(at)
  await begin(view)
  at.state.on = true
  at.state.ids = { projectId: 'computer', workspaceId: 'w-bot', chatId: 'bot' }
  await act(async () => at.tells())
  expect(dialog()).toBeNull()
  expect(isInItsChat(view)).toBe(false)
  expect(at.heard).toEqual([])
})

// ---- With the keyboard alone ----

/**
 * A key as a browser does it. What the page does not take for itself is left to that: Return and Space press what has the
 * keys, Tab goes to the next thing that takes them, and the arrows choose among several.
 */
async function keys(...pressed: string[]) {
  for (const name of pressed) {
    reads()
    const at = document.activeElement ?? document.body
    await act(async () => {
      if (!at.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))) return
      const kind = at instanceof HTMLInputElement ? at.type : at instanceof HTMLButtonElement ? 'button' : null
      if (name === 'Tab') {
        const all = [...document.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')]
        const takes = all.filter((one) => !(one instanceof HTMLInputElement && one.type === 'radio' && !one.checked))
        takes[takes.indexOf(at as HTMLElement) + 1]?.focus()
      } else if ((name === 'Enter' && kind === 'button') || (name === ' ' && kind)) (at as HTMLElement).click()
      else if (name === 'ArrowDown' && kind === 'radio') {
        const radios = boxes('radio').filter((one) => !one.disabled)
        const next = radios[(radios.indexOf(at as HTMLInputElement) + 1) % radios.length]
        next?.focus()
        next?.click()
      }
    })
  }
}

test('from the row in the sidebar to the chat with the keyboard alone', async () => {
  const at = world({ accounts: [account('Work', 38), account('Personal', 11), codex('ChatGPT')] })
  const view = await open(at)
  find(SET_UP, view.holder).focus()
  await keys('Enter')
  // The keys begin on the main button, so that Return alone goes all the way.
  expect(document.activeElement).toBe(main())
  // Escape closes it, and they are back where they were.
  await keys('Escape')
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(find(SET_UP, view.holder))
  await keys('Enter')
  // They stay in the dialog: after the last button comes the first.
  await keys('Tab')
  expect(document.activeElement).toBe(find('Close'))
  await keys('Tab')
  expect(document.activeElement).toBe(boxes('checkbox')[0])
  await keys('Tab', 'Tab', ' ')
  expect(ticked()).toEqual(['Work', 'Personal'])
  // Return on a tick is no tick: it goes on, as everywhere in the dialog.
  await keys('Enter')
  expect(asks()).toBe(STEPS[1])
  expect(document.activeElement).toBe(main())
  boxes('radio')[0]?.focus()
  await keys('ArrowDown')
  expect(picked()).toEqual(['Work'])
  await keys('Enter')
  expect(asks()).toBe(STEPS[2])
  // Held down it presses nothing.
  await act(async () => {
    const held = { key: 'Enter', repeat: true, bubbles: true, cancelable: true }
    expect(document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', held))).toBe(false)
  })
  expect(at.heard).toEqual([])
  await keys('Enter')
  await settle()
  expect(at.state).toMatchObject({
    ...{ on: true, own: { logins: ['Work', 'Personal'], worksOn: { accountId: 'Work', model: 'opus' } } },
  })
  expect(isInItsChat(view)).toBe(true)
})

// ---- What it says that the bot may do ----

test('what it may do is what the settings say now, also when they change while it is open', async () => {
  const at = world({ accounts: [account('Work')], settings: { fullPermission: false } })
  await begin(await open(at))
  const may = () => [...box().querySelectorAll('li')].map((row) => row.textContent)
  expect(may()).toHaveLength(4)
  expect(may()[2]).toMatch(/^After your click/)
  expect(box().textContent).toContain('it touches only after your click.')
  await act(async () => {
    at.state.settings = { ...at.state.settings, fullPermission: true }
    at.tells()
  })
  expect(may()[2]).toMatch(/^When you write it/)
  expect(box().textContent).toContain('it touches only when you write it yourself.')
  // The dialog itself changes nothing of it.
  await press('Turn on')
  await settle()
  expect(at.heard).toEqual([
    ['settings.set', { vecdoBot: { logins: ['Work'] } }],
    ['bot.switch', expect.objectContaining({ on: true, answers: true })],
  ])
})

// ---- What to begin with ----

test('its empty chat offers what to begin with, which a press only writes into the message box', async () => {
  const works = { status: 'running', state: stands('works', { at: NOW }) } as const
  const checkout = taskOf('checkout', 'Checkout', { ...works, updatedAt: NOW })
  // The user hid this one, which works too and did something last: it is not brought up here.
  const { workspace, chat } = taskOf('redesign', 'Redesign', { ...works, updatedAt: NOW + 1 })
  const redesign = { workspace: { ...workspace, hiddenAt: NOW, hiddenNeeds: false }, chat }
  const at = world({ accounts: [account('Work')], tasks: [checkout, redesign] })
  const view = await open(at)
  await begin(view)
  await press('Turn on')
  await settle()
  const page = view.holder.querySelector('main') as HTMLElement
  const offers = [...page.querySelectorAll('li button')].map((one) => one.textContent)
  expect(offers).toEqual([
    'What is still open in my projects?',
    'Lead Checkout until it is done',
    'Run the tests in shop and fix what fails',
  ])
  await press('Lead Checkout until it is done', page)
  await settle()
  expect(document.activeElement).toBe(view.editor())
  // The name is a chip, so it counts for that task and never as words of the user.
  expect(view.editor().textContent).toMatch(/^Lead .*Checkout.* until it is done$/)
  expect(view.editor().querySelector('[data-ref="task"]')?.textContent).toContain('Checkout')
  // Another one takes its place, and what the user wrote themselves stays.
  await press('What is still open in my projects?', page)
  await settle()
  expect(view.editor().textContent).toBe('What is still open in my projects?')
  view.types('Look at the shop')
  await press('What is still open in my projects?', page)
  await settle()
  expect(view.editor().textContent).toMatch(/^Look at the shop\s*What is still open in my projects\?$/)
  expect(at.turns()).toEqual([])
})
