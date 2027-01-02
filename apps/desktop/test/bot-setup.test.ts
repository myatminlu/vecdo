import {
  type Account,
  BOT_DEFAULTS,
  type BotSettings,
  type Effort,
  FULL_ACCESS_DEFAULTS,
  type Project,
  RequestError,
  type VecdoBot,
} from '@vecdo/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import type { Store } from '../../engine/src/store.ts'
import { botWorker } from '../../engine/src/vecdo-bot-rules.ts'
import { mayDo } from '../src/renderer/bot/plan.ts'
import {
  asksAccounts,
  asksWorksOn,
  backward,
  beginning,
  changesOf,
  type Draft,
  draftOf,
  hintOf,
  isUnderWay,
  joined,
  keptOf,
  keysWords,
  offeredAccounts,
  onceOn,
  onward,
  saidIn,
  shownOf,
  timeOf,
  toStep,
  workerOf,
  worksOnOf,
} from '../src/renderer/bot/setup.ts'
import { isUnsettled, settle, turnOn, whyNot } from '../src/renderer/bot/turn-on.ts'
import { accountsAt, type Info, OLD_OPUS, OPUS, SONNET } from './bot-accounts.ts'

// What the dialog "Set up Vecdo Bot" chooses beforehand, which of its steps ask something, what it says of the accounts
// and of what the bot may do, and what "Turn on" asks of the engine. Where the engine has a rule for it, the two are
// compared here, so that the dialog never promises something else than what happens.

const NOW = new Date(2026, 11, 31, 15, 0).getTime()
const HOUR = 3_600_000

const { week, account, codex, key, paused, signedOut } = accountsAt(NOW)

const own = (more: Partial<BotSettings> = {}): BotSettings => ({ ...BOT_DEFAULTS, ...more })
const BOT = { on: false, chatId: null } as VecdoBot
const USED = { on: false, chatId: 'chat' } as VecdoBot
const draft = (logins: string[], more: Partial<Draft> = {}): Draft => ({
  ...{ logins, keys: [], worksOn: null, answers: true },
  ...more,
})
const begin = (accounts: Account[], settings: BotSettings | null = null, bot = BOT) =>
  beginning({ bot, own: settings, accounts }, NOW)

// ---- What is chosen beforehand ----

test('ticked beforehand is what can be used now: signed in, not paused, with something left, and never an API key', () => {
  const elsewhere = account('Elsewhere', 0, { info: { email: 'other@example.com' } })
  const accounts = [
    account('Work', 38),
    account('Low', 95),
    account('New', null),
    codex('ChatGPT', 20),
    paused('Paused'),
    account('Empty', 100),
    signedOut('Out'),
    elsewhere,
    key('Key'),
  ]
  expect(draftOf(null, accounts, NOW)).toEqual(draft(['Work', 'Low', 'New', 'ChatGPT']))
  // A limit that has reset since is none any more, and a pause that is over neither.
  const again = account('Again', 100, { info: { limits: [week(100, { resetsAt: NOW - HOUR })], limitsAt: NOW } })
  const over = account('Over', 0, { pause: { from: 1, until: NOW - 1 } })
  expect(draftOf(null, [again, over], NOW).logins).toEqual(['Again', 'Over'])
})

test('who ticked some before, here or in Settings, finds exactly these, also a key that they ticked themselves', () => {
  const accounts = [account('Work'), account('Personal'), paused('Paused'), key('Key'), key('Other')]
  const worksOn = { accountId: 'Paused', model: 'opus', effort: null }
  const before = own({ logins: ['Paused', 'Gone'], keys: ['Key'], worksOn, answers: false })
  expect(draftOf(before, accounts, NOW)).toEqual(draft(['Paused'], { keys: ['Key'], worksOn, answers: false }))
  // Of what they had nothing is there any more: it begins like the first time, without a key.
  expect(draftOf(own({ logins: ['Gone'] }), accounts, NOW)).toEqual(draft(['Work', 'Personal']))
})

test('the accounts to choose from: Claude first, also one that is signed out, but not what a cancelled sign-in left', () => {
  const left = account('Left', null, { email: null, info: { signedIn: false } })
  const accounts = [codex('ChatGPT'), key('Key'), left, signedOut('Out'), account('Work')]
  expect(offeredAccounts(accounts).map(({ id }) => id)).toEqual(['Out', 'Work', 'ChatGPT'])
  expect(offeredAccounts(accounts, ['Left']).map(({ id }) => id)).toContain('Left')
})

// ---- The way through the steps ----

