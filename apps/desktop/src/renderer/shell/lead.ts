import { type Chat, type Decision, needsForPull, stateOf } from '@vecdo/protocol'
import { holdsUp, leftLine } from '../parts/task-marks.ts'
import type { SidebarData } from '../state/same.ts'
import { isAway } from './hiding.ts'
import type { Task } from './plan.ts'

// A main chat and the tasks it split off, which the user manages from it: they sit under it in the sidebar, numbered in
// the order they were made, and their questions wait in it. No React here, so that tests can check it.

/** A task of a main chat, numbered from 1 in the order it was made. */
export interface Member {
  task: Task
  number: number
}

/** The workspace of the main chat that a task belongs to, `null` for a task of its own or when that chat is gone. */
export function leadOf(task: Task, chats: Chat[]): string | null {
  const { leadChatId } = task.workspace
  if (!leadChatId) return null
  return chats.find(({ id }) => id === leadChatId)?.workspaceId ?? null
}

/** The tasks of the main chat of the task `leadId`, in the order they were made. None for a task that split nothing off. */
export function membersOf(leadId: string, tasks: Task[], chats: Chat[]): Member[] {
  return tasks
    .filter((task) => task.workspace.id !== leadId && leadOf(task, chats) === leadId)
    .toSorted((a, b) => a.workspace.createdAt - b.workspace.createdAt)
    .map((task, index) => ({ task, number: index + 1 }))
}

/** The tasks that are main chats, with their members, by the workspace of the main chat. */
export function membersByLead(tasks: Task[], chats: Chat[]): ReadonlyMap<string, Member[]> {
  const leads = new Set(tasks.flatMap((task) => leadOf(task, chats) ?? []))
  return new Map([...leads].map((lead) => [lead, membersOf(lead, tasks, chats)]))
}

/** A question that waits in a main chat: its own (`member` is `null`) or one of a task of it. */
export interface FamilyQuestion {
  decision: Decision
  member: Member | null
}

/** What waits in a main chat, its own questions and those of its tasks, the one asked first first. */
export function familyQuestions(
  leadId: string,
  members: Member[],
  waiting: Decision[],
  chats: Chat[],
): FamilyQuestion[] {
  const memberOf = new Map(
    members.flatMap((member) =>
      chats
        .filter(({ workspaceId }) => workspaceId === member.task.workspace.id)
        .map(({ id }) => [id, member] as const),
    ),
  )
  const own = new Set(chats.filter(({ workspaceId }) => workspaceId === leadId).map(({ id }) => id))
  return waiting
    .flatMap((decision): FamilyQuestion[] => {
      if (own.has(decision.chatId)) return [{ decision, member: null }]
      const member = memberOf.get(decision.chatId)
      return member ? [{ decision, member }] : []
    })
    .toSorted((a, b) => a.decision.createdAt - b.decision.createdAt)
}

/** An entry of the Decision Box: a task that needs the user, or a main chat once for all that waits in it and in its tasks. */
export interface BoxEntry {
  task: Task
  /** What it needs: the question when there is one, else how many. */
  need: string
  /** The one question of a task of a main chat with the name of that task, for the Board, which does not number them. */
  named?: string
  /** Since when, for the order of the Decision Box. */
  updatedAt: number
  /**
   * How many things it asks where no agent waits for them, like at the end of an answer, so that it comes after those that
   * hold one up. Missing for those.
   */
  left?: number
}

/** How its pull request needs the user: to merge it, or to go on with a draft that nobody goes on with. `null`: it does not. */
export function pullNeed({ chat }: Task): 'merge' | 'draft' | null {
  if (!needsForPull(stateOf(chat))) return null
  return chat.pulls?.[0]?.is === 'draft' ? 'draft' : 'merge'
}

/**
 * The Decision Box: every task that needs the user, by what the engine says of it (`stateOf`), so that its number is how
 * many there are, also while Vecdo Bot leads them and while everything is handed over to it. What holds an agent up is
 * first, then what is asked, then the pull requests that nothing brings on but the user, and of each the newest. It only
 * shows: they are answered in the chat of the task, or all of them on the page of the Decision Box (decisions/NeedsYou.tsx).
 * The column "Needs you" of the Board has this same list (board/plan.ts), so that the two never say something else.
 *
 * A task of a main chat that waits for an answer is not there by itself: its main chat stands there once for all of them,
 * so that they are answered there, in the order they were asked. What else such a task needs its main chat cannot do for the
 * user, so it stands there by itself, and what its main chat has read and passes on is no need of it any more. Nor is one
 * answered in a main chat that was put away.
 */
