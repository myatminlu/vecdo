// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  ASK_ME_FIRST,
  type Decision,
  doneAnyway,
  FULL_ACCESS_DEFAULTS,
  FULL_ACCESS_MEANS,
  FULL_ACCESS_NAME,
  FULL_PERMISSION,
  LEAVE_IT,
  namesOf,
  ON_NOW,
  type Project,
  FULL_PERMISSION_RISK as RISK,
  type Settings,
  turningOn,
  unguardedWords,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import {
  askFirstIn,
  detailOf,
  fullAccessIs,
  isOnIn,
  isToldNext,
  knowsFullPermission,
  onComputerWords,
  ownWordOf,
  saysOf,
  stillYours,
  withFullPermission,
  withOwnWord,
  wordsFor,
} from '../src/renderer/permission/plan.ts'
import { boxCount } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import { unansweredNote } from '../src/renderer/task/decisions.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// Full permission, as the owner decided on 2026-12-25: agents stop for no permission. The risk is told before it takes
// effect, nothing turns it on by the way, one project can say otherwise, and the user sees where it is on.

const load = async () => ({
  ...(await import('../src/renderer/permission/FullPermission.tsx')),
  ...(await import('../src/renderer/permission/OwnWordRow.tsx')),
  ...(await import('../src/renderer/settings/GeneralPages.tsx')),
  ...(await import('../src/renderer/first-launch/FirstLaunch.tsx')),
  ...(await import('../src/renderer/task/DecisionCard.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  HTMLElement.prototype.scrollIntoView ??= () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return holder
}
/** Buttons of menus and dialogs stand beside the page, so that all of the window is looked through. */
const button = (words: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll('button')].find((one) => one.textContent?.includes(words))
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const press = (words: string, within?: ParentNode) => act(async () => button(words, within).click())
const said = () => document.body.textContent ?? ''
/** The dialog that tells the risk takes no press at first, so that none is meant for what was there before. */
const read = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, MEANT_MS + 30))))

const project = (name: string, more: Partial<Project> = {}): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: true, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false, fullPermission: null },
  ...more,
})
const settingsOf = (more: Partial<Settings> = {}): Settings =>
  ({
    ...{ fullPermission: null, answerAfter: null, cliSetupDone: true },
    askBefore: { push: true, publish: true, branch: false, backedUp: false, unread: false },
    ...more,
  }) as unknown as Settings

/** An engine that writes down what it is asked. */
function engine(answers: Record<string, unknown> = {}, refuses: readonly string[] = []) {
  const asked: [string, unknown][] = []
  const client = {
    onTerminal: () => {},
    watch: async () => {},
    unwatch: async () => {},
    request: async (method: string, params: unknown) => {
      asked.push([method, params])
      if (refuses.includes(method)) throw new Error(`No ${method}`)
      return answers[method] ?? null
    },
  } as unknown as EngineClient
  return { client, asked, state: new EngineState(client) }
}

/** What Shell gives to the parts that show it and change it. */
function here(settings: Settings, what: ReactNode, isOn = (_chatId: string) => false) {
  const change = vi.fn(async (_id: string, _on: boolean | null) => {})
  const askFirst = vi.fn(async (_project: Project) => {})
  const openSettings = vi.fn()
  const openLog = vi.fn()
  const value = { settings, isOn, change, askFirst, openSettings, openLog }
  const node = createElement(app.PermissionHere, { value }, what)
  return { ...{ change, askFirst, openSettings, openLog }, ...{ value, node } }
}

test('an app turns it on for who has Vecdo from before it, and who is new says it at the first launch', () => {
  expect(isToldNext(settingsOf())).toBe(true)
  // Also who came from the terminal, without the first launch.
  expect(isToldNext(settingsOf({ cliSetupDone: false }))).toBe(true)
  expect(isToldNext(settingsOf({ fullPermission: true }))).toBe(false)
  expect(isToldNext(settingsOf({ fullPermission: false }))).toBe(false)
  // An engine from before it, like on another computer: nothing of it shows.
  const older = settingsOf()
  delete older.fullPermission
  expect([knowsFullPermission(older), isToldNext(older), knowsFullPermission(null)]).toEqual([false, false, false])
})

