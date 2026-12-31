import { type ComponentProps, useMemo } from 'react'
import type { EngineData } from '../state/engine-state.ts'
import { Names, useNamedTasks } from '../state/named-tasks.ts'
import { Conversation } from '../task/Conversation.tsx'

type Props = ComponentProps<typeof Conversation> & {
  /** All tasks, whose names stand above what the bot says of them. */
  data: Pick<EngineData, 'projects' | 'workspaces' | 'chats'>
  onOpenTask: (workspaceId: string) => void
}

/**
 * The chat of Vecdo Bot: what it and the user say to each other, with the names of the tasks above what it is about, and
 * the times that Vecdo woke the bot for nothing behind one line. A part of its own, so that news of a task draws its name
 * and nothing else of the chat.
 */
export function BotConversation({ data, onOpenTask, ...chat }: Props) {
  const named = useNamedTasks(data)
  const names = useMemo(() => ({ ...named, open: onOpenTask }), [named, onOpenTask])
  return (
    <Names value={names}>
      <Conversation {...chat} onOpenTask={onOpenTask} foldsWakes />
    </Names>
  )
}
