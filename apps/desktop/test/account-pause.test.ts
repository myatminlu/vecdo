// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, ChatEvent, TurnEvent } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { AccountsPage } from '../src/renderer/accounts/AccountsPage.tsx'
import { PauseAt } from '../src/renderer/accounts/PauseAt.tsx'
import { leftLabel, resolvePicked } from '../src/renderer/composer/choice.ts'
import { PauseMark } from '../src/renderer/parts/parts.tsx'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { transcript } from '../src/renderer/task/transcript.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.restoreAllMocks()
})

const MINUTE = 60_000
const NOW = new Date(2026, 11, 17, 15, 0).getTime()
const RESETS = new Date(2026, 11, 19, 9, 0).getTime()

const saya = (extra: Partial<Account> = {}): Account => ({
  ...{ id: 'saya', family: 'claude', label: 'Saya', home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, checkedAt: NOW, removedAt: null, pause: null },
  info: {
    ...{ signedIn: true, email: null, plan: 'Max' },
    models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: [], defaultEffort: null }],
    limits: [{ period: 'week', model: null, usedPercent: 66, resetsAt: RESETS, minutes: 10_080 }],
  },
  ...extra,
})

/** An engine that keeps what it is asked, and says no with `refuses`. */
function engine(refuses?: string) {
  const asked: unknown[] = []
  const request = async (method: string, params: unknown) => {
    if (method === 'agent.list') return []
    asked.push([method, params])
    if (refuses) throw new Error(refuses)
  }
  return { asked, client: { request } as unknown as EngineClient }
}

async function show(element: ReactElement) {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(element))
  return root
}

