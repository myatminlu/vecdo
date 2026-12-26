import { type Chat, type Decision, todoOf } from '@vecdo/protocol'
import { leftToUser, type Task } from './plan.ts'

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

/** An entry of the Decision Box: a task that waits, or a main chat once for all that waits in it and in its tasks. */
export interface BoxEntry {
  task: Task
  /** What waits: the question when there is one, else how many. */
  need: string
  /** When something of it last changed, for the order of the Decision Box. */
  updatedAt: number
  /**
   * The task has ended its answer and left something to the user, how many things: nothing waits for it, so it comes
   * after the questions that hold an agent up. Missing for those.
   */
  left?: number
}

/** What was left to the user longer ago than this is only in its chat: the Decision Box is for what is still going on. */
const LEFT_FOR_MS = 14 * 24 * 60 * 60_000

/**
 * The Decision Box: every task that waits for the user, the newest first. A task of a main chat is not there by itself:
 * its main chat stands there once for all of them, so that they are answered there, in the order they were asked. What the
 * user has to do outside the chat (`todoOf`) has no answer that the main chat could take, so such a task stands there by
 * itself.
 *
 * After them comes what finished tasks left to the user (`leftToUser`), as the owner asked on 2026-12-23, until they
 * answer or skip it (`dealtWith`), without what they dropped of it on another list (`droppedOf`, by its numbers). Not of a
 * task of a main chat, whose answer its main chat reads and passes on, nor of an archived one: `isInBox` in the engine
 * (asks.ts) goes by the same, so that what does not stand here stays on the list of what is set aside.
 */
export function decisionBoxOf(
  tasks: Task[],
  chats: Chat[],
  waiting: Decision[],
  dealtWith: (chat: Chat) => boolean = () => false,
  now = Date.now(),
  droppedOf: (chat: Chat) => readonly number[] = () => [],
): BoxEntry[] {
  const byLead = new Map<string, Task[]>()
  const alone: Task[] = []
  for (const task of tasks) {
    if (task.chat.status !== 'waiting') continue
    const lead = leadOf(task, chats)
    const main = lead ? tasks.find(({ workspace }) => workspace.id === lead) : undefined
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
    const updatedAt = Math.max(main.chat.updatedAt, ...waits.map(({ chat }) => chat.updatedAt))
    entries.push({ task: main, need, updatedAt })
  }
  const there = new Set(entries.map(({ task }) => task.workspace.id))
  for (const task of tasks) {
    const todo = todoOf(task.chat)
    if (!todo || there.has(task.workspace.id)) continue
    const need = todo.count > 1 ? `${todo.text} · ${todo.count - 1} more` : todo.text
    entries.push({ task, need, updatedAt: todo.at })
  }
  const left = tasks.flatMap((task): BoxEntry[] => {
    const { workspace, chat } = task
    if (there.has(workspace.id) || workspace.archivedAt !== null) return []
    const points = leftToUser(chat, droppedOf(chat))
    if (!points || now - points.at > LEFT_FOR_MS || dealtWith(chat) || leadOf(task, chats)) return []
    return [{ task, need: points.text, updatedAt: points.at, left: points.count }]
  })
  const newestFirst = (a: BoxEntry, b: BoxEntry) => b.updatedAt - a.updatedAt
  return [...entries.toSorted(newestFirst), ...left.toSorted(newestFirst)]
}
