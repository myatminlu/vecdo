import {
  type Account,
  BOT_DEFAULTS,
  type BotSettings,
  botEfforts,
  budgetLeft,
  type Chat,
  EFFORT_NAMES,
  type Effort,
  type Family,
  isBotModel,
  isPaidFor,
  isPaused,
  leftNow,
  leftWithAge,
  loginChanged,
  loginsBeside,
  newTaskModel,
  nextAccounts,
  type ProjectAccess,
  percentLeft,
  type Settings,
  tightestLimit,
} from '@vecdo/protocol'
import { fullAccessGuard, type Guard, hasMinimumGuard } from './guard.ts'
import { notPaidFor } from './key-budget.ts'
import type { KeyCame, Store } from './store.ts'

// Which logins Vecdo Bot and its tasks may work on, as the owner decided on 2026-12-19 (R5): only those that the user
// ticked in Settings › Vecdo Bot, never below what the user keeps of each for themselves, and never one that the user
// paused. Everything here reads the database and the settings, which no agent can change, so the runner, the rules of
// pausing and Vecdo Bot itself all ask the same.
//
// An API key was never among them, until the owner decided on 2026-12-28 that agents may use one as far as its budget.
// The user ticks the keys too, in a list of their own, and a login still comes first: a task gets a key when the user
// wrote so to the bot in that turn (vecdo-bot-tools.ts), or where nothing is left of the ticked logins, once they turned
// that on (`keysAtLimit`), and then only until one of these has something left again (`loginFirst`). How a task came to
// its key is kept with it (`KeyCame` in store.ts). The bot itself never works on a key.

/** The family that Vecdo Bot itself works with, as the owner decided: a Claude login with Opus. */
export const BOT_FAMILY: Family = 'claude'

export const botSettings = (settings: Settings): BotSettings => settings.vecdoBot ?? BOT_DEFAULTS

/** What `closedFor` goes by. `lent`: until when the user lent a login below `keep`, by its id. */
export type LoginRules = Pick<BotSettings, 'logins' | 'keys' | 'keep'> & { lent?: ReadonlyMap<string, number> }

/** The settings of Vecdo Bot with the logins that the user lent it. */
export const botRules = (store: Store, now = Date.now()): BotSettings & LoginRules => ({
  ...botSettings(store.getSettings()),
  lent: store.lentLogins(now),
})

/** What is kept for the user of a login now: nothing of one that they lent, until its limit resets. */
const keptOf = ({ id }: Account, { keep, lent }: LoginRules, now: number): number =>
  (lent?.get(id) ?? 0) > now ? 0 : keep

/** Why an account that the user paused is not used now, after its name. */
export const PAUSED = 'is paused'

/** Why Vecdo starts nothing new on a login by itself now, whoever wants it, after its name. `null`: it may. */
export function brokenLogin(account: Account, now = Date.now()): string | null {
  if (account.removedAt !== null) return 'was removed'
  if (!account.info?.signedIn) return 'is not signed in'
  if (loginChanged(account)) return 'is signed in as someone else now'
  if (isPaused(account, now)) return PAUSED
  return null
}

/**
 * Why nothing new of Vecdo Bot starts on an account now, in a line for the user and the bot. `null`: it may. `keep`:
 * the percent that stay for the user; 0 when the user writes to the bot themselves, because that is what they keep it
 * for. What nobody knows counts as used up then: the brake holds only with what the CLI has said.
 */
export function closedFor(account: Account, model: string | null, rules: LoginRules, now = Date.now()): string | null {
  const { logins, keep } = rules
  if (account.removedAt !== null) return 'was removed'
  if (account.kind === 'key') return closedKey(account, rules, now)
  if (!logins.includes(account.id)) return 'is not ticked in Settings › Vecdo Bot'
  const broken = brokenLogin(account, now)
  if (broken) return broken
  const known = leftNow(account, model, now)
  const { left, careful } = known
  if (left === null || careful === null) return keep > 0 ? 'has not said yet how much is left' : null
  if (left <= 0) return 'has nothing left now'
  const kept = keptOf(account, rules, now)
  if (left < kept) return `has ${leftWithAge(known, now)}, and ${keep}% are kept for the owner`
  // An old figure closes it once agents and other apps may have used the rest since, and never opens it.
  if (kept > 0 && careful < kept)
    return `had ${leftWithAge(known, now)}, so maybe less than the ${keep}% that are kept for the owner`
  return null
}

