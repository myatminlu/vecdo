import {
  type Account,
  ago,
  type BotSettings,
  isBotModel,
  isPaused,
  leftAgainAt,
  leftNow,
  loginChanged,
  type Model,
  namesOf,
  type Project,
  type Settings,
  type Stays,
  type VecdoBot,
} from '@vecdo/protocol'
import type { Choice } from '../composer/choice.ts'
import { keyLeft, moment } from '../composer/limits.ts'
import { botAccounts } from './choice.ts'
import { type Allowed, BOT_NAME, letGo } from './plan.ts'

// "Set up Vecdo Bot", as the owner chose on 2026-12-31: a dialog in three steps, each of which asks one thing. Which
// accounts the bot and its tasks may use, on which of them it works itself, and what it does once it is on. Settings ›
// Vecdo Bot has the same choices for later (`BotSettings`). No React here, so that tests can check it.

/** What every button that opens it is called, and the dialog itself. */
export const SET_UP = `Set up ${BOT_NAME}`

/** What the user has chosen so far. The engine hears nothing of it before "Turn on" (turn-on.ts). */
export interface Draft {
  logins: readonly string[]
  keys: readonly string[]
  worksOn: NonNullable<BotSettings['worksOn']> | null
  answers: boolean
}

export type Step = 1 | 2 | 3

/** The dialog from when it opens until the bot is on, also while it is closed in between. */
export interface SetUp {
  draft: Draft
  /** What was chosen when it began, by which it is seen whether the user changed something. */
  began: Draft
  step: Step
  /** The first step that this user gets to. There the button beside the main one closes the dialog, else it goes back. */
  first: Step
  /** They came from the last step to change one thing, so "Continue" goes straight back there. */
  returns: boolean
}

// ---- The accounts ----

/** The Opus that the bot takes of an account where the user chose none, as the engine does (`opusOf` there). */
export function opusOf({ info }: Account): Model | undefined {
  const models = info?.models.filter(isBotModel) ?? []
  return models.find(({ older }) => !older) ?? models[0]
}

/** Like "27%", or "27% 42m ago" where its agent has not said it since. */
export const leftText = ({ left, old }: Pick<Stands, 'left' | 'old'>, now = Date.now()): string =>
  `${Math.round(left ?? 0)}%${old === null ? '' : ` ${ago(old, now)} ago`}`

/** How an account stands now, for what the bot can do with it. */
export interface Stands {
  /** Nobody is signed in to it any more, or somebody else is. */
  out: boolean
  paused: boolean
  /** Percent. `null` while its agent has not said it. */
  left: number | null
  /** What is left at least, where its agent said that long ago: by this the engine decides (`careful` of `leftNow`). */
  careful: number | null
  /** When that was, while it is too long ago to be what is left now. */
  old: number | null
  /** When it has something again, while nothing is left and its agent says when. */
  again: number | null
}

/** What is left counts for the model of the bot itself on an account of Claude, and else for the usual one of its tasks. */
export function standsOf(account: Account, now = Date.now()): Stands {
  const { family, info } = account
  const usual = info?.models.find(({ isDefault }) => isDefault)
  const model = ((family === 'claude' ? opusOf(account) : undefined) ?? usual)?.id ?? null
  const { left, careful, sure, at } = leftNow(account, model, now)
  return {
    out: !info?.signedIn || loginChanged(account) !== null,
    paused: isPaused(account, now),
    left,
    careful,
    old: sure ? null : at,
    again: left === 0 ? leftAgainAt(info?.limits ?? [], model, now) : null,
  }
}

/** Whether something can begin on it now. What its agent has not said yet does not count against it. */
export function isUsable(account: Account, now = Date.now()): boolean {
  const { out, paused, left } = standsOf(account, now)
  return !out && !paused && left !== 0
}

/**
 * The accounts of a plan to choose from, those of Claude first, on which the bot works itself. Also one that is signed out,
 * because the user can sign in to it right there, but not what a sign-in left that was cancelled.
 */
export function offeredAccounts(accounts: readonly Account[], ticked: readonly string[] = []): Account[] {
  const first = ({ family }: Account) => (family === 'claude' ? 0 : 1)
  return accounts
    .filter(({ id, kind, email, info }) => kind === 'login' && (info?.signedIn || email || ticked.includes(id)))
    .toSorted((a, b) => first(a) - first(b))
}

