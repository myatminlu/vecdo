// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, ChatEvent, TurnEvent } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { PauseAt } from '../src/renderer/accounts/PauseAt.tsx'
import { leftLabel, resolvePicked } from '../src/renderer/composer/choice.ts'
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

async function dialog(account = saya(), of: { working?: number; moves?: boolean; refuses?: string } = {}) {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const asked: unknown[] = []
  const client = {
    request: async (method: string, params: unknown) => {
      asked.push([method, params])
      if (of.refuses) throw new Error(of.refuses)
    },
  } as unknown as EngineClient
  const closed = vi.fn()
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  const props = { client, account, working: of.working ?? 3, moves: of.moves ?? true, now: NOW, onClose: closed }
  await act(async () => root.render(createElement(PauseAt, props)))
  const box = document.querySelector('[role="dialog"]') as HTMLElement
  const choice = (words: string) => {
    const found = [...box.querySelectorAll('label')].find(({ textContent }) => textContent?.startsWith(words))
    if (!found) throw new Error(`no "${words}" in: ${box.textContent}`)
    return found.querySelector('input') as HTMLInputElement
  }
  const submit = () => box.querySelector('button[type="submit"]') as HTMLButtonElement
  return {
    ...{ asked, closed, choice, submit, text: () => box.textContent ?? '' },
    choose: (words: string) => act(async () => choice(words).click()),
    press: () => act(async () => submit().click()),
    fields: () => [...box.querySelectorAll<HTMLInputElement>('input[type="date"], input[type="time"]')],
  }
}

test('the dialog offers 15 minutes before the reset first, and says what happens to the agents', async () => {
  const shown = await dialog()
  expect(shown.text()).toContain('Pause Saya at a date and time')
  expect(shown.choice('15 min before this week resets · Sat 8:45 am').checked).toBe(true)
  expect(shown.fields().map(({ value }) => value)).toEqual(['2026-12-19', '08:45'])
  expect(shown.text()).toContain('This week resets Sat 9:00 am, and the pause moves with it')
  expect(shown.text()).toContain('Stop the agents that work on it then (3 now).')
  expect(shown.text()).toContain('their tasks go on with another account')
  expect(shown.text()).toContain('You can still choose it yourself')
  await shown.press()
  expect(shown.asked).toEqual([
    [
      'account.pause',
      { id: 'saya', pause: { from: RESETS - 15 * MINUTE, until: null, beforeReset: 15 * MINUTE, stop: true } },
    ],
  ])
  expect(shown.closed).toHaveBeenCalledOnce()
})

test('now lets what works finish, unless the user wants it stopped', async () => {
  const shown = await dialog(saya(), { moves: false })
  expect(shown.text()).toContain('their tasks wait for Continue, because going on with another account is off')
  await shown.choose('Now')
  expect(shown.submit().textContent).toBe('Pause now')
  expect(shown.choice('Stop the agents').checked).toBe(false)
  expect(shown.text()).toContain('They finish what they work on.')
  await shown.choose('Stop the agents')
  await shown.press()
  expect(shown.asked).toEqual([['account.pause', { id: 'saya', pause: { from: NOW, until: null, stop: true } }]])
})

test('without a known reset it starts with another time, and a refusal of the engine stays in the dialog', async () => {
  const shown = await dialog(saya({ info: null }), { refuses: 'That time has passed already.' })
  expect(shown.choice('15 min before').disabled).toBe(true)
  expect(shown.choice('Another time').checked).toBe(true)
  expect(shown.text()).not.toContain('This week resets')
  await shown.press()
  expect(shown.text()).toContain('That time has passed already.')
  expect(shown.closed).not.toHaveBeenCalled()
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
  expect(chat).toContain('Saya is paused. YEC goes on from where it stopped, since 3:00 pm.')
  expect(chat).not.toContain('>Continue<')
})

test('a task that stays paused says why, and keeps its Continue', () => {
  const text = 'Saya is paused, and no other account of Claude can go on with this model now.'
  const chat = chatOf([
    event(1, 't1', started('saya')),
    event(2, 't1', { type: 'turn.paused', by: 'account', kept: 0 }),
    event(3, 't1', { type: 'notice', text, needsYou: true }),
  ])
  expect(chat).toContain(text)
  expect(chat).toContain('Continue')
})
