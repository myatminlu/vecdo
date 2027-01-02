import { type Chat, type FollowUp, stateOf, type WaitsFor } from '@vecdo/protocol'

/** What a task waits for with its work done: its pull request, and what GitHub says of it. */
const WORK_IS_DONE: ReadonlySet<WaitsFor | undefined> = new Set<WaitsFor>(['checks', 'pull', 'github'])

/**
 * The tasks whose work may still stand in their page of the browser, like a test that runs there for hours: the agent
 * works, waits for an answer, is paused, or goes on by itself later, like once its limit resets or for what it planned.
 * Their pages stay as they are, however long that takes. Others rest when nobody uses them for long (main/page-rest.ts).
 */
export function atWork(chats: readonly Chat[], followUps: readonly FollowUp[]): string[] {
  const plans = new Set(followUps.filter(({ status }) => status === 'waiting').map(({ chatId }) => chatId))
  const isAtWork = (chat: Chat): boolean => {
    if (chat.status === 'running' || chat.status === 'waiting' || plans.has(chat.id)) return true
    const { is, waitsFor, goesOn } = stateOf(chat)
    return (
      is === 'works' || is === 'paused' || (is === 'watches' && !WORK_IS_DONE.has(waitsFor)) || goesOn !== undefined
    )
  }
  return [...new Set(chats.filter(isAtWork).map(({ workspaceId }) => workspaceId))]
}
