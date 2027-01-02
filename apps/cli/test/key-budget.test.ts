import type { Account, ChatEvent, Settings, TurnEvent } from '@vecdo/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { describeAsking, describeBudget, describeNonstop, Transcript as Printer, printAccounts } from '../src/print.ts'
import { resumeTasks } from '../src/tasks.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'

// What the terminal says of an API key and its budget for a month, as the owner decided on 2026-12-28: as far as the
// budget nobody is asked, and at the end of it the tasks of the key stop at a safe point.

afterEach(() => void vi.restoreAllMocks())

// biome-ignore lint/suspicious/noControlCharactersInRegex: the colours of a terminal
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '')
const key = (label: string, budget: number | null, spent: number, more: Partial<Account> = {}): Account => ({
  ...{ id: label, family: 'claude', label, home: null, kind: 'key', budget, spent, keyHint: '7Qx2' },
  ...{ createdAt: 0, checkedAt: 0, removedAt: null, info: null },
  ...more,
})
/** An agent stopped before the last of it, because one more step could have cost more than the rest. */
const stopped = key('Shop', 20, 19.1, { budgetTold: { part: 100, at: 0, month: 0, budget: 20 } })

const printed = (print: () => void) => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  print()
  const lines = log.mock.calls.flat().join('\n')
  log.mockRestore()
  return plain(lines)
}

test('a key says what is left of its budget, that it is used up, or that it has none and asks', () => {
  expect(describeBudget(key('Work', 20, 0.806))).toEqual({
    ...{ left: 19.19, isLow: false, text: '$19.19 of $20.00 left this month' },
  })
  expect(describeBudget(key('Work', 20, 18))).toMatchObject({ left: 2, isLow: true })
  expect(describeBudget(stopped)).toEqual({
    ...{ left: 0.9, isLow: true, text: 'used up: $0.90 of $20.00 left this month' },
  })
  expect(describeBudget(key('Work', 20, 25))).toMatchObject({ left: 0, isLow: true })
  expect(describeBudget(key('Old', null, 3))).toEqual({
    ...{ left: null, isLow: false, text: 'no monthly budget, so it asks before it spends' },
  })
  const all = printed(() => printAccounts([key('Work', 20, 0), stopped, key('Old', null, 3)], new Map()))
  expect(all.split('\n')).toEqual([
    'claude  Work  API key …7Qx2 $20.00 of $20.00 left this month',
    'claude  Shop  API key …7Qx2 used up: $0.90 of $20.00 left this month',
    'claude  Old   API key …7Qx2 no monthly budget, so it asks before it spends',
  ])
})

const USED_UP = 'The budget of "Shop" for this month is used up: $19.10 of $20 is spent'
const turn = (accountId: string): TurnEvent[] => [
  { type: 'turn.started', accountId, model: 'opus', effort: null, text: 'Go on' } as TurnEvent,
  { type: 'turn.failed', reason: 'limit', message: USED_UP },
]
const login: Account = { ...key('Saya', null, 0), kind: 'login', keyHint: null }

test('a task that the budget of its key ended says how to raise it, and one at the limit of a login does not', () => {
  const says = (accountId: string) =>
    printed(() => {
      const printer = new Printer([stopped, login], 'fix-login')
      for (const event of turn(accountId)) printer.show({ event, at: 0, seq: 1, turnId: 't', chatId: 'c' } as ChatEvent)
    })
  expect(says('Shop')).toContain(
    'Give the API key a larger budget, and go on: vecdo accounts budget "Shop" <dollars>, then vecdo continue <task>',
  )
  expect(says('Saya')).not.toContain('larger budget')
  for (const who of ['Shop', 'Saya']) expect(says(who)).toContain('Go on now with another account or agent')

  const screen = (accountId: string) => {
    const shown = new Screen(
      (id) => id,
      (id) => id === 'Shop',
    )
    for (const event of turn(accountId)) shown.show({ event, at: 0 })
    return plain(shown.render(160).join('\n'))
  }
  expect(screen('Shop')).toContain('Give the API key a larger budget with /budget, or choose another account or agent')
  expect(screen('Saya')).not.toContain('larger budget')
  expect(screen('Saya')).toContain('To go on now, choose another account or agent with /account, then /continue')
})

test('what the terminal says of asking and of going on holds for keys too', () => {
  const settings = { askBefore: {}, answerAfter: null, goOnAtReset: true, fullPermission: false } as unknown as Settings
  expect(plain(describeAsking(settings, []))).toContain('they do not ask for money\nas far as its monthly budget.')
  const [atReset] = describeNonstop(settings, { supported: true, on: true })
  expect(atReset).toContain('At the end of the budget of an API key it waits for you.')
})

test('only what works with a key that has no budget stays paused until the user says so', async () => {
  const asked: unknown[] = []
  const paused = { all: null, tasks: [] }
  const request = async (method: string, params: { keys?: boolean }) => {
    if (method === 'pause.get') return paused
    if (method !== 'pause.resume') return []
    asked.push(params.keys)
    const keys = params.keys === undefined ? [{ chatId: 'c', title: 'Checkout', account: 'Old' }] : []
    return { resumed: [], failed: [], keys, offline: false, pause: paused }
  }
  const lines = await resumeTasks({ request } as never, null, { anyway: false, keys: false })
  expect(lines.join('\n')).toContain(
    'Still paused, because an API key costs money and theirs has no monthly budget: Checkout (Old).',
  )
  expect(asked).toEqual([undefined, false])
})