/** Whether nothing but a limit closes a login now, or what is kept of it for the user. */
export const isAtLimit = (account: Account, { logins }: LoginRules, now = Date.now()): boolean =>
  account.kind === 'login' && logins.includes(account.id) && brokenLogin(account, now) === null

/**
 * When an account that `closedFor` closes now opens again by itself: once the pause of the user is over and enough is left
 * by all of its limits, so not with the first of these that ends. `null`: nobody knows, or somebody has to do something
 * about it.
 */
export function opensAgainAt(
  account: Account,
  model: string | null,
  rules: LoginRules,
  now = Date.now(),
): number | null {
  const { limits = [] } = account.info ?? {}
  const isOpen = (at: number) => {
    if (account.removedAt !== null) return false
    if (account.kind === 'key') return closedKey(account, rules, at) === null
    const left = percentLeft(limits, model, at)
    return isAtLimit(account, rules, at) && left > 0 && left >= keptOf(account, rules, at)
  }
  // Its limit has reset, and its CLI was not asked since. When another one resets says nothing of that.
  if (closedFor(account, model, rules, now) === null || isOpen(now)) return null
  const times = [account.pause?.until ?? null, ...limits.map(({ resetsAt }) => resetsAt)]
  const ahead = times.flatMap((at) => (at !== null && at > now ? [at] : []))
  return ahead.toSorted((a, b) => a - b).find(isOpen) ?? null
}

/** The same of an API key. Its budget says how much of it may be used, so nothing more of it is kept for the user. */
function closedKey(account: Account, { keys = [] }: LoginRules, now: number): string | null {
  if (!keys.includes(account.id)) return 'is an API key that is not ticked in Settings › Vecdo Bot'
  if (isPaused(account, now)) return PAUSED
  if (account.budget === null) return 'is an API key without a budget for a month'
  return isPaidFor(account) ? null : 'has used up its budget for this month'
}

/**
 * Until when the user could lend a login to Vecdo Bot, as the owner chose on 2026-12-23: until the limit resets that
 * leaves less than is kept for them. `why`: what is in the way, like that it is open already. Only what is ticked, and
 * never an API key.
 */
export function lendable(
  account: Account,
  model: string | null,
  rules: LoginRules,
  now = Date.now(),
): { left: number; until: number } | { why: string } {
  const closed = closedFor(account, model, { logins: rules.logins, keep: 0 }, now)
  if (closed) return { why: closed }
  const { left, careful } = leftNow(account, model, now)
  if (left === null || careful === null) return { why: 'has not said yet how much is left' }
  if (careful >= keptOf(account, rules, now)) return { why: 'may be used already' }
  const until = tightestLimit(account.info?.limits ?? [], model, now)?.resetsAt ?? null
  return until === null ? { why: 'does not say when its limit resets' } : { left, until }
}

/** The logins that Vecdo Bot and its tasks may start on now, the one with the most left first. */
export function openLogins(store: Store, model: (account: Account) => string | null, now = Date.now()): Account[] {
  const rules = botRules(store, now)
  return store
    .listAccounts()
    .filter((account) => account.kind === 'login' && closedFor(account, model(account), rules, now) === null)
    .map((account) => ({ account, left: leftNow(account, model(account), now).careful ?? 0 }))
    .toSorted((a, b) => b.left - a.left)
    .map(({ account }) => account)
}

/**
 * The API keys that tasks of Vecdo Bot go on with by themselves now, the one with the most left first: those that the
 * user ticked, once they turned that on, while nothing may start on any of the logins that they ticked, of `family` where
 * it is only about one. Not while a login has never said what it has left: money is spent where it is known that nothing
 * is left, not where nobody knows.
 */
export function keysAtLimit(
  store: Store,
  model: (account: Account) => string | null,
  family: Family | null = null,
  now = Date.now(),
): Account[] {
  const rules = botRules(store, now)
  if (rules.keysAtLimit !== true) return []
  const ofFamily = store.listAccounts().filter((account) => family === null || account.family === family)
  // Nobody knows that nothing is left: it was never said, or only the age of what was said closes the login.
  const maybeOpen = (account: Account) => {
    const { left } = leftNow(account, model(account), now)
    return left === null || (left > 0 && left >= keptOf(account, rules, now))
  }
  const mayHave = (account: Account) =>
    rules.logins.includes(account.id) &&
    (closedFor(account, model(account), rules, now) === null ||
      (brokenLogin(account, now) === null && maybeOpen(account)))
  if (ofFamily.some(mayHave)) return []
  return ofFamily
    .filter((account) => account.kind === 'key' && closedFor(account, model(account), rules, now) === null)
    .toSorted((a, b) => (budgetLeft(b) ?? 0) - (budgetLeft(a) ?? 0))
}

