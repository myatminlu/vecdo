// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type AccountInfo,
  BOT_DEFAULTS,
  type BotSettings,
  type Chat,
  type ChatEvent,
  type Settings,
  type Turn,
  type TurnEvent,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { act, createElement, createRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import {
  budgetEnded,
  budgetMeans,
  keyState,
  lineOf,
  mostWith,
  resetOf,
  typedBudget,
  usedUpWords,
} from '../src/renderer/accounts/plan.ts'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import { keyWord } from '../src/renderer/bot/plan.ts'
import type { Member } from '../src/renderer/shell/lead.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { goesOnWith, limitMove, limitTitle, movesTo, saysOfKey } from '../src/renderer/task/moving.ts'
import { transcript } from '../src/renderer/task/transcript.ts'

// An API key and its budget for a month, as the owner decided on 2026-12-28: as far as the budget nobody is asked, at the
// end of it the tasks stop at a safe point, and only the user ticks a key for Vecdo Bot or changes a budget. The engine
// decides all of that; here is what the app says of it, and what the user can do about it right where it stands.

const load = async () => ({
  ...(await import('../src/renderer/accounts/AccountsPage.tsx')),
  ...(await import('../src/renderer/accounts/BudgetField.tsx')),
  ...(await import('../src/renderer/bot/Board.tsx')),
  ...(await import('../src/renderer/composer/LimitsMenu.tsx')),
  ...(await import('../src/renderer/settings/AgentsPage.tsx')),
  ...(await import('../src/renderer/settings/UsagePage.tsx')),
  ...(await import('../src/renderer/settings/VecdoBotPage.tsx')),
  ...(await import('../src/renderer/task/Conversation.tsx')),
  ...(await import('../src/renderer/task/LimitCard.tsx')),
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
  Element.prototype.scrollIntoView = () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

/** 10:00 am of a day in December, here. */
const NOW = new Date(2026, 11, 30, 10, 0).getTime()

const account = (label: string, more: Partial<Account> = {}): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label, home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null, info: null },
  ...more,
})
const keyOf = (label: string, budget: number | null, spent: number, more: Partial<Account> = {}) =>
  account(label, { kind: 'key', budget, spent, ...more })
/** One more step could have cost more than the rest of it, so the engine stopped its tasks and said so. */
const usedUp = (label: string, budget: number, spent: number) =>
  keyOf(label, budget, spent, { budgetTold: { part: 100, at: NOW - 1000, month: 0, budget } })
const login = (label: string, left: number, family: Account['family'] = 'claude') =>
  account(label, {
    family,
    info: {
      ...{ signedIn: true, email: null, plan: 'Max', limitsAt: Date.now() },
      models: [{ id: `${family}-model`, name: family, isDefault: true, efforts: [], defaultEffort: null }],
      limits: [
        { period: 'week', model: null, usedPercent: 100 - left, resetsAt: Date.now() + 86_400_000, minutes: 10_080 },
      ],
    } as unknown as AccountInfo,
  })

/** A task whose last turn a limit stopped, or that finished. */
const task = (title: string, by: Account, stopped = true): Task => {
  const id = crypto.randomUUID()
  const lastTurn = {
    ...{ accountId: by.id, model: 'opus', effort: 'high', status: stopped ? 'failed' : 'finished' },
    failure: stopped ? { reason: 'limit', message: '' } : null,
  } as unknown as Turn
  return {
    workspace: { id, name: title, archivedAt: null } as unknown as Workspace,
    chat: { id: crypto.randomUUID(), workspaceId: id, title, lastTurn, status: 'finished' } as unknown as Chat,
  }
}
const members = (...tasks: Task[]) => tasks.map((one, index) => ({ task: one, number: index + 1 }) as unknown as Member)
const settings = { defaults: {}, splitDefaults: {}, autoSwitch: false } as unknown as Settings

// ---- What it says ----

test('the budget that the user types: with a sign, a thousands separator, a comma or Burmese digits, and never too much', () => {
  const says = ['20', ' $20 ', '7.5', '7,50', '1,000', '1,000.25', '၂၀', '$ ၁၂.၅၀', '0.01', '100000', '12.349']
  expect(says.map(typedBudget)).toEqual([20, 20, 7.5, 7.5, 1000, 1000.25, 20, 12.5, 0.01, 100_000, 12.34])
  // Nothing, less than nothing, more than the engine takes, and words are no amount: nothing is guessed.
  const not = ['', ' ', '0', '0.001', '-5', '100001', '1e9', 'twenty', '20 a month', '1.2.3', '1,00,0', 'Infinity']
  for (const typed of not) expect(typedBudget(typed), typed).toBeNull()
})

