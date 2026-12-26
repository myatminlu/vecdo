import {
  type Account,
  type CardRow,
  canonical,
  EFFORT_NAMES,
  Effort,
  FAMILY_NAMES,
  leftAgainAt,
  type Model,
  newTaskStart,
  type Settings,
  type Start,
} from '@vecdo/protocol'
import { z } from 'zod'
import { loginName } from '../references.ts'
import type { Store } from '../store.ts'
import { clock } from '../vecdo-bot-board.ts'
import { inLine, shortId } from '../vecdo-bot-lines.ts'
import { alike, loginNamed } from '../vecdo-bot-named.ts'
import { brokenLogin } from '../vecdo-bot-rules.ts'
import { CardRefused, cardKind } from './kind.ts'

// With which login, model and effort new tasks of the user start: the settings `startsOn` and `defaults`. The app and the
// terminal read them by one rule, `newTaskStart`, and the card says what the same rule gives before and after, so that it
// cannot say something else than what happens. What an attacker would like, and what stands against it: a key that costs
// money, or a login that is someone else now, is never taken; a model and an effort only as that login lists them, and
// never Ultracode, which starts many agents; two logins or models of one name are told apart; and what new tasks really
// start with is looked at again at the press, because what the user has not set moves with their messages.

/** What the bot says for what the user does not want to have set, as Vecdo starts. */
const AUTO = 'auto'

interface Starts {
  startsOn: string | null
  defaults: Settings['defaults']
}

interface Change {
  /** What was set when the card was prepared. When that is something else at the press, nothing is changed. */
  was: Starts
  will: Starts
  /** The login of whose agent the model is: the one that is named or set, else the one on which new tasks start. */
  accountId: string
}

const named = (what: string, auto: string) =>
  z.string().min(1).max(200).optional().describe(`${what} "${AUTO}": ${auto}. Leave it out to keep what is so now.`)

export const defaultModel = cardKind({
  name: 'default-model',
  about:
    'The owner wants their new tasks to start with another login, model or effort. Never for a task that runs, nor for one that you start: that one you give a login and a model yourself.',
  values: z.object({
    login: named('A login, by its name or id.', 'the one of their last message, as at first'),
    model: named('A model of that login, by its name or id.', 'none is set, as at first'),
    effort: z
      .enum([...Effort.exclude(['ultracode']).options, AUTO])
      .optional()
      .describe(`How much it thinks. "${AUTO}": what the model does by itself. Leave it out to keep what is so now.`),
  }),

  resolve: ({ login, model, effort }, { parts: { store }, now }): Change => {
    const was = setNow(store)
    const wanted = login && login !== AUTO ? loginNamed(store, login) : null
    if (wanted === undefined) throw new CardRefused(`There is no login “${inLine(login ?? '', 60)}”.`)
    const startsOn = login ? (wanted?.id ?? null) : was.startsOn
    const set = store.listAccounts().find(({ id }) => id === startsOn)
    const account = usable(set ?? startOf(store, { ...was, startsOn })?.account, now)
    const defaults = { ...was.defaults }
    if (model || effort) defaults[account.family] = defaultOf(store, account, was, model, effort)
    const will = { startsOn, defaults }
    if (same(was, will)) throw new CardRefused('New tasks start like that already.')
    return { was, will, accountId: account.id }
  },

  check: ({ was, will, accountId }, { parts: { store }, now }) => {
    if (!same(setNow(store), was)) throw new CardRefused('What is set for new tasks was changed meanwhile.')
    const account = usable(
      store.listAccounts().find(({ id }) => id === accountId),
      now,
    )
    const { family } = account
    const set = will.defaults[family]
    if (!set || same(set, was.defaults[family])) return
    const start = startOf(store, will)
    if (start?.account.family !== family)
      throw new CardRefused(`New tasks start on another agent than ${FAMILY_NAMES[family]} by now.`)
    if (!same(set, { model: start.model, effort: start.effort }))
      throw new CardRefused(`“${loginName(account)}” does not offer this model with this effort any more.`)
  },

  describe: (change, { parts: { store }, now }) => {
    const { was, will, accountId } = change
    const account = store.getAccount(accountId)
    const family = FAMILY_NAMES[account.family]
    const [before, after] = [startOf(store, was), startOf(store, will)]
    if (!before || !after) throw new CardRefused('No login is signed in.')
    const changesModel = !same(was.defaults, will.defaults)
    const old = was.defaults[account.family]
    // What the user has not set moves with their messages, and so does the model where a login does not have the one that
    // is set. What the card promises is in its title. No message changes which lines move, nor which notes there are:
    // else a press would be refused for nothing.
    const moves = !was.startsOn || !will.startsOn || !isSet(was, before) || !isSet(will, after)
    const wasOn = was.startsOn ? store.getAccount(was.startsOn).family : null
    return {
      title: `Start new tasks ${inWords(store, change)}?`,
      rows: [
        {
          ...{ label: 'Account', now: loginOf(store, was, before), will: loginOf(store, will, after) },
          moves: !was.startsOn || !will.startsOn,
        },
        { label: 'Model', now: modelOf(store, was, before), will: modelOf(store, will, after), moves },
        { label: 'Effort', now: effortOf(before), will: effortOf(after), moves },
        ...meanwhile(store, will, after, now),
      ],
      notes: [
        'Tasks that have begun keep what they have, and you can still choose something else for each new one.',
        ...(changesModel
          ? [
              `The model and effort count for new tasks on every login of ${family}, and for what Vecdo Bot and the Decider start there, unless something else is set for that.`,
            ]
          : []),
        // The lines say what new tasks have now, which can be of another agent.
        ...(changesModel && old && wasOn !== account.family
          ? [`Until now ${withEffort(account, old)} was set for ${family}.`]
          : []),
      ],
      back: 'Ask Vecdo Bot for it, or choose something else in Settings › Accounts.',
      button: 'Use it for new tasks',
      settings: {
        ...(was.startsOn === will.startsOn ? {} : { startsOn: will.startsOn }),
        ...(changesModel ? { defaults: will.defaults } : {}),
      },
    }
  },

  // The settings of the card are all that it changes, and those the base stores itself, right after this.
  apply: () => ({ said: SO }),
  settle: ({ was, will }, { parts: { store } }) => {
    const now = setNow(store)
    if (same(now, will)) return { state: 'done', said: SO }
    if (same(now, was)) return { state: 'failed', said: 'Vecdo ended before it was changed, so nothing was.' }
    return {
      ...{ state: 'failed', said: 'Vecdo ended while it did this. Look in Settings › Accounts what is set there now.' },
    }
  },
})