/**
 * By which rules an account counts that the bot chose in the place of the user: in a task that it leads by what they
 * ticked and what is kept for them. An API key costs money, so it counts by that in any task, but for one that worked with
 * it before because the user put it there, which only gets it back, and that the bot did not start itself.
 */
export function chosenBy(store: Store, chatId: string, { id, kind }: Account, isLed: boolean): LoginRules {
  const isTheirs = () =>
    store.taskSpending(chatId, id).spent > 0 && !store.keyCame(chatId, id) && !isBotsOwn(store, chatId)
  const isItsOwn = kind === 'key' ? isTheirs() : !isLed
  return isItsOwn ? { logins: [id], keys: [id], keep: 0 } : botRules(store)
}

/**
 * Whether Vecdo Bot started the task of a chat itself, also in a main chat of the user, or one that it started split it
 * off. Not what the user took back or handed over by itself since, with what that one split off: there they know what it
 * works with.
 */
function isBotsOwn(store: Store, chatId: string): boolean {
  const { chatId: botId } = store.getBot()
  const seen = new Set<string>()
  // Never how a chat is (`Store.findChat`), which asks this itself of a key that the bot chose for it.
  for (let at = store.taskOf(chatId); botId && at && !seen.has(at); ) {
    seen.add(at)
    const { leadChatId, handedAt, keptAt } = store.getWorkspace(at)
    if (leadChatId === botId) return true
    if (!leadChatId || handedAt || keptAt) return false
    if (store.startedByBot(at)) return true
    at = store.taskOf(leadChatId)
  }
  return false
}

/** How a task that the agent of a chat splits off comes to the API key of that chat: as that one did. */
export const keySplitOff = (store: Store, chatId: string, accountId: string): KeyCame | null =>
  store.keyCame(chatId, accountId) ?? (isBotsOwn(store, chatId) ? 'words' : null)

/**
 * Why only the user themselves lets a task work with an API key, after "because", and what they do about it. Which key is
 * spent only they say. In what the bot started, and with one that came to a task through the bot or by itself, they say it
 * with a tick, so without one nothing goes on there by itself with it: also not with one that they unticked since, or that
 * they chose there once in what the bot started. One that Vecdo took by itself also needs what let it do that
 * (`keysAtLimit`). In every other task they put the key there. `null`: it may, as far as its budget, or it is a login.
 */
export function untickedKey(
  store: Store,
  chatId: string,
  { id, kind, label }: Account,
): { why: string; helps: string } | null {
  if (kind !== 'key') return null
  const { keys = [], keysAtLimit } = botSettings(store.getSettings())
  const came = store.keyCame(chatId, id)
  if (!keys.includes(id)) {
    const bot = isBotsOwn(store, chatId) ? 'started this task' : came ? 'brought it to this task' : null
    return bot && { why: `"${label}" is not ticked in Settings › Vecdo Bot, which ${bot}`, helps: 'Tick it there' }
  }
  if (came !== 'itself' || keysAtLimit === true) return null
  const why = `Vecdo took "${label}" by itself, and that is turned off in Settings › Vecdo Bot now`
  return { why, helps: 'Turn it on there' }
}

/**
 * The login that goes on in a chat in the place of an API key that nobody chose for it: Vecdo took it because no ticked
 * login had anything left, so the first that has something again comes before it. None where Vecdo goes on with no other
 * account by itself, like in a task that the user took back, unless they turned that on.
 */
export const loginFirst = (store: Store, chatId: string, account: Account, model: string): Account | undefined =>
  account.kind === 'key' && store.keyCame(chatId, account.id) === 'itself'
    ? goesOnWith(store, chatId, account, model).find(({ kind }) => kind === 'login')
    : undefined

/**
 * Why nothing goes on by itself with the API key of a chat now, after "because", and what the user does about it. `null`:
 * it does, or it is a login.
 */
export function closedKeyIn(store: Store, chatId: string, account: Account): { why: string; helps: string } | null {
  const unticked = untickedKey(store, chatId, account)
  if (unticked) return unticked
  const why = notPaidFor(account)
  if (why === null) return null
  return { why, helps: `Set ${account.budget === null ? 'one' : 'a higher one'} in Settings › Accounts` }
}