test('under the field of a budget stands what it means now, also when more than that is spent already', () => {
  expect(budgetMeans({ spent: 7.556 }, 20)).toBe('$12.44 is left for this month then, and nobody is asked for it.')
  // One nought too many is seen while it is typed.
  expect(budgetMeans({ spent: 0 }, 2000)).toBe('$2,000 is left for this month then, and nobody is asked for it.')
  expect(budgetMeans({ spent: 7.5 }, 5)).toBe('$7.50 is spent this month already, so its tasks stop at a safe point.')
  expect(budgetMeans({ spent: 7.5 }, null)).toBeNull()
})

test('at the end of a budget the amounts and the day of the new one stand there, and why nothing goes on by itself', () => {
  expect(budgetEnded(usedUp('Work key', 20, 19.108), NOW)).toEqual({
    text: '$19.10 of $20 spent · starts again on 1 January',
    more: expect.stringMatching(
      /nothing is lost\. It does not go on with this key by itself, also not in the new month\./,
    ),
  })
  expect(usedUpWords(NOW)).toMatch(/^Used up until 1 January\. .*nothing is lost\.$/)
})

test('what the switch of Vecdo Bot may cost at most: all that is left of the ticked keys, and nothing of the others', () => {
  const [work, shop, none] = [keyOf('Work key', 40, 19.6), keyOf('Shop key', 12, 9.8), keyOf('Old key', null, 3)]
  const ended = usedUp('Client key', 5, 4.5)
  const keys = [work, shop, none, ended]
  expect(mostWith(keys, [work.id])).toBe('$20.40')
  expect(mostWith(keys, [work.id, shop.id])).toBe('$22.60')
  // What an agent left over at the end of a budget is not spent any more, and a key without a budget has no amount.
  expect(mostWith(keys, [ended.id, none.id])).toBeNull()
  expect(mostWith(keys, [])).toBeNull()
})

test('to tick or pick a key: always the amounts, amber once 80% is spent, and why nothing starts on it', () => {
  expect(keyState(keyOf('Work key', 20, 7.6), NOW)).toEqual({
    ...{ text: '$12.40 of $20 left this month', low: false, closed: false, why: null },
  })
  expect(keyState(keyOf('Work key', 20, 16), NOW)).toMatchObject({ low: true, closed: false, why: null })
  expect(keyState(usedUp('Work key', 20, 19.1), NOW)).toEqual({
    ...{ text: '$0.90 of $20 left this month', low: true, closed: true, why: 'Used up until 1 January' },
  })
  expect(keyState(keyOf('Work key', null, 3), NOW)).toEqual({
    ...{ text: 'No monthly budget', low: false, closed: true, why: null },
  })
  const paused = keyOf('Work key', 20, 0, { pause: { from: NOW - 1, until: null } })
  expect(keyState(paused, NOW)).toMatchObject({ text: '$20 of $20 left this month', closed: true, why: 'Paused' })
})

test('the line of a key without a budget has no bars, and one that is used up is low', () => {
  expect(lineOf(keyOf('Work key', null, 3), [], NOW)).toMatchObject({
    ...{ plan: 'No monthly budget', bars: 0, left: 'Asks', resets: 'before it spends', low: false },
  })
  expect(lineOf(usedUp('Work key', 20, 19.1), [], NOW)).toMatchObject({
    ...{ plan: 'Up to $20 a month', bars: 1, left: '$0.90', resets: 'resets 1 January', low: true },
  })
  expect(lineOf(keyOf('Work key', 20, 25), [], NOW)).toMatchObject({ bars: 0, left: '$0', low: true })
  expect(resetOf(keyOf('Work key', null, 3), null, NOW)).toBe('—')
  expect(resetOf(keyOf('Work key', 20, 3), null, NOW)).toBe('Jan 1')
})