/** The accounts among which the user can choose the one of the bot itself: ticked, with an Opus, and not paused. */
export const choosable = ({ logins }: Pick<Draft, 'logins'>, accounts: readonly Account[], now = Date.now()) =>
  botAccounts(accounts, logins).filter((account) => {
    const { out, paused } = standsOf(account, now)
    return !out && !paused
  })

/**
 * With what the bot would work now, as the engine takes it (`botWorker` there): the account that the user chose while it
 * can, else of the ticked ones the one with the most left. `keep`: the percent that stay for the user, which is nothing
 * for what they write to the bot themselves. `null`: it cannot work now.
 */
export function workerOf(
  { logins, worksOn }: Pick<Draft, 'logins' | 'worksOn'>,
  accounts: readonly Account[],
  keep = 0,
  now = Date.now(),
): Choice | null {
  const able = choosable({ logins }, accounts, now).flatMap((account) => {
    const wanted = worksOn?.accountId === account.id ? worksOn : null
    const listed = account.info?.models.find(({ id }) => id === wanted?.model)
    const model = (listed ?? opusOf(account))?.id
    // By the same figure as the engine, which an old one only makes less (`closedFor`).
    const { left: said, careful: left } = leftNow(account, model ?? null, now)
    if (!model || (said !== null && said <= 0) || (left === null ? keep > 0 : left < keep)) return []
    const effort = wanted?.effort && listed?.efforts.includes(wanted.effort) ? wanted.effort : null
    return [{ choice: { account, model, effort }, isChosen: wanted !== null, left: left ?? 0 }]
  })
  const [best] = able.toSorted((a, b) => Number(b.isChosen) - Number(a.isChosen) || b.left - a.left)
  return best?.choice ?? null
}

/** What stands there as its choice: that of the user, also while it cannot be used, as in Settings, else what Vecdo takes. */
export function shownOf(
  draft: Pick<Draft, 'logins' | 'worksOn'>,
  accounts: readonly Account[],
  now = Date.now(),
): Choice | null {
  const { logins, worksOn } = draft
  const works = workerOf(draft, accounts, 0, now)
  const account = botAccounts(accounts, logins).find(({ id }) => id === worksOn?.accountId)
  if (!account || !worksOn || works?.account.id === account.id) return works
  return { account, model: worksOn.model, effort: worksOn.effort }
}

/** The choice of an account for the bot itself, which keeps the model and the effort of before as far as it has them. */
export function worksOnOf(account: Account, before: Draft['worksOn']): Draft['worksOn'] {
  const [own] = botAccounts([account], [account.id])
  const model = own?.info?.models.find(({ id }) => id === before?.model) ?? (own && opusOf(own))
  if (!model) return null
  const effort = before?.effort && model.efforts.includes(before.effort) ? before.effort : null
  return { accountId: account.id, model: model.id, effort }
}

// ---- What is chosen, and the way through ----

/**
 * What is chosen when the dialog opens: what the user ticked before, here or in Settings, else every account that can be
 * used now. Never an API key by itself, because that costs money.
 */
export function draftOf(own: BotSettings | null | undefined, accounts: readonly Account[], now = Date.now()): Draft {
  const said = saidIn(own)
  const ticked = within(said.logins, accounts)
  const usable = offeredAccounts(accounts).filter((account) => isUsable(account, now))
  return { ...said, logins: ticked.length > 0 ? ticked : usable.map(({ id }) => id) }
}

/** What the settings say of all that the dialog asks. That it answers is part of turning it on, unless they took that away. */
export const saidIn = (own: BotSettings | null | undefined): Draft => ({
  logins: own?.logins ?? [],
  keys: own?.keys ?? [],
  worksOn: own?.worksOn ?? null,
  answers: own?.answers ?? true,
})

const within = (ids: readonly string[], accounts: readonly Account[]) =>
  ids.filter((id) => accounts.some((account) => account.id === id))