const SO = 'New tasks start like that now.'

const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b)

function setNow(store: Store): Starts {
  const { startsOn = null, defaults } = store.getSettings()
  return { startsOn, defaults }
}

/**
 * With what a new task starts by these settings, as long as the login that they name can be used and has something left.
 * So a card says the same of the login that was set until now, also when that is paused or signed out before the press.
 */
function startOf(store: Store, set: Starts) {
  const accounts = store.listAccounts().map((account) => {
    const { id, info } = account
    if (id !== set.startsOn || !info) return account
    return { ...account, email: null, pause: null, info: { ...info, signedIn: true, limits: [] } }
  })
  return newTaskStart(accounts, { ...store.getSettings(), ...set })
}

/** The login, when new tasks can start on it by themselves. */
function usable(account: Account | undefined, now: number): Account {
  if (!account) throw new CardRefused('There is no login for it, or it is gone.')
  const why =
    account.kind === 'key'
      ? 'is an API key, which costs money, so no new task starts with it by itself'
      : (brokenLogin(account, now) ?? (account.info?.models.length ? null : 'has not said yet which models it has'))
  if (why) throw new CardRefused(`“${loginName(account)}” ${why}.`)
  return account
}

/** "Model for new tasks" of the agent of a login after it. What the bot leaves out stays as new tasks have it now. */
function defaultOf(store: Store, account: Account, was: Starts, model?: string, effort?: string) {
  if (model === AUTO) {
    if (effort && effort !== AUTO) throw new CardRefused('An effort is set together with a model: name that too.')
    return undefined
  }
  const now = startOf(store, { ...was, startsOn: account.id })
  // The bot did not say which model is set now, so what is wrong with the effort is not told with its name either.
  const { id, name, efforts } = modelNamed(account, model ?? now?.model ?? '')
  if (!model && effort && effort !== AUTO && !efforts.some((each) => each === effort))
    throw new CardRefused(`The model that new tasks start with now has no effort “${effort}”. Name a model with it.`)
  if (!effort)
    return { model: id, effort: efforts.find((each) => each === now?.effort && each !== 'ultracode') ?? null }
  const wanted = efforts.find((each) => each === effort) ?? null
  if (!wanted && effort !== AUTO)
    throw new CardRefused(`${name} has no effort “${effort}”. It has: ${efforts.join(', ') || 'none to choose'}.`)
  return { model: id, effort: wanted }
}