test('the board says of a ticked key what is left of how much, and why nothing new starts on it', () => {
  expect(keyWord({ left: 12.409, budget: 20, closed: null })).toEqual({
    ...{ text: '$12.40 of $20 left', percent: expect.closeTo(62, 0), low: false, why: null },
  })
  expect(keyWord({ left: 4, budget: 20, closed: null })).toMatchObject({ low: true, why: null })
  expect(keyWord({ left: 0.9, budget: 20, closed: 'has used up its budget for this month' })).toEqual({
    ...{ text: '$0.90 of $20 left', percent: expect.closeTo(4.5, 1), low: true },
    why: 'It has used up its budget for this month',
  })
  expect(keyWord({ left: null, budget: null, closed: 'has no budget' })).toMatchObject({
    ...{ text: 'No budget', percent: null, low: true },
  })
})

// ---- At the end of a budget ----

test('at the end of its budget a key is not offered, but what to do about it, also when no login has anything left', () => {
  const key = usedUp('Work key', 20, 19.1)
  const [saya, empty] = [login('Saya', 60), login('Empty', 0)]
  const chat = task('Checkout', key)
  const move = limitMove(chat, [], [key, saya, empty], settings)
  expect(move?.key).toBe(key)
  expect(move?.to.map(({ account: to }) => to.label)).toEqual(['Saya'])
  expect(move && limitTitle(move)).toBe('Work key has used its budget for this month')
  const alone = limitMove(chat, [], [key, empty], settings)
  expect(alone).toMatchObject({ key, to: [] })
  // A login that is used up stands there for nobody.
  expect(limitMove(task('Checkout', empty), [], [key, empty], settings)).toBeNull()
})

test('once the user raised the budget, the key is offered first, with its own model, and only for what worked on it', () => {
  // Raised just now, so nothing is told of this budget yet. The engine has not looked at the key, so no model is known.
  const key = keyOf('Work key', 60, 19.1)
  const [saya, full] = [login('Saya', 0), login('Personal', 90)]
  const [first, second] = [task('Checkout', key), task('Write the tests', saya)]
  const move = limitMove(first, members(second), [key, saya, full], settings)
  if (!move) throw new Error('Nothing stopped')
  expect(move.key).toBeNull()
  expect(move.to.map(({ account: to }) => to.label)).toEqual(['Work key', 'Personal'])
  expect(movesTo(move, key).map(({ name }) => name)).toEqual(['This chat'])
  expect(movesTo(move, full).map(({ name }) => name)).toEqual(['This chat', '1 · Write the tests'])
  const [own] = movesTo(move, key)
  expect(own && goesOnWith(own, key, settings)).toEqual({ model: 'opus', effort: 'high' })
  expect(limitTitle(move)).toBe('Work key and Saya reached the limit')
  // A key that never worked here is not offered, whatever it has left, and neither is one without a budget.
  const other = keyOf('Other key', 100, 0)
  expect(limitMove(first, [], [key, other], settings)?.to.map(({ account: to }) => to.label)).toEqual(['Work key'])
  expect(limitMove(task('Checkout', other), [], [{ ...other, budget: null }], settings)).toBeNull()
})

test('a login at its limit and a key at the end of its budget are both named for what they are', () => {
  const [key, second] = [usedUp('Work key', 20, 19.1), usedUp('Shop key', 5, 5)]
  const saya = login('Saya', 0)
  const move = limitMove(task('A', key), members(task('B', saya), task('C', second)), [key, second, saya], settings)
  expect(move && limitTitle(move)).toBe(
    'Work key and Shop key have used their budget for this month, and Saya reached the limit',
  )
  // One of them after the other: once the first has room again, the card is about the next one.
  expect(move?.key).toBe(key)
})

test('the card speaks for the note of a chat only where it is about the key of that chat itself', () => {
  const [key, saya, full] = [usedUp('Work key', 20, 19.1), login('Saya', 0), login('Personal', 90)]
  const says = (chat: Task, ...others: Task[]) => {
    const move = limitMove(chat, members(...others), [key, saya, full], settings)
    return move && saysOfKey(move, chat.chat.id)
  }
  expect(says(task('A', key))).toBe(true)
  // Also once the user has raised the budget, when it says how much there is.
  const raised = { ...key, budget: 60, budgetTold: null }
  const chat = task('A', raised)
  const move = limitMove(chat, [], [raised], settings)
  expect(move && saysOfKey(move, chat.chat.id)).toBe(true)
  // A limit of a login stopped this one, and the key one of its tasks: what this chat waits for the card does not say.
  expect(says(task('A', saya), task('B', key))).toBe(false)
  expect(says(task('A', key, false), task('B', key))).toBe(false)
})