export function decisionBoxOf(tasks: Task[], chats: Chat[], waiting: Decision[]): BoxEntry[] {
  const byLead = new Map<string, Task[]>()
  const alone: Task[] = []
  const needing = tasks.filter(({ chat }) => stateOf(chat).is === 'needs')
  for (const task of needing) {
    if (task.chat.status !== 'waiting') continue
    const lead = leadOf(task, chats)
    const main = lead && tasks.find(({ workspace }) => workspace.id === lead && workspace.archivedAt === null)
    if (!main) {
      alone.push(task)
      continue
    }
    byLead.set(main.workspace.id, [...(byLead.get(main.workspace.id) ?? []), task])
  }
  const entries: BoxEntry[] = alone
    .filter(({ workspace }) => !byLead.has(workspace.id))
    .map((task) => ({ task, need: task.chat.waitingFor?.title ?? '', updatedAt: task.chat.updatedAt }))
  for (const [leadId, waits] of byLead) {
    const main = tasks.find(({ workspace }) => workspace.id === leadId)
    if (!main) continue
    const members = membersOf(leadId, tasks, chats)
    const questions = familyQuestions(leadId, members, waiting, chats)
    const [first] = questions
    const count = Math.max(questions.length, waits.length + (main.chat.status === 'waiting' ? 1 : 0))
    const need =
      count === 1 && first
        ? first.member
          ? `${first.member.number} · ${first.decision.title}`
          : first.decision.title
        : questions.every(({ member }) => member)
          ? `${count} questions from its tasks`
          : `${count} questions`
    const by = count === 1 ? first?.member : null
    const named = by && first ? { named: `${by.task.chat.title}: ${first.decision.title}` } : {}
    const updatedAt = Math.max(main.chat.updatedAt, ...waits.map(({ chat }) => chat.updatedAt))
    entries.push({ task: main, need, ...named, updatedAt })
  }
  const there = new Set(entries.map(({ task }) => task.workspace.id))
  const left: BoxEntry[] = []
  for (const task of needing) {
    const { workspace, chat } = task
    if (chat.status === 'waiting' || workspace.archivedAt !== null || there.has(workspace.id)) continue
    const { at: updatedAt, asks } = stateOf(chat)
    const { text: need = '', more = 0 } = leftLine(chat) ?? {}
    if (holdsUp(chat)) entries.push({ task, need: more > 0 ? `${need} · ${more} more` : need, updatedAt })
    else left.push({ task, need, updatedAt, left: asks?.count ?? 1 })
  }
  const newestFirst = (a: BoxEntry, b: BoxEntry) => b.updatedAt - a.updatedAt
  const askedFirst = (a: BoxEntry, b: BoxEntry) => Number(pullNeed(a.task) !== null) - Number(pullNeed(b.task) !== null)
  return [...entries.toSorted(newestFirst), ...left.toSorted((a, b) => askedFirst(a, b) || newestFirst(a, b))]
}

/**
 * The same from what the sidebar reads, for each place that shows it: without the chat of Vecdo Bot, which is no task, and
 * without what the user hid while it needed them already. `withHidden`: with that too, for the Board while its filter
 * shows the hidden tasks.
 */
export const boxOf = (
  { chats, waiting, bot }: Pick<SidebarData, 'chats' | 'waiting' | 'bot'>,
  tasks: Task[],
  withHidden = false,
) =>
  decisionBoxOf(
    tasks.filter((task) => task.workspace.projectId !== bot?.hides && (withHidden || !isAway(task))),
    chats,
    waiting,
  )

/**
 * So long what holds no agent up stands open in the Decision Box. What is older is folded there, and still counted, but never
 * what only waits to be merged: that is work which is over and that nobody has yet.
 */
const OPEN_MS = 7 * 24 * 60 * 60_000
/** As many as the Decision Box shows without scrolling: with no more than these there is nothing to fold. */
const FITS = 3

/** The Decision Box as it is drawn: what is open, and the older ones, which the user opens. */
export function foldedBox(box: BoxEntry[], now = Date.now()): { open: BoxEntry[]; older: BoxEntry[] } {
  if (box.length <= FITS) return { open: box, older: [] }
  const isOlder = ({ task, left, updatedAt }: BoxEntry) =>
    left !== undefined && now - updatedAt > OPEN_MS && pullNeed(task) !== 'merge'
  return { open: box.filter((entry) => !isOlder(entry)), older: box.filter(isOlder) }
}