test('three accounts: every step asks something, and Back leads back the same way', () => {
  const accounts = [account('Work', 38), account('Personal', 11), codex('ChatGPT')]
  const one = begin(accounts)
  expect(one).toMatchObject({ step: 1, first: 1 })
  const two = onward(one, accounts, NOW)
  expect(two.step).toBe(2)
  const three = onward(two, accounts, NOW)
  expect(three.step).toBe(3)
  expect(backward(three, accounts, NOW).step).toBe(2)
  expect(backward(two, accounts, NOW)).toMatchObject({ step: 1, first: 1 })
})

test('a step that asks nothing is skipped: the first with one account, the second with one for the bot itself', () => {
  const only = [account('Work', 38)]
  expect(begin(only)).toMatchObject({ step: 3, first: 3, draft: draft(['Work']) })
  // With a key beside it too, which is never needed. "Change" still leads to it, and Back from there closes nothing.
  expect(begin([...only, key('Key')])).toMatchObject({ step: 3, first: 3 })
  expect(toStep(begin(only), 1)).toMatchObject({ step: 1, first: 1, returns: true })

  const two = [account('Work', 38), codex('ChatGPT')]
  expect(begin(two).step).toBe(1)
  expect(onward(begin(two), two, NOW).step).toBe(3)
  expect(backward(onward(begin(two), two, NOW), two, NOW).step).toBe(1)
  // It is asked by what is ticked, not by what there is.
  const three = [account('Work'), account('Personal')]
  expect(asksWorksOn(draft(['Work']), three, NOW)).toBe(false)
  expect(asksWorksOn(draft(['Work', 'Personal']), three, NOW)).toBe(true)
  expect(asksWorksOn(draft(['Work', 'Paused']), [account('Work'), paused('Paused')], NOW)).toBe(false)
})

test('the first step stays where one account is not enough: another agent, none at all, or one that cannot be used', () => {
  for (const accounts of [
    [],
    [codex('ChatGPT')],
    [paused('Paused')],
    [signedOut('Out')],
    [account('Empty', 100)],
    [account('Sonnet only', 0, { info: { models: [SONNET] } })],
    [key('Key')],
  ]) {
    expect(asksAccounts(accounts, NOW)).toBe(true)
    expect(begin(accounts).step).toBe(1)
  }
})

test('who had it on before is at the last step at once, unless it could not work with what they chose then', () => {
  const accounts = [account('Work', 38), account('Personal', 11), paused('Paused')]
  expect(begin(accounts, own({ logins: ['Work', 'Personal'] }), USED)).toMatchObject({ step: 3, first: 3 })
  expect(begin(accounts, own({ logins: ['Paused'] }), USED).step).toBe(1)
  expect(begin(accounts, own({ logins: ['Gone'] }), USED).step).toBe(1)
  // Ticks from Settings alone are no way through the dialog.
  expect(begin(accounts, own({ logins: ['Work', 'Personal'] })).step).toBe(1)
})

test('"Change" of the last step comes straight back to it, and only what was changed or gone through is kept', () => {
  const accounts = [account('Work', 38), account('Personal', 11)]
  const last = onward(onward(begin(accounts), accounts, NOW), accounts, NOW)
  const changing = toStep(last, 1)
  expect(changing.returns).toBe(true)
  expect(onward(changing, accounts, NOW)).toMatchObject({ step: 3, returns: false })
  const first = begin(accounts)
  expect(isUnderWay(first)).toBe(false)
  expect(isUnderWay({ ...first, draft: draft(['Work']) })).toBe(true)
  expect(isUnderWay({ ...first, step: 2 })).toBe(true)
  expect(isUnderWay({ ...first, draft: draft(['Personal', 'Work']) })).toBe(false)
})

// ---- What the engine would do with it ----

/** Numbers that are the same each time, so that a test that fails fails again. */
function dice(seed: number) {
  let at = seed
  const next = () => {
    at = (at * 1_103_515_245 + 12_345) % 2_147_483_648
    return at / 2_147_483_648
  }
  return { next, one: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)] as T }
}

