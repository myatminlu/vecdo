import { asksIn, type Turn } from '@vecdo/protocol'
import { allows } from './aside.ts'
import { isSame } from './enough-left.ts'
import { membersOf } from './managing.ts'
import { lastWords, type Store } from './store.ts'
import type { Trees, Workspaces } from './workspaces.ts'

// Whether a turn did something in a task whose work the user had stopped (enough.ts), or only answered them. Where nobody
// can tell whether their words ask for work, this decides whether it goes on again, and else whether its chat says anew
// what is left. It goes by what the engine sees itself, never by what an agent says of its work.

/** The files and the commit of a task when the user wrote into a turn that ran already. */
export interface Since {
  at: number
  trees: Promise<Trees | null>
  head: Promise<string | null>
}

export interface DidParts {
  store: Store
  workspaces: Pick<Workspaces, 'trees' | 'saved' | 'head'>
}

/** Whether a turn did something since the user wrote. What nobody can tell counts as done. */
export async function didSomething({ store, workspaces }: DidParts, turn: Turn, base?: Since): Promise<boolean> {
  const { id, chatId, createdAt } = turn
  const { workspaceId } = store.getChat(chatId)
  const { projectId } = store.getWorkspace(workspaceId)
  const since = base?.at ?? createdAt
  const events = store.eventsOf(id).flatMap(({ at, event }) => (at >= since ? [event] : []))
  // It asks them something, or looks at something again later.
  if (events.some(({ type }) => type === 'followup') || asksIn(lastWords(events)).length > 0) return true
  const isWork = ({ at, turnId, category }: { at: number; turnId: string | null; category: string }) =>
    turnId === id && at >= since && category !== 'spend' && category !== 'question'
  // But not what Vecdo itself stopped there, which its agent had left running (left-behind.ts).
  if (store.listPassed({ chatId, limit: 50 }).passed.some((one) => one.by !== 'left' && isWork(one))) return true
  const wanted = store.listDecisions({ chatId }).some((decision) => {
    const { status, answer, answeredAt, createdAt, aside } = decision
    // Also what it did not get: an agent that only answers them wants no step.
    if (aside) return isWork({ ...decision, at: createdAt })
    return status === 'answered' && isWork({ ...decision, at: answeredAt ?? 0 }) && allows(decision, answer ?? '')
  })
  if (wanted) return true
  // It gave work to a task of its own.
  if (membersOf(store, chatId).some(({ chat }) => (chat.lastTurn?.createdAt ?? 0) >= since)) return true
  // On this computer itself a command may change anything, and no tree shows it.
  if (store.getProject(projectId).computer)
    return events.some((event) => event.type === 'tool.started' && ['command', 'edit', 'other'].includes(event.kind))
  const before = await (base ? base.trees : workspaces.saved(workspaceId, id).catch(() => null))
  const now = await workspaces.trees(workspaceId).catch(() => null)
  if (!before || !now || !isSame(before, now)) return true
  const from = base ? await base.head : (store.findTurn(id)?.head ?? null)
  return from !== null && from !== (await workspaces.head(workspaceId).catch(() => null))
}
