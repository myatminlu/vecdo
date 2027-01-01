import {
  type Account,
  ago,
  type Effort,
  type Family,
  LOW_LEFT,
  leftNow,
  loginChanged,
  loginsByLeft,
  MENU_MODELS,
  type Model,
  modelKey,
  newTaskStart,
  type Settings,
} from '@vecdo/protocol'
import { budgetRow, keyLeft } from './limits.ts'

// What the account and model menu offers, without React, so that tests can check it.

/** What the next message is sent with. */
export interface Choice {
  account: Account
  model: string
  effort: Effort | null
}

/** What a new task starts with, by the rule of `newTaskStart` in the protocol. */
export const startChoice = (accounts: Account[], settings: Settings | null): Choice | null =>
  settings && newTaskStart(accounts, settings)

/** A choice as a screen keeps it: by the id of the account, so that a change of the account does not leave it old. */
export interface Picked {
  accountId: string
  model: string
  effort: Effort | null
}

export const pickedOf = ({ account, model, effort }: Choice): Picked => ({ accountId: account.id, model, effort })

/** The choice again, while its account is still there. */
export function resolvePicked(picked: Picked | null, accounts: Account[]): Choice | null {
  const account = picked && accounts.find((a) => a.id === picked.accountId)
  if (!picked || !account || account.removedAt !== null || loginChanged(account)) return null
  if (account.kind === 'key' && !account.info) return { account, model: picked.model, effort: picked.effort }
  if (account.kind === 'login' && !account.info?.signedIn) return null
  const listed = account.info?.models.find((m) => m.id === picked.model)
  if (!listed) return null
  const effort = picked.effort && listed.efforts.includes(picked.effort) ? picked.effort : null
  return { account, model: listed.id, effort }
}

/** An explicit choice stays strict instead of silently switching to another account or provider. */
export function activeChoice(picked: Picked | null, accounts: Account[], fallback: () => Choice | null): Choice | null {
  return picked ? resolvePicked(picked, accounts) : fallback()
}

/** Whether the user can choose an account. Also one that they paused, which only Vecdo never chooses by itself. */
const usableAccount = (account: Account) =>
  account.removedAt === null && !loginChanged(account) && (account.kind === 'key' || account.info?.signedIn === true)

/**
 * Why no account can be chosen. `none`: nobody has ever signed in to one here, also where a sign-in was begun and
 * cancelled, so the box offers to connect the first. `out`: there are some, but each is signed out, or somebody else is
 * signed in with it since. `null`: there is one, also when it is paused or has nothing left, which is not the same as none.
 */
export function noAccount(accounts: Account[]): 'none' | 'out' | null {
  const kept = accounts.filter((account) => account.removedAt === null)
  if (kept.some(usableAccount)) return null
  return kept.some(({ email, info }) => email || info?.signedIn) ? 'out' : 'none'
}

/** The accounts that somebody signed in to once and that cannot be used until they sign in again, for `out`. */
export const signedOut = (accounts: Account[]) =>
  accounts.filter(
    (account) => account.removedAt === null && !usableAccount(account) && (account.email || account.info?.signedIn),
  )

/** Whether at least one account currently offers a model that can be chosen in the picker. */
export const hasSelectableChoice = (accounts: Account[]): boolean => modelChoices(accounts, []).length > 0

/** One model in the menu. The first account that offers it says its name and its efforts. */
export interface ModelChoice {
  key: string
  family: Family
  model: Model
  /** What the menu is for cannot use it, like Vecdo Bot itself one that is no Opus: it is seen there, and not chosen. */
  barred?: true
}

const FAMILIES: Family[] = ['claude', 'codex', 'antigravity', 'echo']

/**
 * Every model that works now, because an account that can be used runs it, in the order the user gave them, then the
 * others: the usual model of each agent first, then as the CLIs list them. Some CLIs list their models also while nobody
 * is signed in, which the menu offered before although nothing could run them.
 */
export function modelChoices(accounts: Account[], order: string[]): ModelChoice[] {
  const able = accounts.filter(usableAccount)
  return listedModels([...able, ...accounts], order).filter((model) => able.some((account) => offers(account, model)))
}