test('on which account it would work, and what hinders it, is what the engine says, in 5,000 made-up worlds', () => {
  const { next, one } = dice(20_261_231)
  const engine = (accounts: Account[], settings: BotSettings, byUser: boolean) => {
    const store = {
      getSettings: () => ({ vecdoBot: settings }),
      listAccounts: () => accounts,
      lentLogins: () => new Map(),
    }
    return botWorker(store as unknown as Store, { byUser, now: NOW })
  }
  const seen = { works: 0, stops: 0, waits: 0, keeps: 0, other: 0 }
  for (let round = 0; round < 5_000; round++) {
    const accounts = Array.from({ length: Math.floor(next() * 4) }, (_, index): Account => {
      const label = `A${index}`
      const base = next() < 0.2 ? codex(label) : account(label)
      const info: Info = {
        ...(base.info as Info),
        signedIn: next() < 0.85,
        email: next() < 0.9 ? `${label}@example.com` : 'other@example.com',
        limitsAt: one([NOW, NOW, NOW, null, NOW - 5 * HOUR]),
        limits: [
          week(one([0, 20, 79, 80, 81, 95, 100]), { resetsAt: one([NOW + HOUR, NOW - HOUR, null]) }),
          week(one([0, 60, 100]), { model: one(['Opus', 'Sonnet']) }),
        ],
        models: base.family === 'claude' ? one([[SONNET, OPUS], [OLD_OPUS, OPUS], [OLD_OPUS], [SONNET]]) : [SONNET],
      }
      return { ...base, info, pause: next() < 0.15 ? { from: 1, until: one([null, NOW + HOUR, NOW - HOUR]) } : null }
    })
    const logins = accounts.filter(() => next() < 0.75).map(({ id }) => id)
    const effort: Effort | null = one(['low', 'max', null])
    const wanted = { accountId: `A${Math.floor(next() * 4)}`, model: one(['opus', OLD_OPUS.id, 'gone']), effort }
    // Without what a removed account leaves in the settings, which the dialog does not send either.
    const { worksOn } = keptOf(draft(logins, { worksOn: next() < 0.5 ? wanted : null }), accounts)
    const settings = own({ logins, worksOn })
    const says = [
      { by: engine(accounts, settings, true), mine: workerOf({ logins, worksOn }, accounts, 0, NOW) },
      { by: engine(accounts, settings, false), mine: workerOf({ logins, worksOn }, accounts, settings.keep, NOW) },
    ]
    for (const { by, mine } of says) {
      const its = 'problem' in by ? null : [by.account.id, by.model, by.effort]
      expect(mine && [mine.account.id, mine.model, mine.effort]).toEqual(its)
    }

    const hint = hintOf({ logins }, accounts, settings.keep, NOW)
    const [answers, begins] = says.map(({ by }) => !('problem' in by))
    if (answers && begins) expect(hint).toBeNull()
    if (hint?.stops) expect(answers).toBe(false)
    // What an agent has not said yet is no word of the dialog, because it says it a moment later.
    const isSaid = accounts.every(({ info }) => info?.limitsAt !== null)
    if (isSaid && !begins) expect(hint).not.toBeNull()
    seen[!answers ? (hint?.stops ? 'stops' : 'waits') : begins ? 'works' : 'keeps']++

    // Where it works on another account than the one that the user chose for it, the dialog says so, and only then.
    const [mine] = says.map(({ by }) => by)
    const isOther = worksOn !== null && mine && !('problem' in mine) && mine.account.id !== worksOn.accountId
    const chosen = hintOf({ logins, worksOn }, accounts, settings.keep, NOW)
    if (!hint) expect(chosen?.text ?? '').toContain(isOther ? `Meanwhile the bot works on ${mine.account.label}.` : '')
    if (!hint && !isOther) expect(chosen).toBeNull()
    if (hint) expect(chosen).toEqual(hint)
    if (!hint && isOther) seen.other++
  }
  // Each kind of world was there often.
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(100)
})

test('what hinders it is said with what helps, and with the time of the user', () => {
  const says = (accounts: Account[], logins = draftOf(null, accounts, NOW).logins) =>
    hintOf({ logins }, accounts, 20, NOW)
  expect(says([])).toEqual({ stops: true, text: 'The bot itself needs a Claude account. Connect one first.' })
  expect(says([codex('ChatGPT'), key('Key')])?.text).toBe('The bot itself needs a Claude account. Connect one first.')
  expect(says([signedOut('Work'), codex('ChatGPT')])?.text).toBe(
    'The bot itself needs a Claude account. Sign in to Work first.',
  )
  expect(says([account('Work'), codex('ChatGPT')], ['ChatGPT'])).toEqual({
    stops: true,
    text: 'Tick a Claude account. The bot itself works only on Claude.',
  })
  expect(says([account('Work', 0, { info: { models: [SONNET] } })])?.text).toBe(
    'Work has no Opus. The bot itself works only with an Opus of Claude.',
  )
  // Paused ones are not ticked beforehand, so resuming one is offered at once where there is nothing else.
  const asleep = says([paused('Work'), codex('ChatGPT')])
  expect(asleep).toMatchObject({
    stops: true,
    text: 'Work is paused.',
    resume: { or: 'or connect another Claude account' },
  })
  expect(asleep?.resume?.account.id).toBe('Work')
  expect(says([paused('Work'), account('Personal')], ['Work'])?.resume?.or).toBe('or tick another Claude account')
  // Used up: it can be turned on all the same, and the user knows from when on it works.
  expect(says([account('Work', 100)], ['Work'])).toEqual({
    stops: false,
    text: 'It can begin once Work has something left again: 7:00\u00a0PM.',
  })
  expect(says([account('Work', 90)])).toEqual({
    stops: false,
    text: 'It answers you, but starts nothing new until Work has more left than the 20% that stay for you.',
  })
  expect(says([account('Work', 90), account('Personal', 95)])?.text).toContain('until one of them has more left')
  expect(says([account('Work', 90), account('Personal', 10)])).toBeNull()
  // Nobody knows yet how much is left: that is no reason to say something against it.
  expect(says([account('Work', null)])).toBeNull()
})