// ---- On the screen ----

/** A client that writes down what is asked of the engine, and says no with `refuses`. */
function engine(refuses: { why: string | null } = { why: null }, answers: Record<string, unknown> = {}) {
  const asked: [string, unknown][] = []
  const client = {
    onTerminal: () => {},
    watch: async () => {},
    unwatch: async () => {},
    request: async (method: string, params: unknown) => {
      if (method === 'agent.list') return []
      asked.push([method, params])
      if (refuses.why) throw new Error(refuses.why)
      return answers[method] ?? null
    },
  } as unknown as EngineClient
  return { client, asked, refuses }
}

async function draw(what: ReactNode) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return { holder, again: (next: ReactNode) => act(async () => root.render(next)) }
}
const buttons = (within: ParentNode = document.body) => [...within.querySelectorAll('button')]
const button = (words: string, within: ParentNode = document.body) => {
  const found = buttons(within).find((one) => one.textContent?.trim() === words)
  if (!found) throw new Error(`No button "${words}" in: ${(within as Element).textContent}`)
  return found
}
const click = (one: HTMLElement) => act(async () => one.click())
const budgetField = () => {
  const found = document.querySelector<HTMLInputElement>('input[aria-label^="Monthly budget of"]')
  if (!found) throw new Error('No field for a budget')
  return found
}
const type = (words: string) =>
  act(async () => {
    const field = budgetField()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, words)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
const press = (key: string) =>
  act(async () => budgetField().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
const submit = () =>
  act(async () => budgetField().form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))

test('the field of a budget saves with Return, says what it means while the user types, and takes no amount that is none', async () => {
  const { client, asked } = engine()
  const closed: boolean[] = []
  const key = keyOf('Work key', 20, 7.5)
  const field = { client, account: key, onClose: (saved: boolean) => closed.push(saved) }
  const { holder } = await draw(createElement(app.BudgetField, field))
  expect(budgetField().value).toBe('20')
  expect(document.activeElement).toBe(budgetField())
  expect(holder.textContent).toContain('$12.50 is left for this month then, and nobody is asked for it.')
  await type('5')
  expect(holder.textContent).toContain('$7.50 is spent this month already')
  await type('a lot')
  expect(button('Save').disabled).toBe(true)
  expect(budgetField().getAttribute('aria-invalid')).toBe('true')
  // Return does not save it either.
  await submit()
  expect(asked).toEqual([])
  await type('၅၀')
  await submit()
  expect(asked).toEqual([['account.change', { id: key.id, budget: 50 }]])
  expect(closed).toEqual([true])
})

test('Esc leaves the budget as it was and closes nothing else, and a refusal of the engine stays in the field', async () => {
  const { client, asked, refuses } = engine({ why: 'An app of yours has to say yes to it.' })
  const closed: boolean[] = []
  const above = vi.fn((_: KeyboardEvent) => {})
  // Like the dialog of Settings, which closes with Esc, but not with one that the field took.
  window.addEventListener('keydown', above)
  unmounts.push(() => window.removeEventListener('keydown', above))
  const key = keyOf('Work key', null, 0)
  const field = { client, account: key, onClose: (saved: boolean) => closed.push(saved) }
  await draw(createElement(app.BudgetField, field))
  // One that has none begins with what a new key begins with.
  expect(budgetField().value).toBe('20')
  await submit()
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('An app of yours has to say yes to it.')
  expect(closed).toEqual([])
  // What the user types next takes the refusal away, and it can be sent again.
  await type('30')
  expect(document.querySelector('[role="alert"]')).toBeNull()
  refuses.why = null
  await submit()
  expect(asked).toEqual([
    ['account.change', { id: key.id, budget: 20 }],
    ['account.change', { id: key.id, budget: 30 }],
  ])
  await press('Escape')
  expect(closed).toEqual([true, false])
  // Also from its buttons, to which Tab brings the user.
  const cancel = button('Cancel')
  await act(async () =>
    cancel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
  )
  expect(closed).toEqual([true, false, false])
  expect(above.mock.calls.map(([event]) => [event.key, event.defaultPrevented])).toEqual([
    ['Escape', true],
    ['Escape', true],
  ])
})

const dataOf = (accounts: Account[], more: Partial<EngineData> = {}): EngineData => ({
  ...NO_DATA,
  ...{ loaded: true, accounts, allAccounts: accounts, settings: { ...settings, cliPaths: {} } as Settings },
  ...more,
})

/** What only its icon shows, and its title says. */
const marks = (within: ParentNode) =>
  [...within.querySelectorAll('[role="img"]')].map((one) => one.getAttribute('title'))
const labelled = (words: string, within: ParentNode = document.body) =>
  within.querySelector<HTMLElement>(`[aria-label="${words}"]`) as HTMLElement

test('the page Accounts: a key says when it is used up with an icon, and its budget is changed in its line or its menu', async () => {
  const { client, asked } = engine()
  const [key, quiet] = [usedUp('Work key', 20, 19.1), keyOf('Shop key', 5, 1)]
  const page = { state: new EngineState(client), adding: false, onAdding: () => {} }
  const { holder, again } = await draw(createElement(app.AccountsPage, { ...page, data: dataOf([key, quiet]) }))
  // How much and of how much always stand there in words. That it is used up is an icon, not one more line.
  expect(holder.textContent).toContain('Up to $20 a month')
  expect(holder.textContent).toContain('$0.90')
  expect(holder.textContent).not.toContain('Used up')
  expect(marks(holder)).toEqual([expect.stringMatching(/^Used up until 1 \w+\. .*nothing is lost\.$/)])
  await click(labelled('Change the budget for Work key', holder))
  await type('60')
  await submit()
  expect(asked).toContainEqual(['account.change', { id: key.id, budget: 60 }])
  // The keys go on where they were, and the icon is gone once the engine says what is so now.
  expect(document.activeElement).toBe(labelled('Change the budget for Work key', holder))
  await again(createElement(app.AccountsPage, { ...page, data: dataOf([keyOf('Work key', 60, 19.1), quiet]) }))
  expect(marks(holder)).toEqual([])
  expect(holder.querySelector('input')).toBeNull()

  // It is in the menu of the key too.
  await click(document.querySelector('[aria-label="More for Shop key"]') as HTMLElement)
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  expect(items.map(({ textContent }) => textContent)).toContain('Change the budget…')
  await click(items.find(({ textContent }) => textContent === 'Change the budget…') as HTMLElement)
  expect(budgetField().value).toBe('5')
  await press('Escape')
  expect(document.querySelector('input')).toBeNull()
  expect(document.activeElement).toBe(labelled('Change the budget for Shop key', holder))
})

test('Settings › Accounts › API keys says what is spent, and sets a budget for a key that has none', async () => {
  const { client, asked } = engine()
  const [key, none] = [keyOf('Work key', 20, 7.6), keyOf('Old key', null, 3)]
  const { holder } = await draw(
    createElement(app.AgentsPage, { state: new EngineState(client), data: dataOf([key, none]) }),
  )
  await click(holder.querySelector('[role="tab"]:last-child') as HTMLElement)
  expect(holder.textContent).toContain('Old keyClaude APIAsks firstNo budget')
  for (const words of ['Only when you choose it', 'Within its monthly budget', 'Without a budget'])
    expect(holder.textContent).toContain(words)
  // Both buttons say the same on the screen, so a screen reader hears of which key each is.
  expect(marks(holder)).toEqual([])
  const row = (name: string) =>
    buttons(holder).find((one) => one.hasAttribute('aria-expanded') && one.textContent?.includes(name)) as HTMLElement
  await click(row('Work key'))
  expect(holder.textContent).toContain('Spent this month$7.60 of $20.')
  await click(button('Change', holder))
  await type('40')
  await submit()
  await click(row('Old key'))
  // It begins closed again for the other one.
  expect(document.querySelector('input[aria-label^="Monthly budget"]')).toBeNull()
  await click(button('Set a budget', holder))
  await submit()
  expect(asked.filter(([method]) => method === 'account.change')).toEqual([
    ['account.change', { id: key.id, budget: 40 }],
    ['account.change', { id: none.id, budget: 20 }],
  ])
})

test('Settings › Usage says what is spent of which budget in one line, and that a key without one asks', async () => {
  const data = dataOf([keyOf('Work key', 20, 7.6), keyOf('Old key', null, 3)])
  const state = Object.assign(new EngineState(engine().client), { get: () => data })
  const { holder } = await draw(createElement(app.UsagePage, { state }))
  // Beside the name both amounts were cut in a narrow window.
  const said = holder.querySelector('[aria-label="API keys"]')?.textContent
  expect(said).toMatch(/Work keyClaude APIThis month\$12\.40left\$7\.60 of \$20 spent · resets 1 \w+/)
  expect(said).toMatch(/Old keyClaude APIThis monthNo budget\$3 spent · asks before it spends$/)
  expect(holder.textContent).toContain('This month · $10.60 spent')
})

test('why a chat does not go on at the end of a budget stands there once: in its card, or without that in the chat', async () => {
  const why = 'This chat does not go on by itself, because the budget of "Work key" for this month is used up.'
  const at = (seq: number, event: object) =>
    ({ chatId: 'c', turnId: 't', seq, at: NOW, event: event as TurnEvent }) satisfies ChatEvent
  const blocks = transcript([
    at(1, { type: 'turn.started', id: 't', text: 'Go', accountId: 'k', model: 'opus', effort: null }),
    at(2, { type: 'turn.failed', reason: 'limit', message: 'The budget of "Work key" for this month is used up' }),
    at(3, { type: 'notice', text: why, needsYou: true, stays: true }),
  ])
  const chat = (limitCard: boolean) =>
    createElement(app.Conversation, {
      ...{ blocks, turn: null, folder: null, limitCard },
      nameOf: () => ({ name: 'Work key', account: null }),
      onContinue: () => {},
    })
  const { holder, again } = await draw(chat(true))
  expect(holder.textContent).toContain('Stopped: The budget of "Work key" for this month is used up')
  expect(holder.textContent).not.toContain(why)
  expect(button('Continue', holder)).toBeDefined()
  // "Not now" puts the card away, and the chat still says what to press.
  await again(chat(false))
  expect(holder.textContent).toContain(why)
})

test('a task that stopped at the end of a budget goes on with the same key once the user raised it, in its card', async () => {
  const { client, asked } = engine()
  const key = usedUp('Work key', 20, 19.1)
  const chat = task('Checkout', key)
  const card = (accounts: Account[]) => {
    const move = limitMove(chat, [], accounts, settings)
    if (!move) throw new Error('Nothing stopped')
    return createElement(app.LimitCard, { state: new EngineState(client), settings, move, onClose: () => {} })
  }
  const { holder, again } = await draw(card([key]))
  expect(holder.textContent).toContain('Work key has used its budget for this month')
  // The amounts in one line. What became of the task stands in its title.
  expect(holder.textContent).toMatch(/Not now\$19\.10 of \$20 spent · starts again on 1 \w+Change the budget$/)
  expect(holder.querySelector('p[title]')?.getAttribute('title')).toContain('nothing is lost')
  // Nobody has anything left, so there is nothing to go on with, only the budget to change.
  expect(buttons(holder).map(({ textContent }) => textContent)).toEqual(['Not now', 'Change the budget'])
  await click(button('Change the budget', holder))
  await type('60')
  await submit()
  await again(card([{ ...key, budget: 60, budgetTold: null }]))
  // It costs money: the icon of a key says that, and the amounts how much there is.
  expect(holder.textContent).toContain('Work keyClaude API · opus · High$40.90 of $60 left')
  expect(marks(holder)).toEqual(['API key: it costs money, as far as its monthly budget'])
  // It goes on only when they press it.
  expect(asked.map(([method]) => method)).toEqual(['account.change'])
  await click(button('Go on', holder))
  expect(asked.at(-1)).toEqual([
    'turn.start',
    expect.objectContaining({ chatId: chat.chat.id, accountId: key.id, model: 'opus', effort: 'high' }),
  ])
})

test('the limits of a key say what the task has spent, and what happens at the end of the budget', async () => {
  const { client } = engine()
  const key = keyOf('Work key', 20, 7.6)
  const open = (of: Account, spent?: () => Promise<number | null>) =>
    createElement(app.LimitsMenu, {
      ...{
        anchor: createRef<HTMLElement>(),
        account: of,
        model: 'opus',
        context: null,
        accounts: [of],
        settings,
        spent,
      },
      ...{ usedUp: false, onSendWith: () => {}, onClose: () => {} },
    })
  await draw(open(key, async () => 3.209))
  expect(document.body.textContent).toContain('This task, this month$3.20spent')
  expect(document.body.textContent).toContain('Then its tasks stop at a safe point')
  // An engine that cannot say it: nothing is claimed. And of a login it is not asked.
  const asks = vi.fn(async () => null)
  await draw(open(key, asks))
  expect(asks).toHaveBeenCalledOnce()
  expect(document.body.textContent?.match(/This task, this month/g)).toHaveLength(1)
  await draw(open(login('Saya', 40), asks))
  expect(asks).toHaveBeenCalledOnce()
  expect(client).toBeDefined()
})

// ---- Vecdo Bot ----

const BOARD: VecdoBot['board'] = {
  ...{ at: 0, tasks: 0, projects: 0, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
  ...{ logins: [], goals: [] },
  brakes: { agents: { used: 0, of: null }, tasks: { used: 0, of: null }, wakes: { used: 0, of: null } },
}
const askBefore = { push: true, publish: true, branch: false, backedUp: false, unread: false }

function botPage(accounts: Account[], own: Partial<BotSettings>, board: Partial<VecdoBot['board']> = { keys: [] }) {
  const { client, asked } = engine()
  const bot = {
    ...{ on: true, projectId: 'c', workspaceId: 'bot', chatId: 'bot-chat', stopped: null, problem: null },
    ...{ worksOn: null, board: { ...BOARD, ...board } },
  } as unknown as VecdoBot
  const page = (more: Partial<BotSettings> = {}) =>
    createElement(app.VecdoBotPage, {
      ...{ state: new EngineState(client), busy: false, atMemory: false, onMemory: () => {} },
      ...{ onOpen: () => {}, onStop: () => {}, onResume: () => {} },
      data: dataOf(accounts, { bot }),
      settings: { ...settings, askBefore, vecdoBot: { ...BOT_DEFAULTS, ...own, ...more } } as unknown as Settings,
    })
  return {
    page,
    sent: () => asked.filter(([method]) => method === 'settings.set').map(([, params]) => params),
    changed: () => asked,
  }
}

test('the user ticks API keys for the tasks of Vecdo Bot like logins, but none that has no budget', async () => {
  const saya = login('Saya', 60)
  const [key, none] = [keyOf('Work key', 20, 7.6), keyOf('Old key', null, 3)]
  // As the settings are where nobody ticked one yet: they say nothing of keys at all.
  const { page, sent } = botPage([saya, key, none], {})
  const { holder, again } = await draw(page())
  expect(holder.textContent).toContain('API keys its tasks may use0 of 2 ticked')
  expect(holder.textContent).toContain('Claude API · $12.40 of $20 left this month')
  expect(holder.textContent).toContain('Claude API · No monthly budget')
  expect(holder.textContent).toContain('A ticked account always comes first.')
  const box = (one: Account) => holder.querySelector<HTMLInputElement>(`[id="bot-key-${one.id}"]`) as HTMLInputElement
  expect([box(key).disabled, box(none).disabled]).toEqual([false, true])
  expect(box(none).title).toBe('Set a budget first')
  // A key is not in the list of the logins, on which the bot works itself.
  expect(holder.querySelector(`[id="bot-${key.id}"]`)).toBeNull()
  const byItself = () =>
    holder.querySelector(
      '[role="switch"][aria-label="Use an API key by itself when no account is left"]',
    ) as HTMLButtonElement
  // What the switch does and may cost is read after its name.
  const costs = () => document.getElementById(byItself().getAttribute('aria-describedby') ?? '')?.textContent
  expect(byItself().disabled).toBe(true)
  expect(costs()).toBe('Tick a key first.')
  await click(box(key))
  expect(sent()).toEqual([{ vecdoBot: { keys: [key.id] } }])
  await again(page({ keys: [key.id] }))
  expect(holder.textContent).toContain('1 of 2 ticked')
  // Off until the user turns it on, and it says before that what it may cost at most.
  expect(byItself().getAttribute('aria-checked')).toBe('false')
  expect(byItself().disabled).toBe(false)
  expect(costs()).toBe('Its tasks wait then. Turned on, it may cost up to $12.40 more this month.')
  await click(byItself())
  expect(sent().at(-1)).toEqual({ vecdoBot: { keysAtLimit: true } })
  await again(page({ keys: [key.id], keysAtLimit: true }))
  expect(costs()).toBe('It may cost up to $12.40 more this month.')
})

test('a budget is set right in the row of a key there, and the keys go on at the tick that it made possible', async () => {
  const saya = login('Saya', 60)
  const [none, ended, quiet] = [keyOf('Old key', null, 3), usedUp('Client key', 5, 4.5), keyOf('Work key', 20, 1)]
  const { page, changed } = botPage([saya, none, ended, quiet], { keys: [ended.id, quiet.id] })
  const { holder } = await draw(page())
  // Only where there is something to do. Both amounts stay in words also when it is used up, which is an icon.
  expect(labelled('Change the budget for Work key', holder)).toBeNull()
  expect(labelled('Change the budget for Client key', holder).textContent).toBe('Change the budget')
  expect(holder.textContent).toContain('Claude API · $0.50 of $5 left this month')
  expect(marks(holder)).toEqual([expect.stringMatching(/^Used up until 1 /)])
  const sets = labelled('Set a budget for Old key', holder)
  expect(sets.textContent).toBe('Set a budget')
  await click(sets)
  expect(document.activeElement).toBe(budgetField())
  await press('Escape')
  expect(changed()).toEqual([])
  await vi.waitFor(() => expect(document.activeElement).toBe(labelled('Set a budget for Old key', holder)))
  // One field at a time.
  await click(labelled('Set a budget for Old key', holder))
  await click(labelled('Change the budget for Client key', holder))
  expect(holder.querySelectorAll('input[aria-label^="Monthly budget of"]')).toHaveLength(1)
  expect(budgetField().getAttribute('aria-label')).toBe('Monthly budget of Client key, in US dollars')
  await type('၂၀')
  await submit()
  // Nothing is ticked by it: that stays a press of its own.
  expect(changed()).toEqual([['account.change', { id: ended.id, budget: 20 }]])
})

test('without keys, or with an engine from before, there is no list of keys, and a ticked one without a budget can be taken off', async () => {
  const saya = login('Saya', 60)
  const key = keyOf('Work key', 20, 7.6)
  const older = await draw(botPage([saya, key], {}, {}).page())
  expect(older.holder.textContent).not.toContain('API keys its tasks may use')
  expect(older.holder.textContent).toContain('never on an API key.')
  const bare = await draw(botPage([saya], { keys: [], keysAtLimit: false }).page())
  expect(bare.holder.textContent).not.toContain('API keys its tasks may use')
  const none = keyOf('Old key', null, 3)
  const { page, sent } = botPage([saya, none], { keys: [none.id], keysAtLimit: false })
  const { holder } = await draw(page())
  await click(holder.querySelector(`[id="bot-key-${none.id}"]`) as HTMLElement)
  expect(sent()).toEqual([{ vecdoBot: { keys: [] } }])
})

test('beside the chat of the bot the ticked keys stand below the logins, and none with an older engine', async () => {
  setSideView({ open: ['bot'], groups: {} })
  const board = (more: Partial<VecdoBot['board']>) => {
    const bot = { on: true, chatId: 'bot-chat', stopped: null, board: { ...BOARD, ...more } } as unknown as VecdoBot
    return createElement(app.Board, {
      ...{ bot, own: { ...BOT_DEFAULTS, keep: 20 }, handed: [], notes: [], picker: null },
      ...{ onOpenTask: () => {}, onManage: () => {}, onOpenProject: () => {} },
    })
  }
  const [saya, id] = [{ accountId: 'l', label: 'Saya', family: 'claude' as const, left: 60, closed: null }, 'k']
  const key = { accountId: id, label: 'Work key', family: 'claude' as const, left: 12.4, budget: 20, closed: null }
  const { holder, again } = await draw(board({ logins: [saya], keys: [key] }))
  expect(holder.textContent).toContain('Saya60% left')
  expect(holder.textContent).toContain('Work key$12.40 of $20 left')
  expect(marks(holder)).toEqual(['API key: it costs money, as far as its monthly budget'])
  const used = { ...key, left: 0.9, closed: 'has used up its budget for this month' }
  await again(board({ logins: [saya], keys: [used] }))
  expect(marks(holder)).toEqual([expect.any(String), 'It has used up its budget for this month'])
  await again(board({ logins: [saya] }))
  expect(marks(holder)).toEqual([])
  setSideView(DEFAULT_SIDE)
})