/** What the open dialog has, and what a user does in it. */
function inDialog() {
  const box = () => {
    const found = document.querySelector<HTMLElement>('[role="dialog"]')
    if (!found) throw new Error('no dialog')
    return found
  }
  const choices = () =>
    [...box().querySelectorAll('label')].map((label) => {
      const input = label.querySelector('input') as HTMLInputElement
      return { words: label.textContent, input }
    })
  const choice = (words: string) => {
    const found = choices().find((one) => one.words?.startsWith(words))
    if (!found) throw new Error(`no "${words}" in: ${box().textContent}`)
    return found.input
  }
  const submit = () => box().querySelector('button[type="submit"]') as HTMLButtonElement
  const stop = () => box().querySelector('[role="switch"]') as HTMLButtonElement
  const fields = () => [...box().querySelectorAll<HTMLInputElement>('input[type="date"], input[type="time"]')]
  return {
    ...{ choice, submit, stop, fields, text: () => box().textContent ?? '' },
    words: () => choices().map((one) => one.words),
    chosen: () => choices().find(({ input }) => input.checked)?.words,
    stops: () => stop().getAttribute('aria-checked') === 'true',
    press: (button: HTMLElement) => act(async () => button.click()),
    type: (at: number, value: string) =>
      act(async () => {
        const field = fields()[at] as HTMLInputElement
        // As the browser does it, so that React hears of it.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }),
  }
}

async function dialog(account = saya(), of: { working?: number; moves?: boolean; refuses?: string } = {}) {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const { asked, client } = engine(of.refuses)
  const closed = vi.fn()
  const props = { client, account, working: of.working ?? 2, moves: of.moves ?? true, now: NOW, onClose: closed }
  await show(createElement(PauseAt, props))
  return { asked, closed, ...inDialog() }
}

test('the dialog begins shortly before the reset, and its button says when', async () => {
  const shown = await dialog()
  expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe('Pause Saya')
  expect(shown.words()).toEqual([
    'Before this week resets15 minutes before, and moves with the resetSat 8:45 am',
    'Now',
    'At a date and time',
  ])
  expect(shown.choice('Before this week resets').checked).toBe(true)
  // The keyboard begins at what is chosen, and there are no fields that nobody asked for.
  expect(document.activeElement).toBe(shown.choice('Before this week resets'))
  expect(shown.fields()).toEqual([])
  expect(shown.stops()).toBe(true)
  expect(shown.text()).toContain('2 tasks now. They go on with another account.')
  expect(shown.text()).toContain('While it is paused,only you can choose it.')
  expect(shown.submit().textContent).toBe('Pause Sat 8:45 am')
  await shown.press(shown.submit())
  expect(shown.asked).toEqual([
    [
      'account.pause',
      { id: 'saya', pause: { from: RESETS - 15 * MINUTE, until: null, beforeReset: 15 * MINUTE, stop: true } },
    ],
  ])
  expect(shown.closed).toHaveBeenCalledOnce()
})

test('now lets what works finish, unless the user wants it stopped', async () => {
  const shown = await dialog(saya(), { moves: false, working: 1 })
  expect(shown.text()).toContain('1 task now. It stops and waits for Continue.')
  await shown.press(shown.choice('Now'))
  expect(shown.submit().textContent).toBe('Pause now')
  expect(shown.stops()).toBe(false)
  expect(shown.text()).toContain('1 task now. It finishes its work on this one.')
  await shown.press(shown.stop())
  expect(shown.text()).toContain('It stops and waits for Continue.')
  await shown.press(shown.submit())
  expect(shown.asked).toEqual([['account.pause', { id: 'saya', pause: { from: NOW, until: null, stop: true } }]])
})

test('a date and time has its fields, and one that has passed cannot be chosen', async () => {
  const shown = await dialog(saya(), { working: 0 })
  await shown.press(shown.choice('At a date and time'))
  expect(shown.fields().map(({ value }) => value)).toEqual(['2026-12-19', '08:45'])
  expect(shown.text()).toContain('Nothing works on it now.')
  await shown.type(0, '2026-12-17')
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('This time has passed. Choose a later one.')
  expect(shown.fields().map((field) => field.getAttribute('aria-invalid'))).toEqual(['true', 'true'])
  expect(shown.submit()).toMatchObject({ disabled: true, textContent: 'Pause' })
  await shown.type(1, '22:30')
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(shown.submit()).toMatchObject({ disabled: false, textContent: 'Pause 10:30 pm' })
  await shown.press(shown.submit())
  const from = new Date(2026, 11, 17, 22, 30).getTime()
  expect(shown.asked).toEqual([['account.pause', { id: 'saya', pause: { from, until: null, stop: true } }]])
})

test('without a known reset it begins with now, and a refusal of the engine stays in the dialog', async () => {
  const shown = await dialog(saya({ info: null }), { refuses: 'No such account.' })
  expect(shown.choice('Before this week resets').disabled).toBe(true)
  expect(shown.text()).toContain('Its CLI has not said when that is')
  expect(shown.chosen()).toBe('Now')
  await shown.press(shown.submit())
  expect(shown.text()).toContain('No such account.')
  expect(shown.closed).not.toHaveBeenCalled()
})

test('an API key has no week, so it has only now and a date and time', async () => {
  const shown = await dialog(saya({ kind: 'key', budget: 50, info: null }))
  expect(shown.words()).toEqual(['Now', 'At a date and time'])
  expect(shown.chosen()).toBe('Now')
})

test('changing a pause begins with what is set', async () => {
  const from = new Date(2026, 11, 18, 7, 30).getTime()
  const shown = await dialog(saya({ pause: { from, until: null, stop: false } }))
  expect(shown.chosen()).toBe('At a date and time')
  expect(shown.fields().map(({ value }) => value)).toEqual(['2026-12-18', '07:30'])
  expect(shown.stops()).toBe(false)
  expect(shown.submit().textContent).toBe('Pause Fri 7:30 am')
})

/** The Accounts page with one account that can go on in the place of another, and how its rows and menus are used. */
async function page(account: Account) {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const { asked, client } = engine()
  const yec = saya({ id: 'yec', label: 'YEC' })
  const work = { status: 'running', lastTurn: { accountId: 'saya', model: 'opus' } }
  const data = { accounts: [account, yec], chats: [work], settings: { autoSwitch: true } } as unknown as EngineData
  const state = { client, checkLogins: async () => {} } as unknown as EngineState
  await show(createElement(AccountsPage, { state, data, adding: false, onAdding: () => {} }))
  const more = document.querySelector('[aria-label="More for Saya"]') as HTMLButtonElement
  const press = (button: Element | null | undefined) => act(async () => (button as HTMLElement).click())
  const items = () => [...document.querySelectorAll('[role="menuitem"]')]
  return {
    ...{ asked, more, press, items },
    row: () => more.parentElement?.parentElement as HTMLElement,
    open: () => press(more),
    item: (words: string) => press(items().find(({ textContent }) => textContent?.startsWith(words))),
  }
}
const RESUMED = [['account.pause', { id: 'saya', pause: null }]]

test('a paused account says so beside its name, and still what is left', async () => {
  const shown = await page(saya({ pause: { from: NOW - 1, until: null } }))
  expect(shown.row().textContent).toContain('SayaPausedResumeMax plan34%resets Sat 9:00 am34%1')
  expect(shown.row().querySelector('[aria-label="Working: 1"]')).not.toBeNull()
  await shown.open()
  expect(shown.items().map(({ textContent }) => textContent)).toContain('Resume')
  expect(shown.items().some(({ textContent }) => textContent?.includes('Pause'))).toBe(false)
  await shown.press([...shown.row().querySelectorAll('button')].find(({ textContent }) => textContent === 'Resume'))
  expect(shown.asked).toEqual(RESUMED)
  expect(document.activeElement).toBe(shown.more)
})

test('a pause to come is taken back beside the name, and changed or taken back in the menu', async () => {
  const pause = { from: RESETS - 15 * MINUTE, until: null, beforeReset: 15 * MINUTE, stop: true }
  const shown = await page(saya({ pause }))
  expect(shown.row().textContent).toContain('SayaPauses Sat 8:45 amMax plan34%')
  expect(shown.row().querySelector('[title^="Its agents stop then"]')?.getAttribute('title')).toContain(
    'go on with another account',
  )
  await shown.press(shown.row().querySelector('[aria-label="Do not pause it"]'))
  expect(shown.asked).toEqual(RESUMED)
  await shown.open()
  expect(shown.items().map(({ textContent }) => textContent)).toEqual([
    ...['Rename', 'Refresh this account', 'Sign in again', 'Give it a folder of its own'],
    ...['Change the pause…Sat 8:45 am', 'Do not pause it', 'Remove (it works on a task)'],
  ])
  await shown.item('Change the pause…')
  expect(inDialog().choice('Before this week resets').checked).toBe(true)
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(shown.more)
})

test('while its name is changed, a paused account shows its plan in the place of the pause', async () => {
  const shown = await page(saya({ pause: { from: NOW - 1, until: null } }))
  // What gives the second line to the pause in a narrow window, where the plan is hidden for it.
  const given = () => shown.row().querySelector('div[data-pause]')
  expect(given()).not.toBeNull()
  await shown.open()
  await shown.item('Rename')
  expect(shown.row().querySelector('[aria-label="Name of the account"]')).not.toBeNull()
  expect(given()).toBeNull()
  expect(shown.row().textContent).toContain('Max plan')
  expect(shown.row().textContent).not.toContain('Paused')
})

test('an account that is not paused has one entry for it, which opens the dialog', async () => {
  const shown = await page(saya())
  expect(shown.row().textContent).not.toContain('Pause')
  await shown.open()
  expect(shown.items().filter(({ textContent }) => textContent?.includes('Pause'))).toHaveLength(1)
  await shown.item('Pause…')
  expect(inDialog().text()).toContain('1 task now. It goes on with another account.')
})

test('where an account is chosen, a paused one has only a small mark, with words for screen readers', () => {
  const mark = renderToStaticMarkup(createElement(PauseMark))
  expect(mark).toContain('role="img" aria-label="Paused: only you choose it" title="Paused: only you choose it"')
  expect(mark.replace(/<[^>]*>/g, '')).toBe('')
})

test('a paused account can still be chosen by hand, with what is left on it', () => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const account = saya({ pause: { from: NOW - 1, until: null } })
  expect(resolvePicked({ accountId: 'saya', model: 'opus', effort: null }, [account])).toMatchObject({ account })
  expect(leftLabel(account, 'opus')).toEqual({ text: '34%', low: false })
})

const event = (seq: number, turnId: string, event: TurnEvent): ChatEvent => ({
  ...{ chatId: 'c', turnId, seq, at: NOW, event },
})
const started = (accountId: string, extra: object = {}) =>
  ({ type: 'turn.started', id: 'm', text: 'Go', accountId, model: 'opus', effort: null, ...extra }) as TurnEvent
const NAMES: Record<string, string> = { saya: 'Saya', yec: 'YEC' }
const chatOf = (events: ChatEvent[]) =>
  renderToStaticMarkup(
    createElement(Conversation, {
      ...{ blocks: transcript(events), turn: null, folder: null, skills: [] },
      nameOf: (id: string) => ({ name: NAMES[id] ?? id, account: null }),
      onContinue: () => {},
      onOpenSkill: () => {},
    }),
  )

test('the chat says which account went on in the place of a paused one', () => {
  const chat = chatOf([
    event(1, 't1', started('saya')),
    event(2, 't1', { type: 'turn.paused', by: 'account', kept: 0 }),
    event(3, 't2', started('yec', { movedFrom: 'saya', byVecdo: true, resumed: true })),
  ])
  expect(chat).toContain('Paused, because its account is paused,')
  expect(chat).toContain('Saya is paused. YEC went on at 3:00 pm from where it stopped.')
  expect(chat).not.toContain('>Continue<')
})

test.each([
  ['that no other account can', { needsYou: true, stays: true }],
  ['that the user paused it themselves', { stays: true }],
  ['something else of Vecdo', {}],
] as const)('a task that stays paused keeps its Continue when a note after it says %s', (text, more) => {
  const chat = chatOf([
    event(1, 't1', started('saya')),
    event(2, 't1', { type: 'turn.paused', by: 'account', kept: 0 }),
    event(3, 't1', { type: 'notice', text, ...more }),
  ])
  expect(chat).toContain(text)
  expect(chat).toContain('Continue')
})