test('an account that is chosen for the bot itself and cannot be used stays its choice, with what it works on meanwhile', () => {
  const both = [account('Work', 100), account('Personal', 11)]
  const chosen = draft(['Work', 'Personal'], { worksOn: { accountId: 'Work', model: 'opus', effort: 'high' } })
  const says = (accounts: Account[]) => hintOf(chosen, accounts, 20, NOW)
  expect(says(both)).toEqual({
    stops: false,
    text: 'Work has nothing left until 7:00\u00a0PM. Meanwhile the bot works on Personal.',
  })
  expect(shownOf(chosen, both, NOW)).toMatchObject({ account: { id: 'Work' }, model: 'opus', effort: 'high' })
  expect(says([paused('Work'), account('Personal')])?.text).toBe('Work is paused. Meanwhile the bot works on Personal.')
  expect(says([signedOut('Work'), account('Personal')])?.text).toBe(
    'Work is signed out. Meanwhile the bot works on Personal.',
  )
  // There is something left of it again, or nothing was chosen: nothing is to be said.
  expect(says([account('Work', 90), account('Personal')])).toBeNull()
  expect(hintOf(draft(['Work', 'Personal']), both, 20, NOW)).toBeNull()
  expect(shownOf(draft(['Work', 'Personal']), both, NOW)?.account.id).toBe('Personal')
})

test('an account that is removed while the dialog is open drops out, and so does the bot’s own choice of it', () => {
  const accounts = [account('Work'), account('Personal')]
  const worksOn = { accountId: 'Personal', model: 'opus', effort: null }
  const chosen = draft(['Work', 'Personal'], { keys: ['Key'], worksOn })
  expect(keptOf(chosen, [...accounts, key('Key')])).toEqual(chosen)
  expect(keptOf(chosen, [accounts[0] as Account])).toEqual(draft(['Work']))
  // So is a choice whose tick was taken away: the bot works only on a ticked one.
  expect(keptOf({ ...chosen, logins: ['Work'] }, accounts).worksOn).toBeNull()
  expect(hintOf(keptOf(chosen, []), [], 20, NOW)?.stops).toBe(true)
})

test('picking an account for the bot itself keeps its model and effort as far as that account has them', () => {
  const both = account('Work', 0, { info: { models: [SONNET, OPUS, OLD_OPUS] } })
  expect(worksOnOf(both, null)).toEqual({ accountId: 'Work', model: 'opus', effort: null })
  const old = { accountId: 'Personal', model: OLD_OPUS.id, effort: 'high' as const }
  expect(worksOnOf(both, old)).toEqual({ ...old, accountId: 'Work' })
  expect(worksOnOf(account('Personal'), { ...old, effort: 'max' })).toEqual({
    ...{ accountId: 'Personal', model: 'opus', effort: null },
  })
  expect(worksOnOf(account('Sonnet only', 0, { info: { models: [SONNET] } }), null)).toBeNull()
})

// ---- What the last step says ----

const ASKS = { push: true, publish: true, branch: false }
const project = (name: string, more: Partial<Project> = {}) =>
  ({ id: name, name, access: 'guarded', computer: false, fullPermission: null, ...more }) as Project
const once = (more: Partial<Parameters<typeof onceOn>[0]> = {}) =>
  onceOn({ ...{ full: true, answers: true, askBefore: ASKS, projects: [project('shop')] }, ...more } as never)