/** The same with those that no account can run now, like for the names of what the user chose for the menu. */
export function listedModels(accounts: Account[], order: string[]): ModelChoice[] {
  const found = new Map<string, ModelChoice>()
  for (const family of FAMILIES) {
    for (const account of accounts) {
      if (account.family !== family || account.removedAt !== null) continue
      for (const model of account.info?.models ?? []) {
        const key = modelKey(family, model.id)
        if (!found.has(key)) found.set(key, { key, family, model })
      }
    }
  }
  const place = ({ key, model }: ModelChoice) => {
    const at = order.indexOf(key)
    return at !== -1 ? at : model.isDefault ? order.length : order.length + 1
  }
  return [...found.values()].toSorted((a, b) => place(a) - place(b))
}

/**
 * The models the menu shows, and the others: the ones the user chose for it, in their order, with the one in use when it
 * is not among them. Before the user has chosen, the first `MENU_MODELS` of all, so that the menu stays short.
 */
export function menuOf(
  models: ModelChoice[],
  chosen: string[],
  current: ModelChoice | undefined,
): { main: ModelChoice[]; more: ModelChoice[] } {
  const picked = chosen.flatMap((key) => models.find((m) => m.key === key) ?? [])
  const first = picked.length > 0 ? picked : models.slice(0, MENU_MODELS)
  const main = current && !first.includes(current) ? [...first, current] : first
  return { main, more: models.filter((model) => !main.includes(model)) }
}

/**
 * The models of a menu for something that can use only some of them (`offered`), like Vecdo Bot itself: the same list in
 * the same order as in a chat, each with the efforts that it can work with there, and the others barred.
 */
export function modelsFor(accounts: Account[], order: string[], offered?: Account[]): ModelChoice[] {
  const all = modelChoices(accounts, order)
  if (!offered) return all
  const able = new Map(modelChoices(offered, order).map((model) => [model.key, model]))
  return all.map((model) => able.get(model.key) ?? { ...model, barred: true })
}

/** The models of the menu, for its shortcuts and its order. */
export const shownModels = (
  accounts: Account[],
  settings: Pick<Settings, 'modelOrder' | 'menuModels'>,
  offered?: Account[],
) => menuOf(modelsFor(accounts, settings.modelOrder, offered), settings.menuModels, undefined).main

/**
 * The shortcut of a place in the menu. The first nine have one on a Mac, and it never chooses a model by itself. Elsewhere
 * its keys are not free: Ctrl and Win with a number are the system's own.
 */
export const shortcutOf = (index: number, mac: boolean) => (mac && index < 9 ? `⌃⌘${index + 1}` : null)

/**
 * The keys of models as the user kept them, after they gave those that the menu shows (`shown`) a new order. The others
 * stay where they were, like those of an account that is signed out for now, which come back with it.
 */
export function reordered(kept: string[], shown: string[]): string[] {
  const next = [...shown]
  const places = kept.map((key) => (shown.includes(key) ? (next.shift() ?? key) : key))
  return [...places, ...next]
}

/** The order of the menu after the model at `from` is moved to `to`. */
export function moved(choices: ModelChoice[], from: number, to: number): string[] {
  const keys = choices.map((choice) => choice.key)
  const [key] = keys.splice(from, 1)
  if (key !== undefined) keys.splice(Math.max(0, Math.min(to, keys.length)), 0, key)
  return keys
}

/** Whether an account can run a model. A key that has not said its models yet may. */
const offers = (account: Account, choice: ModelChoice) =>
  account.family === choice.family &&
  usableAccount(account) &&
  (account.info?.models.some((m) => m.id === choice.model.id) ?? account.kind === 'key')

/** The models an account runs, for Menu / Model: those its CLI counts among the older ones last. */
export function modelsOfAccount(account: Account, models: ModelChoice[]): ModelChoice[] {
  const able = models.filter((model) => offers(account, model))
  return [...able.filter(({ model }) => !model.older), ...able.filter(({ model }) => model.older)]
}

/** Every account for the menu of accounts: the logins of each agent, then all API keys. */
export function accountGroups(accounts: Account[]): { family: Family | 'keys'; accounts: Account[] }[] {
  const usable = accounts.filter((account) => account.removedAt === null)
  const logins = FAMILIES.map((family) => ({
    family: family as Family | 'keys',
    accounts: usable.filter((a) => a.family === family && a.kind === 'login'),
  }))
  return [...logins, { family: 'keys' as const, accounts: usable.filter((a) => a.kind === 'key') }].filter(
    (group) => group.accounts.length > 0,
  )
}

