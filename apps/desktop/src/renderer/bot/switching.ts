import type { Chat, Params } from '@vecdo/protocol'
import { createContext } from 'react'

/** What the lines about switched and renamed tasks need, and how the user takes it back. `null`: not in the chat of the bot. */
export const Switching = createContext<{
  /** The chat of a task as it is now, and what the task is called. `null`: it is gone. */
  find: (chatId: string) => { chat: Chat; name: string } | null
  /** What a login, a model and an effort are called. */
  nameOf: (one: NonNullable<Chat['next']>) => string
  back: (switchId: string) => Promise<unknown>
  rename: (chats: Params<'chat.renameMany'>['chats']) => Promise<unknown>
} | null>(null)

/** Whether a task still ends the step that ran when it was switched: until then the one before works on it. */
export const stillWaits = ({ status, next }: Pick<Chat, 'status' | 'next'>, to: NonNullable<Chat['next']>): boolean =>
  (status === 'running' || status === 'waiting') &&
  next?.accountId === to.accountId &&
  next.model === to.model &&
  next.effort === to.effort