test('the last step says in short what it may do, as the owner chose it, with full permission and without it', () => {
  expect(once()).toEqual({
    says: [
      'It starts tasks in all your projects and answers their questions for you, when that can be undone.',
      'Money, passwords and sign-ins stay yours. The main branch, releases and production it touches only when you write it yourself.',
    ],
    rows: [
      {
        ...{ goes: 'now', name: 'At once' },
        text: 'Start, stop and answer tasks, run their commands in the guard, push their own branches',
      },
      {
        ...{ goes: 'undo', name: 'With Undo for 7 days' },
        text: 'Delete files, change a database on this computer',
      },
      {
        ...{ goes: 'words', name: 'When you write it' },
        text: 'Production, the main branch, releases, messages to people',
      },
      { goes: 'never', name: 'Never', text: 'Money, passwords, keys, sign-ins, your devices' },
    ],
    besides: 'What you let go without a question before, like with “Always allow”, still goes.',
  })
  const asked = once({ full: false })
  expect(asked.says[1]).toContain('it touches only after your click.')
  expect(asked.rows.map(({ name }) => name)).toEqual(['At once', 'With Undo for 7 days', 'After your click', 'Never'])
  expect(asked.rows.at(-1)?.text).toBe('Money, passwords, keys, sign-ins, Full access')
  // It answers nothing: every question of its tasks is the user's, also about what could be undone.
  const silent = once({ full: false, answers: false })
  expect(silent.says[0]).toBe('It starts tasks in all your projects. Every question of its tasks comes to you.')
  expect(silent.rows.map(({ goes }) => goes)).toEqual(['now', 'click', 'never'])
  expect(silent.rows[1]?.text).toMatch(/^Deleting files, production/)
})

test('it follows the settings of the user in every combination, and says nothing else than the long list in Settings', () => {
  const both = [true, false]
  for (const full of both)
    for (const push of both)
      for (const publish of both)
        for (const access of ['guarded', 'full'] as const)
          for (const merge of ['nowhere', 'all'] as const) {
            const projects = [project('shop', { access }), project('This computer', { computer: true, access: 'full' })]
            const fullAccess = { ...FULL_ACCESS_DEFAULTS, merge }
            const askBefore = { ...ASKS, push, publish }
            const short = once({ full, askBefore, projects, fullAccess })
            const long = mayDo({ full, askBefore, projects, fullAccess })
            const [says, rows] = [short.says.join(' '), short.rows.map(({ name, text }) => `${name}: ${text}`)]
            // What is the user's own, by their words or their click, as both list it.
            for (const words of [rows[2] ?? '', long[2]?.detail.split('. ')[0] ?? '']) {
              expect(/production/i.test(words)).toBe(push)
              expect(/the main branch/i.test(words)).toBe(push)
              expect(/releases/i.test(words)).toBe(publish)
            }
            expect(says.includes('main branch')).toBe(push)
            expect(says.includes('eleases')).toBe(publish)
            expect(says.includes('Full access')).toBe(access === 'full' && (push || publish))
            // What goes otherwise stands under it, word for word as there.
            expect(long[2]?.detail).toContain(short.besides)
            expect(short.besides.includes('Projects with Full access')).toBe(access === 'full')
            expect(short.besides.includes('Still yours')).toBe(access === 'full' && merge === 'all')
            expect(short.besides.includes('You turned off being asked')).toBe(!push || !publish)
            expect(short.besides).not.toContain('This computer')
          }
})

test('Full access lets it only what the user does not keep for themselves in every project', () => {
  const projects = [project('shop', { access: 'full' }), project('bank')]
  const said = (fullAccess: Partial<typeof FULL_ACCESS_DEFAULTS>, more: Parameters<typeof once>[0] = {}) =>
    once({ projects, fullAccess: { ...FULL_ACCESS_DEFAULTS, ...fullAccess }, ...more }).says[1]
  const lets = 'only when you write it yourself, but for what Full access lets it do in shop.'
  expect(said({})).toContain(lets)
  expect(said({ merge: 'all', deploy: 'all' })).toContain(lets)
  // In a web frontend only, and nobody knows here which project has one: the line below says where.
  expect(said({ merge: 'web', deploy: 'web', publish: 'web' })).toContain(lets)
  expect(said({ merge: 'all', deploy: 'all', publish: 'all' })).toMatch(/only when you write it yourself\.$/)
  // Of what is asked at all: here releases are not.
  const askBefore = { ...ASKS, publish: false }
  expect(said({ merge: 'all', deploy: 'all' }, { askBefore })).toMatch(/only when you write it yourself\.$/)
})

test('a project with a word of its own about full permission is named, because the rows above do not count there', () => {
  const asks = [project('bank', { fullPermission: false }), project('shop', { fullPermission: true })]
  expect(once({ projects: asks }).besides).toMatch(/^bank is set to ask you first, and still does\. /)
  expect(once({ full: false, projects: asks }).besides).toMatch(/^Nothing waits for a click in shop, where full/)
  const computer = project('This computer', { computer: true, fullPermission: false })
  expect(once({ projects: [computer] }).besides).toMatch(/^What you let go/)
  // A push of a branch is asked only where the user said so and the bot does not answer.
  const branch = { full: false, askBefore: { ...ASKS, branch: true } }
  expect(once(branch).rows[0]?.text).toContain('push their own branches')
  expect(once({ ...branch, answers: false }).rows[0]?.text).not.toContain('push')
  expect(once({ ...branch, answers: false }).rows[1]?.text).toContain('pushing a branch')
})