test('turning it on lets questions go on too, but keeps what the user chose about them', () => {
  expect(turningOn({ answerAfter: null })).toEqual({ fullPermission: true, answerAfter: 15 })
  expect(turningOn({ answerAfter: 60 })).toEqual({ fullPermission: true })
})

/** How it began with an update. */
const began = (more: Partial<NonNullable<Settings['fullPermissionBegan']>> = {}) =>
  settingsOf({ fullPermission: true, answerAfter: 15, fullPermissionBegan: { at: 0, told: false, asks: [], ...more } })

test('after an update the window turns it on, and tells what changed in the same moment', async () => {
  const { client, asked } = engine()
  const open = project('api', { access: 'full' })
  const notice = (settings: Settings) =>
    createElement(app.FullPermissionNotice, { client, settings, projects: [project('shop'), open] })
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(notice(settingsOf())))
  expect(asked.splice(0)).toEqual([['permission.begin', { answerAfter: 15 }]])
  // Nothing says that it is on before the engine does.
  expect(said()).toBe('')
  await act(async () => root.render(notice(began({ asks: ['a', 'b'] }))))
  for (const { lead, text } of [ON_NOW.notAsked, ON_NOW.words, ON_NOW.yours])
    expect(said()).toContain(`${lead} ${text}`)
  for (const words of [ON_NOW.title, ON_NOW.lead, ON_NOW.nothingRan, RISK.lead, RISK.text, 'within 15 minutes'])
    expect(said()).toContain(words)
  expect(said()).toContain('you let agents merge, deploy and publish there: api.')
  expect(said()).toContain('2 tasks still ask you first')
  // A press or a key that was meant for something else, just as it came: it is still there, and says nothing.
  await press('Got it')
  await press('Turn it off')
  for (const key of ['Enter', 'Escape'])
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
  expect(asked).toEqual([])
  expect(said()).toContain(ON_NOW.title)
  await read()
  await press('Turn it off')
  expect(asked[0]).toEqual(['settings.set', { fullPermission: false }])
  expect(said()).not.toContain(ON_NOW.title)
})

test('closed without a word it stays on, and no window tells it again', async () => {
  const close = async (how: () => Promise<unknown>) => {
    const { client, asked } = engine()
    // It comes by itself while they write something: their next letters go nowhere, and after it they write on there.
    const box = await draw(createElement('textarea'))
    box.querySelector('textarea')?.focus()
    await draw(createElement(app.FullPermissionNotice, { client, settings: began(), projects: [] }))
    expect(document.activeElement?.getAttribute('role')).toBe('alertdialog')
    expect(said()).not.toContain('because something waited there')
    await read()
    await how()
    expect(said()).not.toContain(ON_NOW.title)
    expect(document.activeElement).toBe(box.querySelector('textarea'))
    expect(asked).toEqual([['permission.told', {}]])
  }
  await close(() => press('Got it'))
  await close(() =>
    act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))),
  )
  for (const settings of [
    began({ told: true }),
    settingsOf({ fullPermission: true }),
    settingsOf({ fullPermission: false }),
  ]) {
    const { client, asked } = engine()
    await draw(createElement(app.FullPermissionNotice, { client, settings, projects: [] }))
    expect([said(), asked]).toEqual(['', []])
  }
  // How it came stands in the settings from then on.
  const { state } = engine()
  const settings = began({ told: true, at: new Date(2026, 11, 28, 9, 5).getTime() })
  const page = await draw(here(settings, createElement(app.WhenToAskPage, { state, settings, projects: [] })).node)
  expect(page.textContent).toMatch(/Vecdo turned it on with an update, on Dec 28, 9:05\sAM\./)
})

test('where turning it off fails, the notice stays and says so', async () => {
  const { client, asked } = engine({}, ['settings.set'])
  await draw(createElement(app.FullPermissionNotice, { client, settings: began(), projects: [] }))
  await read()
  await press('Turn it off')
  expect(said()).toContain('No settings.set')
  expect(said()).toContain(ON_NOW.title)
  expect(asked).toEqual([['settings.set', { fullPermission: false }]])
})

