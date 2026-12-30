import {
  type Account,
  BOT_DEFAULTS,
  type BotSettings,
  botEfforts,
  type Chat,
  EFFORT_NAMES,
  type Effort,
  type Family,
  isBotModel,
  isPaused,
  leftNow,
  loginChanged,
  loginsBeside,
  newTaskModel,
  nextAccounts,
  type ProjectAccess,
  type Settings,
  tightestLimit,
} from '@vecdo/protocol'
import { fullAccessGuard, type Guard, hasMinimumGuard } from './guard.ts'
import type { Store } from './store.ts'

// Which logins Vecdo Bot and its tasks may work on, as the owner decided on 2026-12-19 (R5): only those that the user
// ticked in Settings › Vecdo Bot, never below what the user keeps of each for themselves, never one that the user
// paused, and never an API key. Everything here reads the database and the settings, which no agent can change, so the
// runner, the rules of pausing and Vecdo Bot itself all ask the same.

/** The family that Vecdo Bot itself works with, as the owner decided: a Claude login with Opus. */
export const BOT_FAMILY: Family = 'claude'

export const botSettings = (settings: Settings): BotSettings => settings.vecdoBot ?? BOT_DEFAULTS

/** What `closedFor` goes by. `lent`: until when the user lent a login below `keep`, by its id. */
export type LoginRules = Pick<BotSettings, 'logins' | 'keep'> & { lent?: ReadonlyMap<string, number> }

/** The settings of Vecdo Bot with the logins that the user lent it. */
export const botRules = (store: Store, now = Date.now()): BotSettings & LoginRules => ({
  ...botSettings(store.getSettings()),
  lent: store.lentLogins(now),
})

/** What is kept for the user of a login now: nothing of one that they lent, until its limit resets. */
const keptOf = ({ id }: Account, { keep, lent }: LoginRules, now: number): number =>
  (lent?.get(id) ?? 0) > now ? 0 : keep

/** Why Vecdo starts nothing new on a login by itself now, whoever wants it, after its name. `null`: it may. */
export function brokenLogin(account: Account, now = Date.now()): string | null {
  if (account.removedAt !== null) return 'was removed'
  if (!account.info?.signedIn) return 'is not signed in'
  if (loginChanged(account)) return 'is signed in as someone else now'
  if (isPaused(account, now)) return 'is paused'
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
  if (account.kind === 'key') return 'is an API key, which Vecdo Bot never uses'
  if (!logins.includes(account.id)) return 'is not ticked in Settings › Vecdo Bot'
  const broken = brokenLogin(account, now)
  if (broken) return broken
  const { left } = leftNow(account, model, now)
  if (left === null) return keep > 0 ? 'has not said yet how much is left' : null
  if (left <= 0) return 'has nothing left now'
  if (left < keptOf(account, rules, now)) return `has ${Math.floor(left)}% left, and ${keep}% are kept for the owner`
  return null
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
  const { left } = leftNow(account, model, now)
  if (left === null) return { why: 'has not said yet how much is left' }
  if (left >= keptOf(account, rules, now)) return { why: 'may be used already' }
  const until = tightestLimit(account.info?.limits ?? [], model, now)?.resetsAt ?? null
  return until === null ? { why: 'does not say when its limit resets' } : { left, until }
}

/** The accounts that Vecdo Bot and its tasks may start on now, the one with the most left first. */
export function openLogins(store: Store, model: (account: Account) => string | null, now = Date.now()): Account[] {
  const rules = botRules(store, now)
  return store
    .listAccounts()
    .filter((account) => closedFor(account, model(account), rules, now) === null)
    .map((account) => ({ account, left: leftNow(account, model(account), now).left ?? 0 }))
    .toSorted((a, b) => b.left - a.left)
    .map(({ account }) => account)
}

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
  const ticked = store.listAccounts().filter((a) => a.family === BOT_FAMILY && settings.logins.includes(a.id))
  if (ticked.length === 0) return { problem: 'No Claude account is ticked in Settings › Vecdo Bot.' }
  const looked = ticked.map((account) => {
    const wanted = settings.worksOn?.accountId === account.id ? settings.worksOn : null
    const listed = account.info?.models.find((one) => one.id === wanted?.model && isBotModel(one))
    const model = listed?.id ?? opusOf(account)
    const efforts = listed ? botEfforts(listed) : []
    const effort = wanted?.effort && efforts.includes(wanted.effort) ? wanted.effort : null
    const closed = closedFor(account, model, rules, now) ?? (model ? null : 'has no Opus')
    return { account, model, effort, chosen: wanted !== null, closed, left: leftNow(account, model, now).left ?? 0 }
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
 * also while going on with another account is off for everything else, because ticking them is what allows it (R5).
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
  return nextAccounts(store.listAccounts(), from, model, tried).filter(
    (account) => closedFor(account, model, rules) === null,
  )
}

/**
 * The logins that Vecdo may go on with in a chat in the place of `from`, by the same rule and whatever they have left now:
 * for a chat that waits at a limit for the first of them that has something left again (limit-wait.ts).
 */
export function mayTakeOver(store: Store, chatId: string, from: Account, model: string): Account[] {
  if (!maySwitch(store, chatId)) return []
  const beside = loginsBeside(store.listAccounts(), from, model)
  if (!ofBot(store, chatId)) return beside
  const { logins } = botSettings(store.getSettings())
  return beside.filter(({ id }) => logins.includes(id))
}

/**
 * Why Vecdo does not go on by itself with an account in a chat of Vecdo Bot, like when its limit resets: it has less
 * than the user keeps for themselves. `null` for every other chat. A task that the user handed over stays on the login
 * that they chose for it, also when they did not tick it for new ones.
 */
export function keptFrom(store: Store, chatId: string, account: Account, model: string): string | null {
  if (!ofBot(store, chatId)) return null
  const rules = botRules(store)
  const { keep } = rules
  const { left } = leftNow(account, model)
  return left === null || left >= keptOf(account, rules, Date.now())
    ? null
    : `${account.label} has ${Math.floor(left)}% left, and ${keep}% are kept for you in Settings › Vecdo Bot.`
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
  return store.listChats().flatMap((chat) => (led.has(chat.id) && works(chat) ? [chat.id] : []))
}

/** How many more agents work when a message starts a chat: none where it keeps its place already. */
export const agentsMore = (store: Store, chatId: string): number => (workingForBot(store).includes(chatId) ? 0 : 1)

/**
 * Whether as many agents of Vecdo Bot work now as the user allows, so that a task that it leads goes on by itself
 * only later, like one whose limit has reset or whose follow-up is due. Never for a chat that it does not lead, and never
 * where the user chose no number: then only the computer says when there is room (start-line.ts).
 */
export function isFull(store: Store, chatId: string): boolean {
  const { agents } = botSettings(store.getSettings())
  return agents !== null && store.ledByBot(chatId) && workingForBot(store).length >= agents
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