test('names are short, a key says how far it goes, and a time is one of the user with AM or PM', () => {
  expect(joined(['Work', 'Personal', 'ChatGPT'])).toBe('Work, Personal, ChatGPT')
  expect(joined(['Work', 'Personal', 'ChatGPT', 'A', 'B'])).toBe('Work, Personal, ChatGPT +2')
  const accounts = [key('API key'), key('Other', { budget: null })]
  expect(keysWords({ keys: [] }, accounts)).toBe('None ticked, they cost money')
  expect(keysWords({ keys: ['API key'] }, accounts)).toBe('API key, $12.40 of $20 left')
  expect(timeOf(new Date(2026, 11, 31, 19, 0).getTime(), NOW)).toBe('7:00\u00a0PM')
  expect(timeOf(new Date(2027, 0, 2, 8, 45).getTime(), NOW)).toBe('Sat\u00a08:45\u00a0AM')
})

// ---- What "Turn on" asks of the engine ----

const IDS = { projectId: 'p', workspaceId: 'w', chatId: 'c' }
const LOST = new Error('The connection to the engine was closed')

/** An engine that keeps the settings of the bot, whose requests can be refused or lost, before or after it did them. */
function engine(first: Partial<BotSettings> = {}) {
  const state = { own: own(first), on: false }
  /** What turning the bot on still waits for, like for its chat, and the last switch: it does one after the other. */
  let works: Promise<void> | undefined
  let switching: Promise<unknown> = Promise.resolve()
  /** All that it was asked, but what its settings are, which is read before anything is written. */
  const asked: [string, unknown][] = []
  const fails = new Map<string, { error: Error; done: boolean }>()
  const does: Record<string, (params: never) => unknown> = {
    'settings.get': () => ({ vecdoBot: state.own }),
    'settings.set': ({ vecdoBot }: { vecdoBot: Partial<BotSettings> }) => {
      state.own = { ...state.own, ...vecdoBot }
    },
    // Turned on it keeps with that whether it answers, and turned off it leaves that as it is.
    'bot.switch': ({ on, answers }: { on: boolean; answers?: boolean }) => {
      switching = switching.then(async () => {
        if (on) await works
        if (on && answers !== undefined) state.own = { ...state.own, answers }
        state.on = on
        return { on }
      })
      return switching
    },
    'bot.get': () => ({ on: state.on }),
  }
  const request = vi.fn(async (method: string, params: unknown) => {
    if (method !== 'settings.get') asked.push([method, params])
    const failure = fails.get(method)
    fails.delete(method)
    if (failure && !failure.done) throw failure.error
    const result = does[method]?.(params as never)
    if (failure) throw failure.error
    return result
  })
  return {
    ...{ state, asked, client: { request } as never },
    /** The next request of this kind fails. `done`: the engine did it all the same, only its answer was lost. */
    fail: (method: string, error: Error, done = false) => void fails.set(method, { error, done }),
    /** Turning the bot on takes the engine until what this gives is called. */
    takesTime: () => {
      const { promise, resolve } = Promise.withResolvers<void>()
      works = promise
      return resolve
    },
    methods: () => asked.map(([method]) => method),
  }
}
// What is owed lives in the window, so a test never leaves something for the next one.
afterEach(async () => {
  await settle(engine().client, IDS)
  expect(isUnsettled()).toBe(false)
})

/** The connection ends while the engine turns the bot on, and is back before that is done. Gives how it was meanwhile. */
async function lostMeanwhile(at: ReturnType<typeof engine>, chosen: Draft) {
  const ends = at.takesTime()
  at.fail('bot.switch', LOST, true)
  await expect(turnOn(at.client, { draft: chosen, ids: IDS })).rejects.toBe(LOST)
  const settled = settle(at.client, IDS)
  await new Promise((resolve) => setTimeout(resolve))
  const meanwhile = structuredClone(at.state)
  ends()
  expect(await settled).toMatchObject({ on: false })
  expect(isUnsettled()).toBe(false)
  return meanwhile
}

test('Turn on keeps the choices first and only what is new of them, and turns the bot on after that', async () => {
  const at = engine({ keep: 35, agents: 4 })
  const worksOn = { accountId: 'Work', model: 'opus', effort: null }
  await turnOn(at.client, { draft: draft(['Work'], { worksOn }), ids: IDS })
  expect(at.asked).toEqual([
    ['settings.set', { vecdoBot: { logins: ['Work'], worksOn } }],
    ['bot.switch', { on: true, ...IDS, answers: true }],
  ])
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Work'], worksOn, keep: 35, agents: 4 } })
  expect(isUnsettled()).toBe(false)

  // Nothing is new: one request, and no word of a key, which an older engine would not know.
  const same = engine({ logins: ['Work'] })
  await turnOn(same.client, { draft: draft(['Work'], { answers: false }), ids: IDS })
  expect(same.asked).toEqual([['bot.switch', { on: true, ...IDS, answers: false }]])
  expect(changesOf(saidIn(null), draft([]))).toEqual({})
  expect(changesOf(saidIn(own({ worksOn })), draft([]))).toEqual({ worksOn: null })
})