/**
 * The same for what starts a task by itself with the key that it has. Where another account may take its place, the start
 * looks for one, as at the end of a budget (`Runner`), but of a key without a budget it would ask how much may be spent.
 */
export const closedAtStart = (store: Store, chatId: string, key: Account): ReturnType<typeof closedKeyIn> =>
  key.budget !== null && maySwitch(store, chatId) ? null : closedKeyIn(store, chatId, key)

/**
 * Whether a chat goes on by itself with the API key that it works with, or that the user chose for it, as the owner decided
 * on 2026-12-28: as far as its budget, and not while they paused it. So does a task to which Vecdo Bot writes.
 */
export const staysOnKey = (store: Store, chatId: string, account: Account): boolean =>
  account.kind === 'key' &&
  account.removedAt === null &&
  !isPaused(account) &&
  closedKeyIn(store, chatId, account) === null

/**
 * The Opus of a Claude login, as its CLI lists it: the newest of them, which is the first that is not an older one. The
 * owner chose Opus, so a login without one is not used with another model.
 */
export function opusOf({ info }: Account): string | null {
  const models = (info?.models ?? []).filter(isBotModel)
  return (models.find(({ older }) => !older) ?? models[0])?.id ?? null
}

/** With what Vecdo Bot works, and why it is not what the user chose. */
interface Worker {
  account: Account
  model: string
  effort: Effort | null
  instead: string | null
}

/** "Saya · Opus 5.6", for the user. */
export const workerName = ({ account, model }: Pick<Worker, 'account' | 'model'>): string =>
  `${account.label} · ${account.info?.models.find(({ id }) => id === model)?.name ?? model}`

/**
 * The login, model and effort that Vecdo Bot works with now: what the user chose for it (`BotSettings.worksOn`) while
 * that may be used, else of the ticked logins of Claude the one with the most left. The choice goes around nothing: it is
 * one of the same logins, an Opus, and above what is kept. `instead`: why it is not what the user chose, as far as it is
 * not, so that nothing changes without a word.
 */
export function botWorker(
  store: Store,
  { byUser = false, except = new Set<string>(), now = Date.now() } = {},
): Worker | { problem: string } {
  const settings = botRules(store, now)
  const rules = { ...settings, keep: byUser ? 0 : settings.keep }
  const ticked = ownLogins(store, settings)
  if (ticked.length === 0) return { problem: 'No Claude account is ticked in Settings › Vecdo Bot.' }
  const looked = ticked.map((account) => {
    const wanted = settings.worksOn?.accountId === account.id ? settings.worksOn : null
    const listed = account.info?.models.find((one) => one.id === wanted?.model && isBotModel(one))
    const model = listed?.id ?? opusOf(account)
    const efforts = listed ? botEfforts(listed) : []
    const effort = wanted?.effort && efforts.includes(wanted.effort) ? wanted.effort : null
    const closed = closedFor(account, model, rules, now) ?? (model ? null : 'has no Opus')
    return { account, model, effort, chosen: wanted !== null, closed, left: leftNow(account, model, now).careful ?? 0 }
  })
  const [best] = looked
    .filter(({ closed, account }) => closed === null && !except.has(account.id))
    .toSorted((a, b) => Number(b.chosen) - Number(a.chosen) || b.left - a.left)
  if (best?.model) {
    const { account, model, effort } = best
    const wanted = settings.worksOn
    if (!wanted) return { account, model, effort, instead: null }
    if (!best.chosen) {
      const chosen = store.listAccounts().find(({ id }) => id === wanted.accountId)
      const why =
        chosen && (looked.find((one) => one.account.id === chosen.id)?.closed ?? closedFor(chosen, null, rules))
      const instead = chosen ? `${chosen.label} ${why ?? 'cannot be used now'}.` : 'The account that you chose is gone.'
      return { account, model, effort, instead: instead.replace('kept for the owner', 'kept for you') }
    }
    const missing =
      wanted.model !== model
        ? `the model ${wanted.model}`
        : wanted.effort !== effort
          ? `the effort ${wanted.effort && EFFORT_NAMES[wanted.effort]}`
          : null
    return { account, model, effort, instead: missing && `${account.label} does not offer ${missing} any more.` }
  }
  const why = looked.map(({ account, closed }) => `${account.label} ${closed ?? 'was tried already'}`)
  return { problem: `It has no account to work on now: ${why.join('; ')}.` }
}

