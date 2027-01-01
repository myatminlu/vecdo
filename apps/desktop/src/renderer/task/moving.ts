import { type Account, budgetLeft, isUsedUp, leftNow, loginsByLeft, newTaskModel, type Settings } from '@vecdo/protocol'
import type { Choice, Picked } from '../composer/choice.ts'
import type { Member } from '../shell/lead.ts'
import type { Task } from '../shell/plan.ts'

// Tasks that go on with another account: those that a limit stopped, and one that works now. No React here, so that tests
// can check it.

/** A chat that a limit stopped: this one, or one of the tasks it split off. */
export interface Stopped {
  chatId: string
  /** Like "This chat" or "2 · Write the tests". */
  name: string
  account: Account | undefined
  model: string
  effort: Choice['effort']
}

/** Who can go on with what a limit stopped, the ones of the same agent first, then the others with the most left. */
export interface LimitMove {
  stopped: Stopped[]
  to: { account: Account; model: string; effort: Choice['effort'] }[]
  /** An API key whose budget is used up, which the user can change right there. `null`: a limit of a login stopped it. */
  key: Account | null
}

/** Not one that the user stopped since then: nobody asks them to go on with it. */
const atLimit = ({ chat }: Task) =>
  !chat.enough && chat.lastTurn?.status === 'failed' && chat.lastTurn.failure?.reason === 'limit'

/**
 * What to offer in a chat when it or its tasks stopped at a limit. Another agent is only ever offered, never chosen, and
 * never an API key, which costs money, but the one that stopped there itself, once its budget has room again: the user
 * chose it for that chat. `null` when nothing stopped there, or nobody has anything left and there is no budget to change.
 */
export function limitMove(task: Task, members: Member[], accounts: Account[], settings: Settings): LimitMove | null {
  const stopped = [
    { of: task, name: 'This chat' },
    ...members
      .filter((member) => member.task.workspace.archivedAt === null)
      .map((member) => ({ of: member.task, name: `${member.number} · ${member.task.chat.title}` })),
  ]
    .filter(({ of }) => atLimit(of))
    .map(({ of: { chat }, name }) => ({
      ...{ chatId: chat.id, name, model: chat.lastTurn?.model ?? '', effort: chat.lastTurn?.effort ?? null },
      account: accounts.find(({ id }) => id === chat.lastTurn?.accountId),
    }))
  const [first] = stopped
  if (!first) return null
  const families = new Set(stopped.map(({ account }) => account?.family))
  const to = (['claude', 'codex', 'antigravity', 'echo'] as const)
    .flatMap((family) => loginsByLeft(accounts, family, null))
    .flatMap((account) => {
      const start = goesOnWith(first, account, settings)
      const { left, sure } = start ? leftNow(account, start.model) : { left: null, sure: false }
      return start && sure && left !== null && left > 0 ? [{ account, ...start, left }] : []
    })
    .toSorted(
      (a, b) => Number(families.has(b.account.family)) - Number(families.has(a.account.family)) || b.left - a.left,
    )
    .map(({ left: _, ...one }) => one)
  const keys = stopped.flatMap(({ account }) => (account?.kind === 'key' ? [account] : []))
  const key = keys.find(isUsedUp) ?? null
  // First of all, because it is what they chose for that chat, also after they have raised its budget just now.
  const again = keys
    .filter((one, index) => keys.findIndex(({ id }) => id === one.id) === index && (budgetLeft(one) ?? 0) > 0)
    .filter((one) => !isUsedUp(one))
    .flatMap((account) => {
      const own = stopped.find((one) => one.account?.id === account.id)
      return own ? [{ account, model: own.model, effort: own.effort }] : []
    })
  return to.length + again.length > 0 || key ? { stopped, to: [...again, ...to], key } : null
}

/**
 * Whether the card says of a chat itself that the budget of its API key is used up, or has room again since. The note in
 * that chat, which says the same and what to press, does not stand beside it then.
 */
export const saysOfKey = ({ stopped, to, key }: LimitMove, chatId: string): boolean =>
  stopped.some(
    ({ chatId: id, account }) =>
      id === chatId &&
      account?.kind === 'key' &&
      (key?.id === account.id || to.some((one) => one.account.id === account.id)),
  )

/** What of it goes on with an account: a key only with what it worked on before, so that nothing else spends with it. */
export const movesTo = ({ stopped }: LimitMove, { id, kind }: Pick<Account, 'id' | 'kind'>): Stopped[] =>
  stopped.filter(({ account }) => kind === 'login' || account?.id === id)

/** What stopped, for the title of the card: "Work reached the limit", or that a key has used its budget. */
export function limitTitle({ stopped }: LimitMove): string {
  const accounts = [...new Map(stopped.flatMap(({ account }) => (account ? [[account.id, account]] : []))).values()]
  const names = (some: Account[]) => some.map(({ label }) => label).join(' and ')
  const [used, others] = [accounts.filter(isUsedUp), accounts.filter((account) => !isUsedUp(account))]
  const says = [
    used.length > 0 && `${names(used)} ${used.length === 1 ? 'has used its' : 'have used their'} budget for this month`,
    others.length > 0 && `${names(others)} reached the limit`,
  ].filter(Boolean)
  return says.length > 0 ? says.join(', and ') : 'At the limit'
}

/** The model a stopped chat goes on with: its own where the account is of the same agent, else as a new task starts. */
export function goesOnWith(stopped: Stopped, account: Account, settings: Settings) {
  const { model, effort } = stopped
  if (stopped.account?.id === account.id) return { model, effort }
  const same = stopped.account?.family === account.family && account.info?.models.some(({ id }) => id === model)
  return same ? { model, effort } : newTaskModel(account, settings.defaults)
}

/** Whether the user picked another account, model or effort than the one that works on the running turn now. */
export function differs(picked: Picked, working: Choice | null): boolean {
  return (
    working !== null &&
    (picked.accountId !== working.account.id || picked.model !== working.model || picked.effort !== working.effort)
  )
}