test('it does not get on: the settings have again what they had, and nothing else is touched', async () => {
  const before = { logins: ['Personal'], keys: ['Key'], keep: 35 }
  const at = engine(before)
  at.fail('bot.switch', new RequestError('internal', 'No room on the disk'))
  const choices = { draft: draft(['Work', 'Personal'], { keys: ['Key'], answers: false }), ids: IDS }
  await expect(turnOn(at.client, choices)).rejects.toThrow('No room on the disk')
  expect(isUnsettled()).toBe(true)
  expect((await settle(at.client, IDS))?.on).toBe(false)
  // Whether it answers too: the engine did not get to that, and would take it for a word of the user.
  expect(at.asked.slice(2)).toEqual([
    ['bot.get', {}],
    ['settings.set', { vecdoBot: { logins: ['Personal'] } }],
  ])
  expect(at.state).toEqual({ on: false, own: own(before) })
  // The second try is the first one again, with the same ids, so that there is no second chat.
  await turnOn(at.client, choices)
  expect(at.asked.filter(([method]) => method === 'bot.switch').map(([, params]) => params)).toEqual([
    { on: true, ...IDS, answers: false },
    { on: true, ...IDS, answers: false },
  ])
  expect(at.state).toMatchObject({ on: true, own: { answers: false } })
})

test('what is new is told from the settings as they are at the press, also when somebody changed them a moment before', async () => {
  const at = engine({ logins: ['Work', 'Personal'] })
  // The window still shows both as ticked, and in this moment one of them is not any more.
  at.state.own = { ...at.state.own, logins: ['Personal'] }
  await turnOn(at.client, { draft: draft(['Work', 'Personal']), ids: IDS })
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Work', 'Personal'] } })
  // Before that is known nothing is written, so nothing has to be given back.
  const away = engine({ logins: ['Personal'] })
  away.fail('settings.get', LOST)
  await expect(turnOn(away.client, { draft: draft(['Work']), ids: IDS })).rejects.toBe(LOST)
  expect(isUnsettled()).toBe(false)
  expect(away.asked).toEqual([])
})

test('the choices are refused: nothing was changed, so the bot is not turned on and nothing is given back', async () => {
  const at = engine({ logins: ['Personal'] })
  at.fail('settings.set', new RequestError('invalid', '"Work" was removed'))
  await expect(turnOn(at.client, { draft: draft(['Work']), ids: IDS })).rejects.toThrow('removed')
  expect(await settle(at.client, IDS)).toBeNull()
  expect(at.methods()).toEqual(['settings.set'])
})

test('the connection is lost at any moment: once it is back Vecdo looks how it ended, and nothing stays half', async () => {
  for (const { lost, done, kept } of [
    { lost: 'settings.set', done: false, kept: false },
    { lost: 'settings.set', done: true, kept: true },
    { lost: 'bot.switch', done: false, kept: true },
  ]) {
    const at = engine({ logins: ['Personal'] })
    at.fail(lost, LOST, done)
    await expect(turnOn(at.client, { draft: draft(['Work']), ids: IDS })).rejects.toBe(LOST)
    expect(at.state.own.logins).toEqual([kept ? 'Work' : 'Personal'])
    // It is still away, and then away once more at each thing that it asks in the middle.
    for (const next of ['bot.get', 'settings.get', ...(kept ? ['settings.set'] : [])]) {
      at.fail(next, LOST)
      await expect(settle(at.client, IDS)).rejects.toBe(LOST)
      expect(isUnsettled()).toBe(true)
    }
    const before = at.asked.length
    expect((await settle(at.client, IDS))?.on).toBe(false)
    expect(at.state).toEqual({ on: false, own: own({ logins: ['Personal'] }) })
    // Where the engine had kept nothing of it, nothing is written either.
    expect(at.methods().slice(before).includes('settings.set')).toBe(kept)
  }
  // Only the answer was lost: it is on, and what was chosen stays.
  const at = engine({ logins: ['Personal'] })
  at.fail('bot.switch', LOST, true)
  await expect(turnOn(at.client, { draft: draft(['Work']), ids: IDS })).rejects.toBe(LOST)
  expect((await settle(at.client, IDS))?.on).toBe(true)
  expect(at.state).toMatchObject({ on: true, own: { logins: ['Work'] } })
})