test('a chat in which something waited at the update does not say that it is on', () => {
  const shop = project('shop')
  const data = (settings: Settings, own: Project = shop) =>
    ({
      ...{ settings, projects: [own], automations: [] },
      workspaces: [{ id: 'w', projectId: shop.id, automationId: null, leadChatId: null }],
      chats: ['c', 'd'].map((id) => ({ id, workspaceId: 'w' })),
    }) as unknown as EngineData
  const asks = began({ asks: ['c'] })
  expect(['c', 'd'].map((id) => isOnIn(id, data(asks)))).toEqual([false, true])
  // What the user says of the project themselves counts more.
  expect(isOnIn('c', data(asks, { ...shop, fullPermission: true }))).toBe(true)
})

test('where the engine does not turn it on by itself, the notice tells the risk, and only its button does', async () => {
  const { client, asked } = engine({}, ['permission.begin'])
  const open = project('api', { access: 'full' })
  const notice = () =>
    draw(createElement(app.FullPermissionNotice, { client, settings: settingsOf(), projects: [project('shop'), open] }))
  await notice()
  expect(asked.splice(0)).toEqual([['permission.begin', { answerAfter: 15 }]])
  expect(said()).toContain(RISK.lead)
  expect(said()).toContain(RISK.text)
  expect(said()).toContain(
    'Projects with Full access have no data guard, and you let agents merge, deploy and publish there: api.',
  )
  expect(said()).toContain('within 15 minutes')
  // A press or a key that was meant for something else, just as it came.
  await press('Use full permission')
  await press('Keep asking me')
  await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(asked).toEqual([])
  expect(document.activeElement?.tagName).not.toBe('BUTTON')
  await notice()
  await read()
  await press('Use full permission')
  expect(asked.slice(1)).toEqual([['settings.set', { fullPermission: true, answerAfter: 15 }]])
})

test('who gave every project Full access before keeps it with that notice, which tells what that is then', async () => {
  const { client, asked } = engine({}, ['permission.begin'])
  const settings = settingsOf({ fullAccess: { ...FULL_ACCESS_DEFAULTS, all: true } })
  const projects = [project('api', { access: 'full' }), project('shop')]
  await draw(createElement(app.FullPermissionNotice, { client, settings, projects }))
  expect(said()).toContain('Every project has Full access, but shop.')
  expect(said()).toContain(FULL_ACCESS_MEANS)
  // Nothing says that it goes, because no press here takes it away.
  expect(said()).not.toContain('goes off by this')
  await read()
  await press('Use Full access')
  expect(asked.slice(1)).toEqual([['settings.set', { fullPermission: true, answerAfter: 15 }]])
})

test('"Keep asking me" is an answer, and Esc is none: it comes again with the next start', async () => {
  const { client, asked } = engine({}, ['permission.begin'])
  const notice = () => draw(createElement(app.FullPermissionNotice, { client, settings: settingsOf(), projects: [] }))
  await notice()
  await read()
  await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(said()).not.toContain(RISK.lead)
  await notice()
  await read()
  asked.length = 0
  await press('Keep asking me')
  expect(asked).toEqual([['settings.set', { fullPermission: false }]])
  expect(said()).not.toContain(RISK.lead)
})

test('Settings tells the risk before it turns it on, and turns it off at once', async () => {
  const { state, asked } = engine()
  const page = async (settings: Settings, projects: Project[] = []) => {
    const holder = await draw(here(settings, createElement(app.WhenToAskPage, { state, settings, projects })).node)
    // An engine from before Full access for every project has these two, from the least to the most.
    const [ask, full, more] = holder.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    if (!full || !ask || more) throw new Error('There are not two ways')
    return { holder, full, ask }
  }
  // Not told yet is as before: agents ask, and the page says what they ask.
  const before = await page(settingsOf())
  expect([before.full.checked, before.ask.checked]).toEqual([false, true])
  expect(before.holder.textContent).toContain('Spending money')
  await act(async () => before.full.click())
  expect(said()).toContain('Let agents work without asking you?')
  expect(asked).toEqual([])
  await read()
  await press('Use full permission')
  expect(asked.splice(0)).toEqual([['settings.set', { fullPermission: true, answerAfter: 15 }]])

  const on = await page(settingsOf({ fullPermission: true, answerAfter: 30 }), [project('api', { access: 'full' })])
  expect([on.full.checked, on.ask.checked]).toEqual([true, false])
  // All of it in detail is there for who opens it.
  await press('All of it in detail', on.holder)
  for (const { title, items } of withFullPermission(settingsOf().askBefore))
    for (const words of [title, ...items]) expect(on.holder.textContent).toContain(words)
  expect(on.holder.textContent).toContain(RISK.lead)
  expect(on.holder.textContent).toContain('you let agents merge, deploy and publish there: api')
  expect(on.holder.textContent).not.toContain('Ask before')
  await act(async () => on.ask.click())
  expect(asked).toEqual([['settings.set', { fullPermission: false }]])
})

