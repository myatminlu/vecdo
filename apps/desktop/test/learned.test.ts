// @vitest-environment jsdom
import { type ChatEvent, type Decision, type LearnedRule, PERMISSION, type VecdoBot } from '@vecdo/protocol'
import { act, type ComponentProps, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { askedWords, inOrder, learnedNote, offerRows, offerTitle, ruleDetail } from '../src/renderer/bot/learned.ts'
import { actionName, logDetail } from '../src/renderer/bot/plan.ts'
import { transcript } from '../src/renderer/task/transcript.ts'

// What Vecdo Bot learned from the user's own answers, on the screen: a line with Undo for what can be undone, one card
// that asks for what cannot, and every rule with Take back in the settings. The app only shows what the engine counted.

const load = async () => ({
  ...(await import('../src/renderer/bot/learned.ts')),
  ...(await import('../src/renderer/settings/BotLearned.tsx')),
  ...(await import('../src/renderer/task/Conversation.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return holder
}
const buttons = (within: ParentNode) => [...within.querySelectorAll('button')].map((one) => one.textContent)
const click = async (words: string, within: ParentNode) => {
  const found = [...within.querySelectorAll('button')].find((one) => one.textContent === words)
  if (!found) throw new Error(`There is no button "${words}"`)
  await act(async () => found.click())
}

const day = (date: number) => new Date(2026, 11, date, 12).getTime()
const SHOP = crypto.randomUUID()
const rule = (more: Partial<LearnedRule> = {}): LearnedRule => ({
  ...{ id: crypto.randomUUID(), projectId: SHOP, category: 'deploy', title: 'Deploy?', rule: 'vercel deploy' },
  ...{ covers: 'vercel deploy', class: 'C', status: 'offered', by: null, since: null, used: 0, lastUsedAt: null },
  allowed: [day(14), day(16), day(18)],
  ...more,
})
const active = (more: Partial<LearnedRule> = {}) => rule({ status: 'active', by: 'user', since: day(18), ...more })
const PUSH = {
  category: 'push',
  title: 'Push its own branch?',
  rule: 'git push of its own branch',
  class: 'A',
} as const
const nameOf = (id: string) => (id === SHOP ? 'ဆိုင်' : null)

/** What the window knows, and what it sent to the engine. */
function learned(rules: LearnedRule[] | null, refuses?: string) {
  const sent: [string, string][] = []
  const send = (what: string) => async (one: string | LearnedRule) => {
    sent.push([what, typeof one === 'string' ? one : one.id])
    if (refuses) throw new Error(refuses)
  }
  return { sent, value: { rules, projectName: nameOf, handOver: send('handOver'), takeBack: send('takeBack') } }
}
type Learned = Extract<ChatEvent['event'], { type: 'learned' }>
const line = (did: Learned['did'], text: string, ...rules: LearnedRule[]): Learned => ({
  ...{ type: 'learned', did, text },
  rules: rules.map(({ id }) => id),
})
const chat = (events: Learned[], value: ReturnType<typeof learned>['value'], byBot: Decision[] = []) => {
  const all = events.map((event, n) => ({ ...{ chatId: 'c', turnId: 't', at: day(19) }, seq: n + 1, event }))
  const props = {
    ...{ blocks: transcript(all as ChatEvent[]), turn: null, folder: null, onContinue: null, byBot },
    nameOf: () => ({ name: 'Saya', account: null }),
  } as unknown as ComponentProps<typeof app.Conversation>
  return createElement(app.LearnedRules.Provider, { value }, createElement(app.Conversation, props))
}

test('an offer says exactly what it hands over, why it is asked now and that it cannot be undone', () => {
  const offer = rule()
  expect(offerTitle(offer)).toBe('Let Vecdo Bot run “vercel deploy” by itself?')
  expect(offerRows(offer, nameOf)).toEqual([
    { name: 'Rule', code: 'vercel deploy', text: 'in ဆိုင် only' },
    { name: 'Why now', text: 'You allowed it 3 times: Dec 14, 16, 18.' },
    { name: 'Undo', text: expect.stringMatching(/^This cannot be undone, so an independent check .* every time/) },
  ])
  // A script is named with what it runs, a long line stands whole in its row alone, and all projects are said so.
  const script = rule({ rule: `npm run ${'x'.repeat(80)}`, projectId: null })
  expect(offerTitle(script)).toBe('Let Vecdo Bot do this by itself?')
  expect(offerRows(script, nameOf).slice(0, 2)).toEqual([
    { name: 'Rule', code: script.rule, text: 'in every project' },
    { name: 'Read as', text: 'vercel deploy' },
  ])
  expect(offerRows(rule({ projectId: 'gone' }), nameOf)[0]?.text).toBe('in a project that is not here only')
})

test('the settings say of each rule where it counts, how it came and how often it was used', () => {
  const pushes = active({ ...PUSH, by: 'itself', since: day(17), used: 5 })
  expect(ruleDetail(active({ used: 4 }), nameOf)).toBe(
    'ဆိုင် · you allowed it 3 times · handed over Dec 18 · used 4 times',
  )
  expect(ruleDetail(pushes, nameOf)).toBe('ဆိုင် · you allowed it 3 times · widened by itself Dec 17 · used 5 times')
  expect(ruleDetail(rule(), nameOf)).toBe('ဆိုင် · you allowed it 3 times · waits for your word')
  expect(ruleDetail(rule({ status: 'kept', allowed: [], projectId: null }), nameOf)).toBe(
    'every project · you want to be asked',
  )
  const [kept, offered] = [rule({ status: 'kept' }), rule()]
  expect(inOrder([kept, pushes, offered])).toEqual([offered, pushes, kept])

  // How much less the user is asked, and no percent of nothing.
  expect(askedWords({ week: 7, before: 12 })).toBe('you were asked 42% less than the week before')
  expect(askedWords({ week: 3, before: 2 })).toBe('you were asked 50% more than the week before')
  expect(askedWords({ week: 1, before: 0 })).toBe('you were asked 1 time in 7 days')
  expect(askedWords({ week: 2, before: 2 })).toBe('you were asked 2 times in 7 days, as often as before')
  expect(learnedNote({ rules: [pushes, offered], asked: { week: 0, before: 4 } })).toBe(
    '1 rule · you were asked 100% less than the week before',
  )
  expect(['learned', 'offered', 'card', 'handedOver', 'kept', 'takenBack', 'week'].map(actionName)).not.toContain('Did')
})

test('its chat says what it may do by itself now, with Undo, and one card asks for what cannot be undone', async () => {
  const [pushes, offer] = [active({ ...PUSH, by: 'itself' }), rule()]
  const { value, sent } = learned([pushes, offer])
  const events = [line('widened', 'It may now push.', pushes), line('offered', 'Let it deploy?', offer)]
  const shown = await draw(chat(events, value))
  expect(shown.textContent).toContain('learnedIt may now push.Undo')
  expect(shown.querySelector('section')?.getAttribute('aria-label')).toBe(offerTitle(offer))
  expect(buttons(shown)).toEqual(['Undo', 'Keep asking me', 'Hand over'])
  await click('Hand over', shown)
  await click('Keep asking me', shown)
  await click('Undo', shown)
  expect(sent).toEqual([
    ['handOver', offer.id],
    ['takeBack', offer.id],
    ['takeBack', pushes.id],
  ])

  // Offered again in the week, it is asked only there. What the engine refuses says why, and can be sent again.
  const again = [...events, line('week', 'You were asked 9 times.', offer)]
  const week = await draw(chat(again, learned([offer], 'The rule is another one by now.').value))
  expect(buttons(week)).toEqual(['Keep asking me', 'Hand over'])
  expect(week.textContent).toContain('Let it deploy? Asked again below.')
  expect(week.textContent).toContain('It may now push. Not any more: you are asked again.')
  await click('Hand over', week)
  expect(week.textContent).toContain('The rule is another one by now.')
  expect(buttons(week)).toEqual(['Keep asking me', 'Hand over'])
})

test('a line follows how the rule stands now: handed over, kept, taken back, or not known', async () => {
  const [deploys, kept] = [active(), rule({ status: 'kept' })]
  const events = [
    line('offered', 'Let it deploy?', deploys),
    line('handed', 'It may now deploy.', deploys),
    line('used', 'By itself, it deployed.', deploys),
    line('offered', 'Let it publish?', kept),
    line('week', 'You were asked 9 times.', kept),
    line('ended', 'It asks you again.', deploys),
  ]
  const shown = await draw(chat(events, learned([deploys, kept]).value))
  // What ran is not undone by taking the rule back, so nothing says Undo.
  expect(buttons(shown)).toEqual(['Take back', 'Take back'])
  expect(shown.textContent).not.toContain('Let it deploy?')
  expect(shown.textContent).toContain('Let it publish? You keep being asked.')
  expect(shown.textContent).toContain('You were asked 9 times. Nothing of it waits any more.')
  const gone = await draw(chat(events, learned([]).value))
  expect(buttons(gone)).toEqual([])
  expect(gone.textContent).toContain('Let it deploy? Not offered any more.')
  // An engine that does not say its rules: only the words.
  const older = await draw(chat(events, learned(null).value))
  expect(buttons(older)).toEqual([])
  expect(older.textContent).not.toContain('Not offered')
})

test('an answer by a rule says that it was learned from the user, in the chat and in the log', async () => {
  const deploys = active()
  const why = 'You allowed it 3 times (Dec 14, 16, 18). You handed it over on Dec 18.'
  const decision = {
    ...{ id: 'd', chatId: 'c', status: 'answered', byBot: true, answer: PERMISSION.once },
    bot: { ...{ did: 'answered', answer: PERMISSION.once, why, left: null, changes: null, back: null }, check: null },
  } as unknown as Decision
  const by = { ...decision, bot: { ...decision.bot, backup: null, learned: deploys.id, at: 0 } } as Decision
  expect(logDetail(by, null, day(19))).toBe(`learned from you · ${why}`)
  const block = { type: 'answer', key: 'a', decisionId: 'd', question: 'Deploy?', answer: PERMISSION.once, byBot: true }
  const said = (rules: LearnedRule[]) => {
    const props = {
      ...{ blocks: [block], turn: null, folder: null, onContinue: null, byBot: [by] },
      nameOf: () => ({ name: 'Saya', account: null }),
    } as unknown as ComponentProps<typeof app.Conversation>
    const { value } = learned(rules)
    return createElement(app.LearnedRules.Provider, { value }, createElement(app.Conversation, props))
  }
  const shown = await draw(said([deploys]))
  expect(shown.textContent).toContain('by the bot · learned from you')
  expect(buttons(shown)).toContain('Take back')
  expect(buttons(await draw(said([])))).not.toContain('Take back')
})

test('the settings take a rule back, answer an offer, and hand over what the user kept', async () => {
  const [deploys, offer, kept] = [active(), rule({ rule: 'npm publish' }), rule({ status: 'kept', rule: 'x deploy' })]
  const page = (rules: LearnedRule[], value: ReturnType<typeof learned>['value']) => {
    const state: NonNullable<VecdoBot['learned']> = { rules, asked: { week: 7, before: 12 } }
    return createElement(app.LearnedRules.Provider, { value }, createElement(app.BotLearned, { learned: state }))
  }
  const { value, sent } = learned([deploys, offer, kept])
  const shown = await draw(page([deploys, offer, kept], value))
  expect(shown.textContent).toContain('1 rule · you were asked 42% less than the week before')
  expect(buttons(shown)).toEqual(['Keep asking me', 'Hand over', 'Take back', 'Hand over'])
  await click('Keep asking me', shown)
  await click('Take back', shown)
  await click('Hand over', shown)
  expect(sent).toEqual([
    ['takeBack', offer.id],
    ['takeBack', deploys.id],
    ['handOver', offer.id],
  ])
  expect((await draw(page([], learned([]).value))).textContent).toContain('Nothing yet.')
})
