import { type Account, type Chat, isPaused, leftNow, type StandsIs, type StepStands } from '@vecdo/protocol'
import type { Store } from './store.ts'
import { inLine, upperFirst } from './vecdo-bot-lines.ts'
import {
  brokenLogin,
  closedFor,
  isAtLimit,
  type LoginRules,
  mayTakeOver,
  ofBot,
  opensAgainAt,
  PAUSED,
  untickedKey,
} from './vecdo-bot-rules.ts'

// Why nobody works with an account now, in words for the user, with what they have to do about it or when that is over.
// The goals of Vecdo Bot (goal-stands.ts) and the states of the tasks (task-states.ts) both say it from here, so that a
// main chat which cannot hear of its tasks is nowhere told as one that hears of them soon.

const BOT_SETTINGS = { kind: 'settings' as const }
const ACCOUNTS = { kind: 'accounts' as const }
/** A name or a reason is cut where it stands in a sentence. */
const NAME = 60
const REASON = 120

/** What stands beside the reason at a main chat for which news of its tasks waits. */
export const TO_HEAR = 'It has to hear how its tasks went'

/** What an account is called in a sentence. */
export const labelOf = ({ label }: Pick<Account, 'label'>) => `“${inLine(label, NAME)}”`

/** How it stands until one of some accounts can be used, by these rules. `null`: one of them can be now. */
export function closedNow(
  accounts: readonly Account[],
  modelOf: (account: Account) => string | null,
  rules: LoginRules,
  now: number,
): StepStands | null {
  const as = (is: StandsIs, what: string, more: Partial<StepStands> = {}): StepStands => ({
    ...{ is, what, detail: null, at: null, until: null, opens: null },
    ...more,
  })
  const closed = accounts.flatMap((account) => {
    const why = closedFor(account, modelOf(account), rules, now)
    return why === null ? [] : [{ account, why }]
  })
  if (closed.length < accounts.length) return null
  // They paused it, or it has a limit, which resets by itself. All else the user has to do something about.
  const ends = closed.flatMap(({ account }) => {
    const until = opensAgainAt(account, modelOf(account), rules, now)
    const isPause = until === account.pause?.until
    const it = isPause ? `The pause of ${labelOf(account)} ends` : `The limit of ${labelOf(account)} resets`
    return until === null ? [] : [{ until, what: it }]
  })
  const [first] = ends.toSorted((a, b) => a.until - b.until)
  if (first) return as('later', first.what, { until: first.until })
  const limited = closed.find(({ account }) => isAtLimit(account, rules, now))
  if (limited)
    return as('waits', `${labelOf(limited.account)} ${limited.why.replace('kept for the owner', 'kept for you')}`)
  const broken = closed.find(({ why }) => why !== PAUSED)
  if (!broken) {
    const names = closed.map(({ account }) => labelOf(account)).join(' and ')
    return as('paused', `You paused ${names}`, { opens: ACCOUNTS })
  }
  const { account, why } = broken
  const ticked = account.kind === 'key' ? (rules.keys ?? []) : rules.logins
  return as('needs', `${labelOf(account)} ${why}`, { opens: ticked.includes(account.id) ? ACCOUNTS : BOT_SETTINGS })
}

/**
 * Why a main chat cannot hear yet how its tasks went, since when something of them waits for it. It hears that with the
 * account with which it worked last and no other, but a key that Vecdo took by itself: then those count too that go on in
 * its place. `botsRules`: by which the accounts of Vecdo Bot are used. `held`: what is said where nothing there goes on by
 * itself now. `null`: nothing waits for it, or it hears it soon.
 */
export function unheard(
  store: Store,
  chat: Chat,
  { botsRules, held, now }: { botsRules: () => LoginRules; held: () => string; now: number },
): StepStands | null {
  const [wake] = store.listWakes({ chatId: chat.id, status: ['waiting'] })
  const last = chat.lastTurn && store.goesOnAs(chat.lastTurn)
  if (!wake || !last) return null
  const as = (is: StandsIs, what: string, opens: StepStands['opens']): StepStands => {
    return { is, what, detail: null, at: wake.createdAt, until: null, opens }
  }
  if (store.held(chat.id)) return as('paused', held(), { kind: 'task', workspaceId: chat.workspaceId })
  const account = store.getAccount(last.accountId)
  // Once its limit has reset Vecdo tells it, also before its CLI has said so again (wakes.ts).
  if (account.kind === 'login' && brokenLogin(account, now) === null && !leftNow(account, last.model, now).sure)
    return null
  const isHeld = isPaused(account, now)
  const isTaken = store.keyCame(chat.id, account.id) === 'itself' && !isHeld
  const others = isTaken ? inPlaceOf(store, account, chat, last.model) : []
  const unticked = untickedKey(store, chat.id, account)
  const keys = unticked ? [] : [account.id]
  // What is kept for the user holds back such a login, and not the account with which it hears of its own tasks.
  const isKept = others.length > 0 && ofBot(store, chat.id)
  const rules = isKept ? { ...botsRules(), keys } : { logins: [account, ...others].map((one) => one.id), keys, keep: 0 }
  const closed = closedNow([account, ...others], () => last.model, rules, now)
  if (closed?.is !== 'needs' || !unticked) return closed && { ...closed, at: wake.createdAt }
  if (isHeld) return as('paused', `You paused ${labelOf(account)}`, ACCOUNTS)
  const why = unticked.why.replace(`"${account.label}"`, () => labelOf(account))
  return as('needs', upperFirst(inLine(why, REASON)), BOT_SETTINGS)
}

/**
 * The logins that go on in a chat in the place of a key that Vecdo took by itself, once the first of them has something
 * left again or the user has not paused it any more.
 */
function inPlaceOf(store: Store, key: Account, { id }: Chat, model: string): Account[] {
  const all = store.listAccounts().map((account) => ({ ...account, pause: null }))
  return mayTakeOver(store, id, key, model, all).map((account) => store.getAccount(account.id))
}