/** The choices as far as they can be kept: an account can be removed meanwhile, and the bot works only on a ticked one. */
export function keptOf({ logins, keys, worksOn, answers }: Draft, accounts: readonly Account[]): Draft {
  const kept = within(logins, accounts)
  return {
    logins: kept,
    keys: within(keys, accounts),
    worksOn: worksOn && kept.includes(worksOn.accountId) ? worksOn : null,
    answers,
  }
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id))
const sameWorker = (a: Draft['worksOn'], b: Draft['worksOn']) =>
  a?.accountId === b?.accountId && a?.model === b?.model && (a?.effort ?? null) === (b?.effort ?? null)

/** What `to` has other than `from`: all that is written into the settings, or given back to them. */
export function changesOf(
  from: Draft,
  { logins, keys, worksOn, answers }: Draft,
): Partial<Pick<BotSettings, 'logins' | 'keys' | 'worksOn' | 'answers'>> {
  return {
    ...(sameIds(from.logins, logins) ? {} : { logins: [...logins] }),
    ...(sameIds(from.keys, keys) ? {} : { keys: [...keys] }),
    ...(sameWorker(from.worksOn, worksOn) ? {} : { worksOn }),
    ...(from.answers === answers ? {} : { answers }),
  }
}

export const isSame = (a: Draft, b: Draft): boolean => Object.keys(changesOf(a, b)).length === 0

/** Whether the first step asks something: not where there is one account alone, on which the bot can work. */
export function asksAccounts(accounts: readonly Account[], now = Date.now()): boolean {
  const [only, ...others] = offeredAccounts(accounts)
  return !only || others.length > 0 || only.family !== 'claude' || !isUsable(only, now) || !opusOf(only)
}

/** Whether the second step asks something: not where the bot itself has one account to work on at most. */
export const asksWorksOn = (draft: Pick<Draft, 'logins'>, accounts: readonly Account[], now = Date.now()): boolean =>
  choosable(draft, accounts, now).length > 1

/**
 * How the dialog begins. Who had the bot on before finds what they chose then and is at the last step at once, unless it
 * cannot work with that any more, and so is who has nothing to choose.
 */
export function beginning(
  { bot, own, accounts }: { bot: VecdoBot; own: BotSettings | null | undefined; accounts: readonly Account[] },
  now = Date.now(),
): SetUp {
  const draft = draftOf(own, accounts, now)
  const isKnown = bot.chatId !== null && within(own?.logins ?? [], accounts).length > 0
  const asks = isKnown ? hintOf(draft, accounts, 0, now)?.stops === true : asksAccounts(accounts, now)
  const step = asks ? 1 : 3
  return { draft, began: draft, step, first: step, returns: false }
}

/** After "Continue". */
export function onward(setUp: SetUp, accounts: readonly Account[], now = Date.now()): SetUp {
  const { draft, step, returns } = setUp
  const next = step === 1 && !returns && asksWorksOn(draft, accounts, now) ? 2 : 3
  return { ...setUp, step: next, returns: false }
}

/** After "Back". */
export function backward(setUp: SetUp, accounts: readonly Account[], now = Date.now()): SetUp {
  const { draft, step } = setUp
  const before = step === 3 && asksWorksOn(draft, accounts, now) ? 2 : 1
  return { ...setUp, step: before, first: Math.min(setUp.first, before) as Step, returns: false }
}

/** To an earlier step by its name, or from the last one to change what stands there. */
export const toStep = (setUp: SetUp, step: Step): SetUp => ({
  ...setUp,
  step,
  first: Math.min(setUp.first, step) as Step,
  returns: setUp.step === 3,
})

/** Whether something of it would be lost if it began anew: the user went on, or chose something else. */
export const isUnderWay = ({ draft, began, step, first }: SetUp): boolean => step !== first || !isSame(draft, began)

// ---- What hinders the bot with these choices ----

export interface Hint {
  /** It could never begin with these choices, so nothing goes on with them. */
  stops: boolean
  text: string
  /** The paused account that the user can resume right there, and what else they can do. */
  resume?: { account: Account; or: string }
}

/**
 * What keeps the bot from working with these choices, before it is turned on. It says the same as the engine would then
 * (`botWorker` there), and what helps. `null`: nothing does, or its agent only has not said yet how much is left.
 */