test('the engine is still at it when the connection is back: that press is over before anything is given back', async () => {
  const at = engine({ logins: ['Personal'], answers: true })
  const meanwhile = await lostMeanwhile(at, draft(['Work'], { answers: false }))
  // It said that the bot is off, and would have turned it on a moment later: with "Personal", which the user did not see
  // there.
  expect(meanwhile).toEqual({ on: false, own: own({ logins: ['Work'], answers: true }) })
  expect(at.asked.slice(2)).toEqual([
    ['bot.get', {}],
    ['bot.switch', { on: false, ...IDS }],
    ['settings.set', { vecdoBot: { logins: ['Personal'] } }],
    ['settings.set', { vecdoBot: { answers: true } }],
  ])
  expect(at.state).toEqual({ on: false, own: own({ logins: ['Personal'], answers: true }) })
})

test('whether it answers is given back where the engine kept it with the switch, and only there', async () => {
  for (const { said, chosen, back } of [
    { said: true, chosen: false, back: true },
    // What the user took away once does not come back with a press that did not work.
    { said: false, chosen: true, back: false },
    // Where nobody ever said it, it counts as on in the dialog and in Settings, and no request makes it unsaid again.
    { said: undefined, chosen: false, back: true },
    { said: undefined, chosen: true, back: null },
    { said: false, chosen: false, back: null },
  ]) {
    const at = engine({ logins: ['Work'], ...(said !== undefined && { answers: said }) })
    await lostMeanwhile(at, draft(['Work'], { answers: chosen }))
    const given = at.asked.flatMap(([method, params]) => (method === 'settings.set' ? [params] : []))
    expect(given).toEqual(back === null ? [] : [{ vecdoBot: { answers: back } }])
    expect(saidIn(at.state.own).answers).toBe(said ?? true)
  }
  // The press never came to the engine.
  const at = engine({ logins: ['Work'], answers: true })
  at.fail('bot.switch', LOST)
  await expect(turnOn(at.client, { draft: draft(['Work'], { answers: false }), ids: IDS })).rejects.toBe(LOST)
  expect((await settle(at.client, IDS))?.on).toBe(false)
  expect(at.methods()).toEqual(['bot.switch', 'bot.get', 'bot.switch'])
})

test('the engine itself ended in the middle: what the user had taken away is said again, because it is not there then', async () => {
  const at = engine({ logins: ['Work'], answers: false })
  at.fail('bot.switch', LOST)
  await expect(turnOn(at.client, { draft: draft(['Work']), ids: IDS })).rejects.toBe(LOST)
  // The engine keeps the signature of a press before it does it, so the one of what was said before counts no more.
  const { answers: _, ...rest } = at.state.own
  at.state.own = rest
  expect((await settle(at.client, IDS))?.on).toBe(false)
  expect(at.state).toEqual({ on: false, own: own({ logins: ['Work'], answers: false }) })
})

test('what cannot be given back, like an account that was removed meanwhile, is not tried again and again', async () => {
  const at = engine({ logins: ['Personal'] })
  at.fail('bot.switch', new RequestError('internal', 'No'))
  await expect(turnOn(at.client, { draft: draft(['Work']), ids: IDS })).rejects.toThrow('No')
  at.fail('settings.set', new RequestError('invalid', '"Personal" was removed'))
  expect((await settle(at.client, IDS))?.on).toBe(false)
  expect(isUnsettled()).toBe(false)
})

test('one thing that cannot be given back holds up no other, like a key that costs money or that it answers', async () => {
  const at = engine({ logins: ['Personal'], answers: false })
  const request = vi.mocked((at.client as { request: (method: string, params: unknown) => Promise<unknown> }).request)
  const does = request.getMockImplementation()
  // The engine does all of a request or nothing of it.
  request.mockImplementation(async (method, params) => {
    if (JSON.stringify(params).includes('Personal')) throw new RequestError('invalid', '"Personal" was removed')
    return does?.(method, params)
  })
  await lostMeanwhile(at, draft(['Work'], { keys: ['Key'] }))
  expect(at.state).toEqual({ on: false, own: own({ logins: ['Work'], keys: [], answers: false }) })
})

test('why it is not on is one sentence, and that the choices are still there', () => {
  expect(whyNot(new RequestError('internal', 'No room on the disk'))).toBe(
    'It is not turned on. No room on the disk. Your choices are kept.',
  )
  expect(whyNot(new Error('Unlock your Mac first.'))).toBe(
    'It is not turned on. Unlock your Mac first. Your choices are kept.',
  )
  expect(whyNot(LOST)).toBe('It is not turned on: the connection to the engine was lost. Your choices are kept.')
})