test('what the user does not want to be asked about is done then too, and every place says so', async () => {
  const { client, state, asked } = engine()
  const settings = settingsOf({
    fullPermission: true,
    askBefore: { push: false, publish: true, branch: false, backedUp: false, unread: false },
  })
  const words = 'You turned off being asked before pushing to main, merging and deploying, so agents do that too.'
  expect(doneAnyway(settings.askBefore)).toBe(words)
  expect(doneAnyway({ push: false, publish: false })).toBe(
    'You turned off being asked before pushing to main, merging and deploying and before publishing, so agents do that too.',
  )
  expect(doneAnyway({ push: true, publish: true })).toBe('')
  const isNew = { ...settings, fullPermissionBegan: { at: 0, told: false, asks: [] } }
  await draw(createElement(app.FullPermissionNotice, { client, settings: isNew, projects: [] }))
  expect(document.body.textContent).toContain(words)
  const page = await draw(here(settings, createElement(app.WhenToAskPage, { state, settings, projects: [] })).node)
  // Not on the list of what is left out, but with the switch that puts it there again.
  await press('All of it in detail', page)
  expect(page.textContent).not.toContain('What reaches the main branch')
  expect(page.textContent).toContain('Publishing and releasing.')
  const push = page.querySelector<HTMLElement>('[aria-label="Push to main, merge and deploy only when I ask for it"]')
  await act(async () => push?.click())
  expect(asked).toEqual([['settings.set', { askBefore: { ...settings.askBefore, push: true } }]])
})

test('an engine from before it shows the page as it was', async () => {
  const { state } = engine()
  const older = settingsOf()
  delete older.fullPermission
  const holder = await draw(createElement(app.WhenToAskPage, { state, settings: older, projects: [project('shop')] }))
  expect(holder.querySelectorAll('input[type="radio"]')).toHaveLength(0)
  expect(holder.textContent).toContain('Ask before')
  expect(holder.textContent).not.toContain(FULL_PERMISSION)
})

test('one project says otherwise, and This computer only for itself', async () => {
  const [shop, off, computer] = [
    project('shop'),
    project('live', { fullPermission: false }),
    project('This computer', { computer: true }),
  ]
  const on = { fullPermission: true }
  expect([shop, off, computer].map(ownWordOf)).toEqual(['settings', 'off', 'off'])
  expect(wordsFor(on, shop).map(({ label }) => label)).toEqual([
    `As in Settings: ${FULL_PERMISSION}`,
    FULL_PERMISSION,
    ASK_ME_FIRST,
  ])
  expect(wordsFor(on, computer).map(({ word }) => word)).toEqual(['on', 'off'])
  expect((['settings', 'on', 'off'] as const).map(saysOf)).toEqual([null, true, false])
  expect(withOwnWord([shop, off, computer])).toEqual([off, computer])
  expect(detailOf(on, shop)).toContain('never stop for a permission')
  expect(detailOf(on, off)).toContain('stop and ask you')
  expect(detailOf(on, computer)).toContain('it is off unless you turn it on here')
  expect(detailOf(on, project('api', { access: 'full' }))).toContain(
    'no data guard holds them, and they also merge, deploy and publish',
  )

  // Off at once. On only after the risk, unless it is on already.
  const settings = settingsOf({ fullPermission: true })
  const row = async (of: Project) => {
    const shown = here(settings, createElement(app.OwnWordRow, { settings, project: of }))
    await draw(shown.node)
    return shown.change
  }
  const first = await row(shop)
  await press(`As in Settings: ${FULL_PERMISSION}`)
  await press(ASK_ME_FIRST)
  expect(first.mock.calls).toEqual([[shop.id, false]])
  document.body.replaceChildren()

  const second = await row(computer)
  await press(ASK_ME_FIRST)
  const rows = [...document.querySelectorAll('button')].filter((one) => one.textContent === FULL_PERMISSION)
  await act(async () => rows.at(-1)?.click())
  expect(said()).toContain('Let agents of This computer work without asking you?')
  expect(second.mock.calls).toEqual([])
  await read()
  await press('Use full permission')
  expect(second.mock.calls).toEqual([[computer.id, true]])
})