/** The model of a login with this id or name. Never one of several. */
function modelNamed(account: Account, which: string): Model {
  const models = account.info?.models ?? []
  const byId = models.filter(({ id }) => id === which)
  const [model, ...more] = byId.length > 0 ? byId : models.filter(({ name }) => alike(name) === alike(which))
  if (model && more.length === 0) return model
  const all = models.map(({ id, name }) => `${name} (${id})`).join(', ')
  throw new CardRefused(`“${loginName(account)}” has no one model “${inLine(which, 60)}”. It has: ${all}.`)
}

// ---- The words of the card ----

/** What it changes, after "new tasks start", like "with Opus 5.6, high effort, on Saya (Claude)". */
function inWords(store: Store, { was, will, accountId }: Change): string {
  const account = store.getAccount(accountId)
  const set = will.defaults[account.family]
  const model = set ? `with ${withEffort(account, set)}` : `with no model set for ${FAMILY_NAMES[account.family]}`
  const login = will.startsOn ? `on ${nameOf(store, account)}` : 'on the login of your last message'
  return [
    ...(same(was.defaults, will.defaults) ? [] : [model]),
    ...(was.startsOn === will.startsOn ? [] : [login]),
  ].join(', ')
}

/** Whether the user set the model that new tasks start with. */
const isSet = ({ defaults }: Starts, { account, model }: Start): boolean => defaults[account.family]?.model === model

function loginOf(store: Store, { startsOn }: Starts, { account }: Start): string {
  if (startsOn) return nameOf(store, store.getAccount(startsOn))
  const [last] = Object.values(store.getSettings().lastUsed).sort((a, b) => b.at - a.at)
  // Another one before the first message, and while that login has nothing left, is paused or is signed out.
  return `That of your last message, ${last?.accountId === account.id ? 'now' : 'for now'} ${nameOf(store, account)}`
}

function modelOf(store: Store, set: Starts, start: Start & { model: string }): string {
  const { account, model } = start
  const name = modelName(account, model)
  if (isSet(set, start)) return name
  const agent = FAMILY_NAMES[account.family]
  if (store.getSettings().lastUsed[account.family]?.model === model)
    return `${name}, as in your last message to ${agent}`
  return account.info?.models.some(({ id, isDefault }) => id === model && isDefault)
    ? `${name}, the default of ${agent}`
    : name
}

const effortOf = ({ effort }: Start): string => (effort ? EFFORT_NAMES[effort] : 'Model default')

const withEffort = (account: Account, { model, effort }: { model: string; effort: Effort | null }): string =>
  `${modelName(account, model)}${effort ? `, ${EFFORT_NAMES[effort].toLowerCase()} effort` : ''}`

/** A login as the user knows it, told apart from another of the same name. */
function nameOf(store: Store, account: Account): string {
  const name = loginName(account)
  const twins = store.listAccounts().filter((other) => other.id !== account.id && loginName(other) === name)
  if (twins.length === 0) return name
  const email = account.info?.email
  const tells = email && twins.every(({ info }) => info?.email !== email) ? email : shortId(account.id)
  return `${name}, ${tells}`
}

/** A model as the user knows it, told apart from another of the same name. */
function modelName({ info }: Account, model: string): string {
  const name = info?.models.find(({ id }) => id === model)?.name ?? model
  const twin = info?.models.some((other) => other.id !== model && other.name === name)
  return inLine(twin ? `${name} (${model})` : name, 80)
}

/** With what new tasks start while the login that is set has nothing left. */
function meanwhile(store: Store, will: Starts, { account, model, effort }: Start, now: number): CardRow[] {
  const start = newTaskStart(store.listAccounts(), { ...store.getSettings(), ...will })
  if (!will.startsOn || !start) return []
  const other = start.account.id !== account.id
  const otherwise = start.model !== model || start.effort !== effort
  if (!other && !otherwise) return []
  const until = leftAgainAt(store.getAccount(account.id).info?.limits ?? [], model, now)
  const left = `${nameOf(store, account)} has nothing left${model ? ` for ${modelName(account, model)}` : ''}${until ? ` until ${clock(until)}` : ''}`
  const how = [
    ...(otherwise ? [`with ${withEffort(start.account, start)}`] : []),
    ...(other ? [`on ${nameOf(store, start.account)}`] : []),
  ].join(' ')
  // What the press brings until the limit resets. Twice the same, so that it stands there as a plain line.
  const said = `With this, new tasks start ${how} at first, because ${left}`
  return [{ label: 'For now', now: said, will: said, moves: true }]
}