export function hintOf(
  draft: Pick<Draft, 'logins'> & Partial<Pick<Draft, 'worksOn'>>,
  accounts: readonly Account[],
  keep: number,
  now = Date.now(),
): Hint | null {
  const claude = offeredAccounts(accounts).filter(({ family }) => family === 'claude')
  const signedIn = claude.filter((account) => !standsOf(account, now).out)
  if (signedIn.length === 0) {
    const [out] = claude
    const helps = out ? `Sign in to ${out.label} first.` : 'Connect one first.'
    return { stops: true, text: `The bot itself needs a Claude account. ${helps}` }
  }
  const isPausedNow = (account: Account) => standsOf(account, now).paused
  const chosen = signedIn.filter(({ id }) => draft.logins.includes(id))
  if (chosen.length === 0 && !signedIn.every(isPausedNow))
    return { stops: true, text: 'Tick a Claude account. The bot itself works only on Claude.' }
  // Where all of them are paused none is ticked beforehand, and resuming one is what helps.
  const ticked = chosen.length > 0 ? chosen : signedIn
  // An account that has not said yet which models it has is not one without an Opus.
  const own = ticked.filter((account) => opusOf(account) || account.info?.models.length === 0)
  const [first] = own
  if (!first) {
    const none = ticked.length === 1 ? `${ticked[0]?.label} has no Opus.` : 'None of these Claude accounts has an Opus.'
    return { stops: true, text: `${none} The bot itself works only with an Opus of Claude.` }
  }
  const open = own.flatMap((account) => {
    const { paused, left, careful, again } = standsOf(account, now)
    return paused ? [] : [{ left, careful, again, name: account.label }]
  })
  if (open.length === 0) {
    const does = signedIn.every(isPausedNow) ? 'connect' : 'tick'
    return {
      stops: true,
      text: `${first.label} is paused.`,
      resume: { account: first, or: `or ${does} another Claude account` },
    }
  }
  /** Of whom it is about: the one there is, or one of several. */
  const one = (some: readonly { name: string }[]) => (some.length === 1 ? some[0]?.name : 'one of them')
  const something = open.filter(({ left }) => left !== 0)
  if (something.length === 0) {
    const [next] = open.filter(({ again }) => again !== null).toSorted((a, b) => (a.again ?? 0) - (b.again ?? 0))
    return {
      stops: false,
      text: next?.again
        ? `It can begin once ${next.name} has something left again: ${timeOf(next.again, now)}.`
        : `It can begin once ${one(open)} has something left again.`,
    }
  }
  if (something.some(({ careful }) => careful === null || careful >= keep)) return insteadOf(draft, accounts, now)
  const until = `until ${one(something)} has more left than the ${keep}% that stay for you`
  return { stops: false, text: `It answers you, but starts nothing new ${until}.` }
}

/** Why the bot does not work on the account that the user chose for it, and on which one it does meanwhile. */
function insteadOf(
  { logins, worksOn = null }: Parameters<typeof hintOf>[0],
  accounts: readonly Account[],
  now: number,
): Hint | null {
  const chosen = accounts.find(({ id }) => id === worksOn?.accountId)
  const takes = workerOf({ logins, worksOn }, accounts, 0, now)?.account
  if (!chosen || !takes || takes.id === chosen.id) return null
  const { out, paused, again } = standsOf(chosen, now)
  const until = again === null ? '' : ` until ${timeOf(again, now)}`
  const why = out ? 'is signed out' : paused ? 'is paused' : opusOf(chosen) ? `has nothing left${until}` : 'has no Opus'
  return { stops: false, text: `${chosen.label} ${why}. Meanwhile the bot works on ${takes.label}.` }
}

// ---- Words ----

/** A time to act on, like "7:00 PM" today or "Sat 8:45 AM", by the clock of the user. It stays together in a line. */
export const timeOf = (at: number, now = Date.now()): string =>
  moment(at, now)
    .replace(/\b[ap]m\b/, (half) => half.toUpperCase())
    .replaceAll(' ', '\u00a0')

/** Names in one line, like "Work, Personal, ChatGPT +2". */
export const joined = (names: readonly string[]): string =>
  names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ')

/** The ticked API keys, each with how far it goes, because they are the only ones that cost money. */
export function keysWords({ keys }: Pick<Draft, 'keys'>, accounts: readonly Account[]): string {
  const ticked = accounts.filter(({ id }) => keys.includes(id))
  return ticked.length === 0
    ? 'None ticked, they cost money'
    : joined(ticked.map((key) => `${key.label}, ${keyLeft(key)}`))
}