/** When the first login of Vecdo Bot itself opens again (`opensAgainAt`), while it has none to work on. */
export function botOpensAgainAt(store: Store, now = Date.now()): number | null {
  const rules = botRules(store, now)
  const all = couldWork(store, rules).flatMap((account) => opensAgainAt(account, opusOf(account), rules, now) ?? [])
  return all.length > 0 ? Math.min(...all) : null
}

/** The logins of Claude that the user ticked for Vecdo Bot. */
const ownLogins = (store: Store, { logins }: LoginRules): Account[] =>
  store.listAccounts().filter(({ id, family }) => family === BOT_FAMILY && logins.includes(id))

/** Those of them on which the bot itself could work once they are open. One without Opus never is one for it. */
export const couldWork = (store: Store, rules: LoginRules): Account[] =>
  ownLogins(store, rules).filter((account) => !account.info?.signedIn || opusOf(account) !== null)

/** The model and effort with which a task of Vecdo Bot starts on an account, as the user set it for split-off tasks. */
export function taskModelOf(store: Store, account: Account): string | null {
  const { splitDefaults, defaults } = store.getSettings()
  const preset = splitDefaults[account.family]
  if (preset && account.info?.models.some(({ id }) => id === preset.model)) return preset.model
  return newTaskModel(account, defaults)?.model ?? null
}

/**
 * The accounts that go on in the place of `from` in a chat, by the one rule of Vecdo (`nextAccounts`). For Vecdo Bot
 * and the tasks that it leads, only those that the user ticked for it and that have more than the user keeps, and then
 * also while going on with another account is off for everything else, because ticking them is what allows it (R5). Where
 * none of them can, its tasks go on with a ticked API key of the family, once the user turned that on.
 */
export function goesOnWith(
  store: Store,
  chatId: string,
  from: Account,
  model: string,
  tried: Set<string> = new Set([from.id]),
): Account[] {
  const settings = store.getSettings()
  if (!ofBot(store, chatId)) return settings.autoSwitch ? nextAccounts(store.listAccounts(), from, model, tried) : []
  const rules = botRules(store)
  const logins = nextAccounts(store.listAccounts(), from, model, tried).filter(
    (account) => closedFor(account, model, rules) === null,
  )
  if (logins.length > 0 || chatId === store.getBot().chatId) return logins
  // A model that the first account does not list either is one the CLI knows under another name (`nextAccounts`).
  const lists = ({ info }: Account) => info?.models.some(({ id }) => id === model) ?? false
  return keysAtLimit(store, () => model, from.family).filter(
    (key) => !tried.has(key.id) && (!lists(from) || lists(key)),
  )
}

/**
 * The logins that Vecdo may go on with in a chat in the place of `from`, by the same rule and whatever they have left now:
 * for a chat that waits at a limit for the first of them that has something left again (limit-wait.ts). `accounts`: as
 * they will be, like once the user has paused none of them any more.
 */
export function mayTakeOver(
  store: Store,
  chatId: string,
  from: Account,
  model: string,
  accounts = store.listAccounts(),
): Account[] {
  if (!maySwitch(store, chatId)) return []
  const beside = loginsBeside(accounts, from, model)
  if (!ofBot(store, chatId)) return beside
  const { logins } = botSettings(store.getSettings())
  return beside.filter(({ id }) => logins.includes(id))
}

/**
 * Why Vecdo does not go on by itself with an account in a chat of Vecdo Bot, like when its limit resets: it has less
 * than the user keeps for themselves. `null` for every other chat. A task that the user handed over stays on the login
 * that they chose for it, also when they did not tick it for new ones. `left`: in percent, unless what is left at least by
 * what its CLI said last, which is less than it said where that is old.
 */
export function keptFrom(
  store: Store,
  chatId: string,
  account: Account,
  model: string,
  left = leftNow(account, model).careful,
): string | null {
  if (!ofBot(store, chatId)) return null
  const rules = botRules(store)
  const { keep } = rules
  return left === null || left >= keptOf(account, rules, Date.now())
    ? null
    : `${account.label} ${keptWords(account, model, left)}, and ${keep}% are kept for you in Settings › Vecdo Bot.`
}

/** Like "has 12% left", or "had 27% left 1h ago, not known since" where only the age of that says that it may be less. */
function keptWords(account: Account, model: string, left: number): string {
  const known = leftNow(account, model)
  return known.sure || known.left === null ? `has ${Math.floor(left)}% left` : `had ${leftWithAge(known)}`
}