/**
 * The choice when the user picks an account: the model in use while the account runs it, else the one it was last used
 * with, else its first. `null` while it offers no model.
 */
export function choiceForAccount(
  account: Account,
  models: ModelChoice[],
  current: ModelChoice | undefined,
  choice: Choice | null,
  settings: Pick<Settings, 'lastUsed'>,
  remembered: (key: string) => Effort | undefined,
): Choice | null {
  if (current && offers(account, current)) {
    return {
      account,
      model: current.model.id,
      effort: choice?.effort ?? effortFor(current.model, remembered(current.key)),
    }
  }
  const model = modelForAccount(account, models, current, settings)
  return model ? { account, model: model.model.id, effort: effortFor(model.model, remembered(model.key)) } : null
}

/** The accounts that can run a model, for the menu of accounts: its logins, then its API keys. */
export function accountsFor(accounts: Account[], choice: ModelChoice): { logins: Account[]; keys: Account[] } {
  const able = accounts.filter((account) => offers(account, choice))
  return { logins: able.filter((a) => a.kind === 'login'), keys: able.filter((a) => a.kind === 'key') }
}

/** The effort a model is used with: the one last chosen for it while it still offers it, else its default. */
export function effortFor(model: Model, remembered: Effort | undefined): Effort | null {
  if (remembered && model.efforts.includes(remembered)) return remembered
  return model.defaultEffort
}

/**
 * The choice when the user picks a model: the same account while it runs the model, else the login of its agent with
 * the most left. Never an API key, which costs money and is only used when the user picks it. `null` when no login of
 * the agent can run it, so that the user picks an account first, and for one that is barred.
 */
export function pickModel(
  current: Choice | null,
  accounts: Account[],
  choice: ModelChoice,
  remembered: Effort | undefined,
): Choice | null {
  if (choice.barred) return null
  const effort = effortFor(choice.model, remembered)
  if (current && offers(current.account, choice)) return { account: current.account, model: choice.model.id, effort }
  const [login] = loginsByLeft(accounts, choice.family, choice.model.id).filter((a) => offers(a, choice))
  return login ? { account: login, model: choice.model.id, effort } : null
}

/**
 * What is left of an account, for its row: the percent of a login for the model, or the dollars of a key and its budget.
 * `old`: the same in two parts where it is not what is left now, for a row that says when it resets: how long ago it was
 * said stands in that place, so that the name of the account keeps its room.
 */
export function leftLabel(
  account: Account,
  model: string | null,
): { text: string; low: boolean; old?: { left: string; age: string } } {
  if (account.kind === 'key')
    return { text: account.budget === null ? 'Asks first' : keyLeft(account), low: budgetRow(account).low }
  if (!account.info?.signedIn) return { text: 'Not signed in', low: true }
  if (loginChanged(account)) return { text: 'Someone else now', low: true }
  const { left: known, sure, at } = leftNow(account, model)
  if (known === null) return { text: 'Not known yet', low: false, old: { left: '–', age: 'Not known yet' } }
  if (!sure) {
    const old = { left: `${Math.round(known)}%`, age: at === null ? '—' : `${ago(at)} ago` }
    return { text: at === null ? old.left : `${old.left} ${old.age}`, low: false, old }
  }
  const left = Math.round(known)
  return { text: `${left}%`, low: left <= LOW_LEFT }
}

/** The model an account was last used with, for a search. */
export function lastModelOf(account: Account, settings: Pick<Settings, 'lastUsed'>): string | null {
  const last = settings.lastUsed[account.family]
  return last?.accountId === account.id ? last.model : null
}

/** Whether the words of a search find a model, by its name, its id or the name of its agent. */
export const findsModel = (choice: ModelChoice, words: string, agentName: string) =>
  [choice.model.name, choice.model.id, agentName].some((name) => name.toLowerCase().includes(words))

/** The model that goes with an account picked in a search: the one it was last used with, else the current one, else its first. */
export function modelForAccount(
  account: Account,
  models: ModelChoice[],
  current: ModelChoice | undefined,
  settings: Pick<Settings, 'lastUsed'>,
): ModelChoice | undefined {
  const able = models.filter((model) => offers(account, model))
  const last = lastModelOf(account, settings)
  return able.find((model) => model.model.id === last) ?? able.find((model) => model === current) ?? able[0]
}