test('the box of a message says where it is on, and leads to the log of its chat and to turning it off', async () => {
  const chip = async (settings: Settings, of: Project) => {
    const what = createElement(app.PermissionChip, { project: of, chatId: 'c' })
    const shown = here(settings, what, (chatId) => isOnIn(chatId, tasksOf(settings, of)))
    return { ...shown, holder: await draw(shown.node) }
  }
  const on = settingsOf({ fullPermission: true })
  const shop = project('shop')
  for (const [settings, of] of [
    [settingsOf(), shop],
    [settingsOf({ fullPermission: false }), shop],
    [on, project('live', { fullPermission: false })],
    [on, project('This computer', { computer: true })],
  ] as const)
    expect((await chip(settings, of)).holder.textContent).toBe('')

  const { holder, askFirst, openLog } = await chip(on, shop)
  expect(holder.textContent).toBe(FULL_PERMISSION)
  await press(FULL_PERMISSION, holder)
  await press('What was done without asking')
  expect(openLog.mock.calls).toEqual([['c']])
  await press(FULL_PERMISSION, holder)
  expect(said()).not.toContain('Full access goes off here too')
  await press('Ask me first in this project')
  expect(askFirst.mock.calls).toEqual([[shop]])
  expect((await chip(settingsOf(), project('own', { fullPermission: true }))).holder.textContent).toBe(FULL_PERMISSION)

  // Who chose Full access finds that word here, and that no guard holds agents, which "Full permission" does not say.
  const api = project('api', { access: 'full' })
  const free = await chip(on, api)
  expect(free.holder.textContent).toBe(FULL_ACCESS_NAME)
  expect(button(FULL_ACCESS_NAME, free.holder).title).toContain('no data guard holds them')
  await press(FULL_ACCESS_NAME, free.holder)
  expect(said()).toContain('Agents here do not stop, and no data guard holds them')
  // With it they would merge and deploy there without asking, so it goes too, and the row says so before the press.
  await press('Full access goes off here too. An agent at work goes on without the data guard until its answer ends.')
  expect(free.askFirst.mock.calls).toEqual([[api]])
})

test('to be asked first in one project takes its Full access before the rest, so that half of it gives nothing', async () => {
  const asks = async (of: Project, refuses: readonly string[] = []) => {
    const { client, asked } = engine({}, refuses)
    await askFirstIn(client, of).catch(() => {})
    return asked
  }
  const [shop, api] = [project('shop'), project('api', { access: 'full' })]
  const first = ['project.fullPermission', { project: api.id, on: false }]
  const guarded = ['project.access', { id: api.id, access: 'guarded' }]
  expect(await asks(shop)).toEqual([['project.fullPermission', { project: shop.id, on: false }]])
  expect(await asks(api)).toEqual([guarded, first])
  expect(await asks(api, ['project.access'])).toEqual([guarded])

  // Where the connection ends between the two, the button says which half was done, and not that nothing was.
  const failed = async (half: boolean) => {
    const holder = await draw(createElement(CutOff, { of: api, half }))
    await press(FULL_ACCESS_NAME, holder)
    await press('Ask me first in this project')
    return holder.querySelector('button')?.title
  }
  expect(await failed(false)).toMatch(/^It could not be changed\./)
  expect(await failed(true)).toMatch(/^Full access is off here now, but agents still do not ask you first\./)
})

/** The button of a message box in a window whose connection ends before anything is done, or once `half` of it is. */
function CutOff({ of, half }: { of: Project; half: boolean }) {
  const [now, setNow] = useState(of)
  const askFirst = async () => {
    if (half) setNow({ ...now, access: 'guarded' })
    throw new Error('The connection ended')
  }
  const { value } = here(settingsOf({ fullPermission: true }), null)
  const chip = createElement(app.PermissionChip, { project: now })
  return createElement(app.PermissionHere, { value: { ...value, askFirst } }, chip)
}

