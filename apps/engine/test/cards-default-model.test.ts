import { randomUUID } from 'node:crypto'
import {
  type Account,
  type CardWords,
  type ChatEvent,
  type Family,
  type LimitWindow,
  newTaskStart,
  type Settings,
  type TurnEvent,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { defaultModel } from '../src/cards/default-model.ts'
import type { CardAt } from '../src/cards/kind.ts'
import { MODELS, setup, tool, uses, type World, works } from './vecdo-bot-setup.ts'

// The card with which Vecdo Bot changes with what new tasks of the user start (cards/default-model.ts).

type Asked = Extract<TurnEvent, { type: 'card.asked' }>
const card = (values: { login?: string; model?: string; effort?: string }) =>
  tool('prepare_card', { kind: 'default-model', values })

function world(own: World) {
  const { client, tell, chat } = own
  const settings = () => client().request('settings.get', {})
  const cards = () =>
    chat.events.flatMap(({ event }: ChatEvent): Asked[] => (event.type === 'card.asked' ? [event] : []))
  return {
    settings,
    cards,
    /** The card that comes for what the user writes. */
    shown: async (text: string, values: Parameters<typeof card>[0]) => {
      const before = cards().length
      const said = await tell(text, card(values))
      const [asked, ...more] = cards().slice(before)
      if (!asked || more.length > 0) throw new Error(said)
      return asked
    },
    press: ({ cardId, words }: Asked) => client().request('bot.pressCard', { id: cardId, words }),
    pause: (id: string, on = true) =>
      client().request('account.pause', { id, pause: on ? { from: Date.now(), until: null } : null }),
    /** What a new conversation shows first: its login, model and effort. */
    starts: async () => {
      const start = newTaskStart(await client().request('account.list', {}), await settings())
      return start && [start.account.label, start.model, start.effort]
    },
  }
}

test('new tasks start with what the card says, once the user pressed it, and nothing else is another', async () => {
  const own = await setup()
  const { task, start, has, plan, idOf, tell } = own
  const { settings, shown, press, starts } = world(own)
  plan.tasks.set('Long', works)
  const mine = await task('Mine', 'Hello')
  await has('Mine', 'finished')
  await task('Long', 'Long works')
  const before = await settings()
  const wanted = { login: 'YEC', model: 'opus 5.5', effort: 'high' }
  const asked = await shown('New tasks on YEC with Opus, high please.', wanted)
  expect(asked.words).toEqual({
    title: 'Start new tasks with Opus 5.5, high effort, on YEC (Claude)?',
    rows: [
      {
        ...{ label: 'Account', now: 'That of your last message, now Saya (Claude)', will: 'YEC (Claude)' },
        moves: true,
      },
      { label: 'Model', now: 'Sonnet 5.5, as in your last message to Claude', will: 'Opus 5.5', moves: true },
      { label: 'Effort', now: 'Model default', will: 'High', moves: true },
    ],
    notes: [
      'Tasks that have begun keep what they have, and you can still choose something else for each new one.',
      'The model and effort count for new tasks on every account of Claude, and for what Vecdo Bot and the Decider start there, unless something else is set for that.',
    ],
    back: 'Ask Vecdo Bot for it, or choose something else in Settings › Accounts.',
    button: 'Use it for new tasks',
    settings: { startsOn: idOf('YEC'), defaults: { claude: { model: 'opus', effort: 'high' } } },
  })
  expect(await starts()).toEqual(['Saya', 'sonnet', null])
  expect(await settings()).toEqual(before)
  expect(await press(asked)).toMatchObject({ state: 'done', said: 'New tasks start like that now.' })
  expect(await starts()).toEqual(['YEC', 'opus', 'high'])
  // The brakes, what is kept, what is asked and all others are as before, and so is what works.
  expect(await settings()).toEqual({ ...before, ...asked.words.settings })
  expect((await has('Long', 'running')).lastTurn).toMatchObject({ accountId: idOf('Saya'), model: 'sonnet' })
  // It stays, wherever they write next.
  await start(mine.id, 'More')
  await has('Mine', 'finished')
  expect((await settings()).lastUsed.claude).toMatchObject({ accountId: idOf('Saya') })
  expect(await starts()).toEqual(['YEC', 'opus', 'high'])

  // Only one of the three: the others stay, and the card shows them as they are.
  const effort = await shown('Low effort is enough.', { effort: 'low' })
  expect(effort.words).toMatchObject({
    title: 'Start new tasks with Opus 5.5, low effort?',
    rows: [
      { label: 'Account', now: 'YEC (Claude)', will: 'YEC (Claude)', moves: false },
      { label: 'Model', now: 'Opus 5.5', will: 'Opus 5.5', moves: false },
      { label: 'Effort', now: 'High', will: 'Low', moves: false },
    ],
  })
  expect(Object.keys(effort.words.settings ?? {})).toEqual(['defaults'])
  await press(effort)
  expect(await starts()).toEqual(['YEC', 'opus', 'low'])
  // And back to how Vecdo starts.
  const back = await shown('As it was at first.', { login: 'auto', model: 'auto' })
  expect(back.words).toMatchObject({
    title: 'Start new tasks with no model set for Claude, on the account of your last message?',
    rows: [
      { label: 'Account', now: 'YEC (Claude)', will: 'That of your last message, now Saya (Claude)' },
      { label: 'Model', now: 'Opus 5.5', will: 'Sonnet 5.5, as in your last message to Claude' },
      { label: 'Effort', now: 'Low', will: 'Model default' },
    ],
  })
  await press(back)
  expect(await settings()).toMatchObject({ startsOn: null, defaults: {} })
  expect(await starts()).toEqual(['Saya', 'sonnet', null])
  expect(await tell('Once more.', card({ login: 'auto' }))).toContain('New tasks start like that already.')
})

test('it is only about what is there and can be used, and says which one it is', async () => {
  const own = await setup()
  const { client, tell, login, idOf } = own
  const { cards, settings, shown, pause } = world(own)
  const key = { secret: 'sk-test-good', budget: 5 }
  await client().request('account.add', { id: randomUUID(), family: 'claude', label: 'Key', key })
  const other = await login('Other')
  await pause(other)
  const refused = await tell(
    'Change what new tasks start with.',
    uses(
      ...[card({ login: 'Nobody' }), card({ login: 'Key' }), card({ login: 'Other' }), card({})],
      ...[card({ login: 'YEC', model: 'gpt' }), card({ login: 'YEC', effort: 'medium' })],
      ...[card({ login: 'YEC', model: 'opus', effort: 'medium' })],
      ...[card({ effort: 'ultracode' }), card({ model: 'auto', effort: 'high' })],
    ),
  )
  for (const why of [
    'There is no account “Nobody”.',
    '“Key (Claude)” is an API key, which costs money',
    '“Other (Claude)” is paused.',
    'New tasks start like that already.',
    '“YEC (Claude)” has no one model “gpt”. It has: Sonnet 5.5 (sonnet), Opus 5.5 (opus).',
    // Which model that is was not asked, so it is not told.
    'The model that new tasks start with now has no effort “medium”. Name a model with it.',
    'Opus 5.5 has no effort “medium”. It has: low, high.',
    'These values do not fit the kind "default-model"',
    'An effort is set together with a model',
  ])
    expect(refused).toContain(why)
  expect(cards()).toEqual([])
  expect(await settings()).toMatchObject({ startsOn: null, defaults: {} })
  // Nor does the setting itself take a key.
  const keyId = (await client().request('account.list', {})).find(({ kind }) => kind === 'key')?.id
  await expect(client().request('settings.set', { startsOn: keyId })).rejects.toThrow('is an API key')

  // Of two with one name neither is taken for the other, and the card tells them apart.
  await pause(other, false)
  await client().request('account.rename', { id: other, label: 'YEC' })
  expect(await tell('YEC please.', card({ login: 'YEC' }))).toContain('Several accounts have this name')
  const second = await shown('The second YEC.', { login: other })
  expect(second.words.title).toMatch(/^Start new tasks on YEC \(Claude\), \S+\?$/)
  const first = await shown('No, the first.', { login: idOf('YEC') })
  expect(first.words.title).toMatch(/^Start new tasks on YEC \(Claude\), \S+\?$/)
  expect(first.words.title).not.toBe(second.words.title)
  // One that is removed is set no more.
  await client().request('settings.set', { startsOn: other })
  await client().request('account.remove', { id: other })
  expect((await settings()).startsOn).toBeNull()
})

test('what is otherwise at the press is not done, and what a login has left only moves the card', async () => {
  const own = await setup()
  const { client, task, has, login, idOf, plan } = own
  const { settings, shown, press, starts, pause } = world(own)
  const set = (changes: Parameters<typeof press>[0]['words']['settings']) =>
    client().request('settings.set', changes ?? {})
  await login('Cody', 'codex')
  await task('Mine', 'Hello')
  await has('Mine', 'finished')

  // The user chose something in Settings meanwhile, for another agent: the press would have taken it back.
  const opus = await shown('Opus for new tasks.', { model: 'opus' })
  expect(opus.words.title).toBe('Start new tasks with Opus 5.5?')
  await set({ defaults: { codex: { model: 'opus', effort: 'low' } } })
  const said = 'Nothing was changed: What is set for new tasks was changed meanwhile.'
  expect(await press(opus)).toMatchObject({ state: 'changed', said })
  expect((await settings()).defaults).toEqual({ codex: { model: 'opus', effort: 'low' } })
  // They wrote with another agent meanwhile, so that new tasks would not start with that model.
  const again = await shown('Then again.', { model: 'opus' })
  await task('Other', 'Hello', { account: 'Cody' })
  await has('Other', 'finished')
  expect(await press(again)).toMatchObject({
    ...{ state: 'changed', said: 'Nothing was changed: New tasks start on another agent than Claude by now.' },
  })
  expect(await starts()).toEqual(['Cody', 'opus', 'low'])
  // The model that is set for the other agent goes too, and the card says which that was.
  await set({ startsOn: idOf('Saya') })
  const cody = await shown('On Cody with Sonnet.', { login: 'Cody', model: 'sonnet' })
  expect(cody.words.rows[0]).toMatchObject({ now: 'Saya (Claude)', will: 'Cody (Codex)' })
  expect(cody.words.notes).toContain('Until now Opus 5.5, low effort was set for Codex.')
  await pause(idOf('Cody'))
  expect(await press(cody)).toMatchObject({
    ...{ state: 'changed', said: 'Nothing was changed: “Cody (Codex)” is paused.' },
  })

  // A login that has nothing left for now can be set, and the card says where new tasks start until it has.
  plan.used.set('YEC', 100)
  await client().request('account.check', { id: idOf('YEC') })
  const yec = await shown('On YEC from now on.', { login: 'YEC' })
  const now = expect.stringMatching(
    /^With this, new tasks start on Saya \(Claude\) at first, because YEC \(Claude\) has nothing left for Sonnet 5\.5 until /,
  )
  // It is so before the press too.
  expect(yec.words.rows.at(-1)).toMatchObject({ label: 'For now', now, will: now })
  expect(await press(yec)).toMatchObject({ state: 'done' })
  expect(await starts()).toEqual(['Saya', 'sonnet', null])
  plan.used.set('YEC', 10)
  await client().request('account.check', { id: idOf('YEC') })
  expect(await starts()).toEqual(['YEC', 'sonnet', null])
})

const DAY = 24 * 60 * 60_000
type Told = Pick<Settings, 'startsOn' | 'defaults' | 'lastUsed'>

/** The kind alone, with the logins and settings that it reads. */
function alone(accounts: Account[], settings: Told) {
  const store = {
    listAccounts: () => accounts,
    getAccount: (id: string) => accounts.find((account) => account.id === id),
    getSettings: () => settings,
  }
  const at = { parts: { store }, now: Date.now(), outside: null, choice: null } as unknown as CardAt
  return {
    settings,
    at,
    resolve: (values: Record<string, unknown>) => defaultModel.resolve(values, at) as object,
    says: (change: object) => defaultModel.describe(change, at) as CardWords,
  }
}

/** A login with what is full of it: for each limit its model and in how many days it resets. */
function login(label: string, full: [string | null, number | null][] = [], family: Family = 'claude'): Account {
  const limits = full.map(([model, days]): LimitWindow => {
    return { period: 'week', model, usedPercent: 100, resetsAt: days && Date.now() + days * DAY, minutes: 10_080 }
  })
  return {
    ...{ id: randomUUID(), family, label, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
    ...{ createdAt: 0, checkedAt: 0, removedAt: null },
    info: { signedIn: true, email: null, plan: null, models: MODELS, limits },
  } as unknown as Account
}
const used = (account: Account, model: string, at = 1) => ({ accountId: account.id, model, effort: null, at })

test('for now a new task starts as the card says, also on the same login, and until the last of its limits', () => {
  const day = (days: number) =>
    new Date(Date.now() + days * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const saya = login('Saya', [
    ['opus', 2],
    ['opus', 5],
  ])
  const yec = login('YEC', [[null, null]])
  const lastUsed = { claude: used(saya, 'opus') }
  const one = alone([saya, yec], { startsOn: null, defaults: {}, lastUsed })
  // Only its Opus is used up, and the other login has nothing at all: it goes on there with another model.
  const row = one.says(one.resolve({ login: 'Saya' })).rows.at(-1)
  expect(row?.label).toBe('For now')
  expect(row?.will).toMatch(
    new RegExp(
      `^With this, new tasks start with Sonnet 5\\.5 at first, because Saya \\(Claude\\) has nothing left for Opus 5\\.5 until ${day(5)}, \\d+:\\d\\d\\s[AP]M$`,
    ),
  )
  // A limit that does not say when it resets is told without a time.
  const two = alone([login('Third'), yec], { startsOn: null, defaults: {}, lastUsed: {} })
  expect(two.says(two.resolve({ login: 'YEC' })).rows.at(-1)?.will).toBe(
    'With this, new tasks start on Third (Claude) at first, because YEC (Claude) has nothing left for Sonnet 5.5',
  )
})

test('only the effort that is named changes, also while the login of the last message has nothing left', () => {
  const [saya, yec] = [login('Saya', [[null, 1]]), login('YEC')]
  const one = alone([saya, yec], { startsOn: null, defaults: {}, lastUsed: { claude: used(saya, 'opus') } })
  const change = one.resolve({ effort: 'high' })
  expect(change).toMatchObject({ will: { startsOn: null, defaults: { claude: { model: 'opus', effort: 'high' } } } })
  const words = one.says(change)
  expect(words.title).toBe('Start new tasks with Opus 5.5, high effort?')
  expect(words.rows).toMatchObject([
    { now: 'That of your last message, for now YEC (Claude)' },
    { now: 'Opus 5.5, as in your last message to Claude', will: 'Opus 5.5' },
    { now: 'Model default', will: 'High' },
  ])
  // Without a message to it, the model that its CLI takes is its default.
  const two = alone([saya, yec], { startsOn: null, defaults: {}, lastUsed: {} })
  expect(two.says(two.resolve({ login: 'YEC' })).rows[1]?.now).toBe('Sonnet 5.5, the default of Claude')
})

test('a message to another agent between the card and the press changes no line that has to stay', () => {
  const [saya, yec, cody] = [login('Saya'), login('YEC'), login('Cody', [], 'codex')]
  const defaults = { claude: { model: 'opus', effort: 'low' as const } }
  const one = alone([saya, yec, cody], { startsOn: null, defaults, lastUsed: { claude: used(saya, 'opus') } })
  const still = ({ rows, ...rest }: CardWords) => ({ ...rest, rows: rows.filter(({ moves }) => !moves) })
  for (const values of [{ login: 'YEC' }, { login: 'YEC', model: 'sonnet' }]) {
    const change = one.resolve(values)
    const before = still(one.says(change))
    one.settings.lastUsed = { ...one.settings.lastUsed, codex: used(cody, 'opus', 2) }
    expect(one.says(change).rows[0]?.now).toBe('That of your last message, now Cody (Codex)')
    expect(still(one.says(change))).toEqual(before)
    one.settings.lastUsed = { claude: used(saya, 'opus') }
  }
})

test('nor does one where the login that is set does not have the model that is set, or is signed out', () => {
  const still = ({ rows, ...rest }: CardWords) => ({ ...rest, rows: rows.filter(({ moves }) => !moves) })
  const [saya, yec, out] = [login('Saya'), login('YEC'), login('Third')]
  Object.assign(out.info ?? {}, { signedIn: false })
  const gone = { claude: { model: 'opus-of-before', effort: 'low' as const } }
  const set = { claude: { model: 'opus', effort: 'low' as const } }
  for (const [startsOn, defaults, now] of [
    [saya.id, gone, 'Opus 5.5'],
    [out.id, {}, 'Opus 5.5'],
    [out.id, set, null],
  ] as const) {
    const one = alone([saya, yec, out], { startsOn, defaults, lastUsed: { claude: used(saya, 'sonnet') } })
    const change = one.resolve({ login: 'YEC', model: 'sonnet', effort: 'high' })
    const before = one.says(change)
    one.settings.lastUsed = { claude: used(saya, 'opus', 2) }
    const after = one.says(change)
    expect(still(after)).toEqual(still(before))
    if (now) expect([before, after].map(({ rows }) => rows[1]?.now?.split(',')[0])).toEqual(['Sonnet 5.5', now])
  }
})

test('a login that is paused, signed out or used up before the press changes no line of a card that leaves it', () => {
  const defaults = { claude: { model: 'opus', effort: 'high' as const } }
  const [yec, cody] = [login('YEC'), login('Cody', [], 'codex')]
  const one = alone([yec, cody], { startsOn: cody.id, defaults, lastUsed: { claude: used(yec, 'opus') } })
  const change = one.resolve({ login: 'YEC' })
  const before = one.says(change)
  expect(before.rows.slice(0, 2)).toMatchObject([
    { now: 'Cody (Codex)', will: 'YEC (Claude)' },
    { now: 'Sonnet 5.5, the default of Codex', will: 'Opus 5.5' },
  ])
  const full = login('Cody', [[null, 1]], 'codex').info?.limits
  for (const changed of [
    { pause: { from: 0, until: null } },
    { email: 'me@example.com', info: { ...cody.info, email: 'other@example.com' } },
    { info: { ...cody.info, signedIn: false } },
    { info: { ...cody.info, limits: full } },
  ]) {
    const was = { ...cody }
    Object.assign(cody, changed)
    expect(one.says(change)).toEqual(before)
    expect(() => defaultModel.check(change as never, one.at)).not.toThrow()
    Object.assign(cody, { pause: null, email: null }, was)
  }
})

test('after a restart it says what is set, and claims nothing that it does not know', () => {
  const [saya, yec] = [login('Saya'), login('YEC')]
  const one = alone([saya, yec], { startsOn: null, defaults: {}, lastUsed: {} })
  const change = one.resolve({ login: 'YEC' })
  const settled = () => defaultModel.settle?.(change, { ...one.at, result: null })
  expect(settled()).toMatchObject({ state: 'failed', said: 'Vecdo ended before it was changed, so nothing was.' })
  one.settings.startsOn = yec.id
  expect(settled()).toMatchObject({ state: 'done' })
  one.settings.startsOn = saya.id
  expect(settled()).toMatchObject({ state: 'failed', said: expect.stringContaining('Look in Settings › Accounts') })
})