/**
 * The chats of Vecdo Bot's tasks whose agent has a turn now, also while it waits for the user. One that a shutdown cut off
 * keeps its place while it waits for its turn to go on, so that nothing new takes it meanwhile.
 */
export function workingForBot(store: Store): string[] {
  const led = store.ledChats()
  if (led.size === 0) return []
  const works = ({ status, lined }: Chat) =>
    status === 'running' || status === 'waiting' || (status === 'interrupted' && lined !== undefined)
  return store.chatsInTurn().flatMap((chat) => (led.has(chat.id) && works(chat) ? [chat.id] : []))
}

/** How many more agents work when a message starts a chat: none where it has a turn, which the message goes to. */
export const agentsMore = (store: Store, chatId: string): number => (workingForBot(store).includes(chatId) ? 0 : 1)

/**
 * Those of them that count where the user allows only so many at once, as the owner asked on 2027-01-01: not one that does
 * nothing now but wait (`Store.isIdle`), for which others work meanwhile. One that has something to do again counts, also
 * while it waits for its place (bot-places.ts), so that nothing new begins in front of it.
 */
export const atWorkForBot = (store: Store): Chat[] =>
  workingForBot(store)
    .map((id) => store.getChat(id))
    .filter(({ lastTurn }) => lastTurn === null || !store.isIdle(lastTurn.id))

/**
 * Whether as many agents of Vecdo Bot work now as the user allows, so that a task that it leads goes on by itself
 * only later, like one whose limit has reset or whose follow-up is due. Never for a chat that it does not lead, and never
 * where the user chose no number: then only the computer says when there is room (start-line.ts).
 */
export function isFull(store: Store, chatId: string): boolean {
  const { agents } = botSettings(store.getSettings())
  return agents !== null && store.ledByBot(chatId) && atWorkForBot(store).length >= agents
}

/**
 * How the agent and the checks of a chat run in its project. With Full access without a guard, as the user chose, but a
 * task that Vecdo Bot leads (`led`) in the minimum guard, and where this computer cannot make that one in the data
 * guard, like without Full access: nothing that the bot began runs without a guard, so neither does a task that the user
 * leads while it works on what the bot wrote there for them.
 */
export function accessOf(store: Store, projectId: string, chatId: string): { unguarded: boolean; led: boolean } {
  const isFullAccess = store.getProject(projectId).access === 'full'
  const led = store.ledByBot(chatId) || (isFullAccess && begunByBot(store, chatId))
  return { unguarded: isFullAccess && (!led || hasMinimumGuard()), led }
}

/** Whether the bot wrote what a chat works on, also when Vecdo went on with it since, like after a restart. */
function begunByBot(store: Store, chatId: string): boolean {
  const workspaceId = store.findChat(chatId)?.workspaceId
  const turns = workspaceId ? store.listTurns(workspaceId).filter((turn) => turn.chatId === chatId) : []
  for (const { id } of turns.toReversed()) {
    if (store.startOf(id)?.byBot) return true
    if (store.userWroteIn(id) !== null) return false
  }
  return false
}

/**
 * The same as the agent of a chat is told (instructions.ts): the access is `full` only where it does not run in the data
 * guard. `free`: it works with full permission, which one that only reads (`readOnly`) has no use for.
 */
export function toldAccess(
  store: Store,
  projectId: string,
  chatId: string | null,
  readOnly = false,
): { access: ProjectAccess; led: boolean; unasked: boolean; free: boolean } {
  if (chatId === null) return { access: store.getProject(projectId).access, led: false, unasked: false, free: false }
  const { unguarded, led } = accessOf(store, projectId, chatId)
  const free = !readOnly && store.fullPermissionIn(chatId)
  return { access: unguarded ? 'full' : 'guarded', led, unasked: store.withoutAsking(chatId), free }
}

/** The guard that Full access leaves the checks of a chat, `null` where they run in the data guard, see `accessOf`. */
export function fullGuardOf(store: Store, projectId: string, chatId: string): Guard | null {
  const { unguarded, led } = accessOf(store, projectId, chatId)
  return unguarded ? fullAccessGuard(led) : null
}

/** Whether a chat may go on with another account by itself at all. */
export const maySwitch = (store: Store, chatId: string): boolean =>
  store.getSettings().autoSwitch || ofBot(store, chatId)

/** The chat of Vecdo Bot, or one of a task that it leads. */
export const ofBot = (store: Store, chatId: string): boolean =>
  store.getBot().chatId === chatId || store.ledByBot(chatId)