/** One task of a project, with the chat "c". `more`: how it began, and by which automations. */
function tasksOf(settings: Settings, of: Project, more: { automationId?: string; leadChatId?: string } = {}) {
  const tasks = [
    { id: 'w', projectId: of.id, automationId: null, leadChatId: null, ...more },
    { id: 'run', projectId: of.id, automationId: 'asks', leadChatId: null },
  ]
  return {
    ...{ settings, projects: [of], workspaces: tasks },
    chats: [
      { id: 'c', workspaceId: 'w' },
      { id: 'main', workspaceId: 'run' },
    ],
    automations: [
      { id: 'asks', mode: 'ask' },
      { id: 'codes', mode: 'code' },
    ],
  } as unknown as Pick<EngineData, 'settings' | 'projects' | 'workspaces' | 'chats' | 'automations'>
}

test('a task of an automation with "Ask first" says nothing of it, because its agent asks, nor does what it split off', () => {
  const shop = project('shop')
  const isOn = (more: Parameters<typeof tasksOf>[2]) =>
    isOnIn('c', tasksOf(settingsOf({ fullPermission: true }), shop, more))
  expect(isOn({})).toBe(true)
  expect(isOn({ automationId: 'codes' })).toBe(true)
  expect(isOn({ automationId: 'asks' })).toBe(false)
  expect(isOn({ leadChatId: 'main' })).toBe(false)
  // One that was removed since: what the user chose for it is not known here.
  expect(isOn({ automationId: 'gone' })).toBe(false)
  expect(isOnIn('another', tasksOf(settingsOf({ fullPermission: true }), shop))).toBe(false)
})

test('a question says what becomes of it without an answer, and never that nothing happens before one', async () => {
  const options = (...labels: string[]) =>
    labels.map((label) => ({ label: label.replace('*', ''), description: null, recommended: label.endsWith('*') }))
  const note = (labels: string[], { minutes = 15 as number | null, full = true, multiple = false } = {}) =>
    unansweredNote({ options: options(...labels), multiple } as Pick<Decision, 'options' | 'multiple'>, {
      minutes,
      full,
    })
  expect(note(['Inter', 'Geist'])).toBe('Without an answer in 15 minutes, its agent decides it itself.')
  expect(note(['Inter*', 'Geist'])).toBe('Without an answer in 15 minutes, its agent goes on with what it recommends.')
  // Two of which only one can be: what it recommends is not clear.
  expect(note(['Inter*', 'Geist*'])).toContain('decides it itself')
  expect(note(['Inter*', 'Geist*'], { multiple: true })).toContain('what it recommends')
  expect(note(['Try again', LEAVE_IT], { minutes: 1 })).toBe('Without an answer in a minute, Vecdo leaves it as it is.')
  // Without full permission only what the agent recommends goes on, and only where the user wants that.
  expect(note(['Inter', 'Geist'], { full: false })).toBe(null)
  expect(note(['Inter*', 'Geist'], { full: false })).toContain('what it recommends')
  expect(note(['Inter*', 'Geist'], { minutes: null })).toBe(null)

  const decision = {
    ...{ id: 'd', chatId: 'c', category: 'question', title: 'Which font?', detail: null, about: null, also: [] },
    ...{ options: options('Inter', 'Geist'), multiple: false, createdAt: 0, bot: null, backup: null, trash: null },
  } as unknown as Decision
  const card = createElement(app.DecisionCard, {
    ...{ decision, account: 'Saya', task: 'Pick a font', position: 1, count: 1 },
    ...{ onMove: () => {}, onAnswer: async () => true },
  })
  const settings = settingsOf({ fullPermission: true, answerAfter: 15 })
  const free = await draw(here(settings, card, () => true).node)
  expect(free.textContent).toContain(
    'Pick one, then Send. Without an answer in 15 minutes, its agent decides it itself.',
  )
  const asks = await draw(here(settings, card).node)
  expect(asks.textContent).toContain('Pick one, then Send. Nothing goes before that.')
})