/** What becomes of a step that the bot or one of its tasks wants to do. */
export type Goes = 'now' | 'undo' | 'words' | 'click' | 'never'

/** What the last step says of the bot once it is on. */
export interface OnceOn {
  /** Before all else, in two sentences. */
  says: [string, string]
  rows: { goes: Goes; name: string; text: string }[]
  /** What goes otherwise than these rows say, because the user set it so. */
  besides: string
}

const capital = (words: string) => words.replace(/^./, (first) => first.toUpperCase())
const listed = (words: readonly string[]) => words.join(', ').replace(/, ([^,]*)$/, ' and $1')

/**
 * What the bot does once it is on, in short: the same as `mayDo` says in Settings, as the settings of the user have it now.
 * Nothing here changes it. `answers`: it answers for the user, which is part of the choices.
 */
export function onceOn({
  answers,
  ...allowed
}: Omit<Allowed, 'askBefore' | 'projects'> & {
  answers: boolean
  askBefore: Settings['askBefore']
  projects: readonly Pick<Project, 'name' | 'access' | 'computer' | 'fullPermission'>[]
}): OnceOn {
  const { full, projects } = allowed
  const { push, publish, branch } = allowed.askBefore
  /** Nobody but the user lets go what is asked: full permission is off, and the bot answers nothing. */
  const isTheirs = !full && !answers
  const asksBranch = isTheirs && branch
  const kept: { name: string; is: Stays }[] = [
    ...(push ? [{ name: 'the main branch', is: 'merge' as const }] : []),
    ...(publish ? [{ name: 'releases', is: 'publish' as const }] : []),
    ...(push ? [{ name: 'production', is: 'deploy' as const }] : []),
  ]
  const only = full ? 'when you write it yourself' : 'after your click'
  // There the user let agents do that already, but for what they keep for themselves in every project. `besides` says more.
  const open = projects.filter(({ access, computer }) => access === 'full' && !computer)
  const isLet = open.length > 0 && kept.some(({ is }) => allowed.fullAccess?.[is] !== 'all')
  const but = isLet ? `, but for what Full access lets it do in ${namesOf(open)}` : ''
  const stays =
    kept.length > 0 ? ` ${capital(listed(kept.map(({ name }) => name)))} it touches only ${only}${but}.` : ''
  const atOnce = [
    answers ? 'Start, stop and answer tasks' : 'Start and stop tasks',
    'run their commands in the guard',
    !asksBranch && 'push their own branches',
  ]
  const asked = [
    isTheirs && 'deleting files',
    asksBranch && 'pushing a branch',
    push && 'production',
    push && 'the main branch',
    publish && 'releases',
    'messages to people',
  ]
  const inOne = (parts: readonly (string | false)[]) => capital(parts.filter(Boolean).join(', '))
  const rows: OnceOn['rows'] = [
    { goes: 'now', name: 'At once', text: inOne(atOnce) },
    { goes: 'undo', name: 'With Undo for 7 days', text: 'Delete files, change a database on this computer' },
    full
      ? { goes: 'words', name: 'When you write it', text: inOne(asked) }
      : { goes: 'click', name: 'After your click', text: inOne(asked) },
    {
      goes: 'never',
      name: 'Never',
      text: `Money, passwords, keys, sign-ins, ${full ? 'your devices' : 'Full access'}`,
    },
  ]
  // What a project says for itself counts before the settings.
  const others = projects.filter(({ computer, fullPermission }) => !computer && fullPermission === !full)
  const [is, does] = others.length === 1 ? ['is', 'does'] : ['are', 'do']
  const otherwise = full
    ? `${namesOf(others)} ${is} set to ask you first, and still ${does}.`
    : `Nothing waits for a click in ${namesOf(others)}, where full permission is on: it goes when you write it, or is left out.`
  return {
    says: [
      answers
        ? 'It starts tasks in all your projects and answers their questions for you, when that can be undone.'
        : 'It starts tasks in all your projects. Every question of its tasks comes to you.',
      `Money, passwords and sign-ins stay yours.${stays}`,
    ],
    rows: rows.filter(({ goes }) => goes !== 'undo' || !isTheirs),
    besides: [others.length > 0 ? otherwise : '', letGo(allowed)].filter(Boolean).join(' '),
  }
}
