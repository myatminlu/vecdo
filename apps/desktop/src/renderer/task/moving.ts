import { type Account, leftNow, loginsByLeft, newTaskModel, type Settings } from '@vecdo/protocol'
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
}

const atLimit = ({ chat }: Task) => chat.lastTurn?.status === 'failed' && chat.lastTurn.failure?.reason === 'limit'

/**
 * What to offer in a chat when it or its tasks stopped at a limit. Another agent is only ever offered, never chosen, and
 * never an API key, which costs money. `null` when nothing stopped there, or nobody has anything left.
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
  return to.length > 0 ? { stopped, to } : null
}

/** The model a stopped chat goes on with: its own where the account is of the same agent, else as a new task starts. */
export function goesOnWith(stopped: Stopped, account: Account, settings: Settings) {
  const { model, effort } = stopped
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