test('the first launch has neither of the two chosen, tells the risk of full permission, and keeps what the user says', async () => {
  const claude = { family: 'claude', path: '/bin/claude', version: '2.1.0' }
  const shop = { name: 'shop', path: '/Users/me/shop', worktrees: 0, families: ['claude'], chats: 2, projectId: null }
  const start = async (choose: string | null, settings: Partial<Settings>) => {
    const { client, asked } = engine({
      'agent.list': [{ ...claude, defaultLogin: { signedIn: true, email: null, plan: 'Max' } }],
      'import.scan': [{ ...shop, lastUsedAt: 1 }],
      'git.find': { path: '/usr/bin/git', getting: null },
      ...{ 'account.list': [], 'project.add': { id: 'shop' }, 'settings.get': settings },
    })
    const holder = await draw(createElement(app.FirstLaunch, { client, onDone: () => {}, onLook: () => {} }))
    await read()
    const words = holder.textContent ?? ''
    const waits = holder.querySelector<HTMLButtonElement>('button[data-main]')?.disabled
    const row = [...holder.querySelectorAll('label')].find((one) => choose && one.textContent?.startsWith(choose))
    await act(async () => row?.querySelector('input')?.click())
    const after = holder.textContent ?? ''
    await press('Start', holder)
    return { words, waits, after, sent: asked.find(([method]) => method === 'settings.set')?.[1] }
  }
  const askBefore = { push: true, publish: true, branch: false }
  const full = await start(FULL_PERMISSION, settingsOf({ cliSetupDone: false, askBefore }))
  // Nobody has it who did not say so, and Start waits for one of the two.
  expect(full.waits).toBe(true)
  expect(full.words).toContain('Recommended')
  expect(full.words).not.toContain(RISK.lead)
  expect(full.after).toContain(RISK.lead)
  expect(full.after).not.toContain('Deletes files or data')
  // Who begins knows at once when they are needed, before they take "by themselves" for more than it is.
  for (const { text } of stillYours(settingsOf())) expect(full.after).toContain(text)
  expect(full.sent).toEqual({ askBefore, fullPermission: true, answerAfter: 15, cliSetupDone: true })

  const ask = await start(ASK_ME_FIRST, settingsOf({ cliSetupDone: false, askBefore }))
  expect(ask.after).toContain('Deletes files or data')
  for (const words of [RISK.lead, 'you do that yourself']) expect(ask.after).not.toContain(words)
  expect(ask.sent).toEqual({ askBefore, fullPermission: false, cliSetupDone: true })

  const older = await start(null, { askBefore })
  expect(older.waits).toBe(false)
  expect(older.words).toContain('Ask me before an agent')
  expect(older.words).not.toContain(FULL_PERMISSION)
  expect(older.sent).toEqual({ askBefore, cliSetupDone: true })
})

test('the sidebar counts what is set aside beside what waits, in as little room as there is', () => {
  const count = (waiting: number, aside: number) => boxCount({ waiting, aside })
  expect(count(0, 0)).toBe('0')
  expect(count(2, 0)).toBe('2')
  // Nothing waits: a 0 beside it would only take the room of its words.
  expect(count(0, 4)).toBe('4 set aside')
  expect(count(2, 4)).toBe('2 · 4 aside')
  expect(count(35, 4)).toBe('35 · 4 aside')
})

test('no words say that agents ask where they do not, or that a guard holds them where none does', () => {
  const on = { fullPermission: true }
  const [guarded, open] = [project('shop'), project('api', { access: 'full' })]
  expect(fullAccessIs(on, open)).toContain('nothing is asked')
  expect(fullAccessIs(on, open)).not.toContain('still asked')
  expect(fullAccessIs({ fullPermission: false }, open)).toContain('still asked')
  // Where nothing holds back what pays, nobody reads that money is left out or asked about.
  for (const words of [fullAccessIs(on, open), detailOf(on, open)]) {
    expect(words).toContain('Nothing holds back what pays.')
    expect(words).not.toContain('money')
  }
  expect(fullAccessIs({ fullPermission: false }, open)).toContain('spending with an API key that has no monthly budget')
  expect(unguardedWords([open])).toContain('Nothing holds back what pays there either.')
  expect(fullAccessIs(on, guarded)).not.toContain('ask you')
  const computer = project('This computer', { computer: true })
  expect(onComputerWords(on, computer)).toContain('asks before it changes it')
  expect(onComputerWords(on, { ...computer, fullPermission: true })).toContain('without asking')
  expect(onComputerWords(on, null)).toContain('asks before it changes it')
  // This computer has no data guard of a project to name, and many projects are not all named.
  expect(unguardedWords([guarded, { ...computer, access: 'full' }])).toBe('')
  expect(namesOf(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ name })))).toBe('a, b, c and 3 more')
  expect(namesOf(['a', 'b', 'c', 'd'].map((name) => ({ name })))).toBe('a, b, c and d')
})
