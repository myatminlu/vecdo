import type { EngineClient } from '@vecdo/client'
import type { Chat } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { useSame } from '../state/same.ts'
import type { Task } from './plan.ts'

/** A chat on the screen, and whether the user sees what comes into it: not under the tools that lie over it. */
export interface OnScreen {
  chat: Chat
  seen: boolean
}

/** One that the user marked as unread while it was on the screen, and its newest event then. */
interface Kept {
  chatId: string
  seq: number
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface Reads {
  /** The chats of which the user sees the newest now, so that nothing says of them that something is unread. */
  seeing: readonly string[]
  markRead: (chat: Chat) => void
  markUnread: (chat: Chat) => void
  markAllRead: (tasks: readonly Task[]) => void
  /** The user opened a chat that is on the screen once more, so it is read again. */
  openedAgain: (chatId: string) => void
}

/**
 * What the user has seen: all that comes into the chats on the screen while the window is in front. The engine keeps that for
 * every app, and the tab and the row of a chat show a dot for the rest. One that the user marks as unread while they look at
 * it stays so until they open it again, go elsewhere or something new comes into it.
 */
export function useReads({
  client,
  shown,
  onProblem,
}: {
  client: EngineClient
  /** The page, and the chat of a task beside it. */
  shown: readonly OnScreen[]
  onProblem: (problem: string) => void
}): Reads {
  const [kept, setKept] = useState<readonly Kept[]>([])
  const now = useRef(shown)
  now.current = shown
  const stays = kept.filter(({ chatId, seq }) => shown.some(({ chat }) => chat.id === chatId && chat.lastSeq === seq))
  useEffect(() => {
    if (stays.length < kept.length) setKept(stays)
  })
  const drop = (...ids: string[]) =>
    setKept((all) =>
      all.some(({ chatId }) => ids.includes(chatId)) ? all.filter((one) => !ids.includes(one.chatId)) : all,
    )

  const sees = shown.filter(({ chat, seen }) => seen && !stays.some(({ chatId }) => chatId === chat.id))
  const seeing = useSame(sees.map(({ chat }) => chat.id))
  const news = sees.flatMap(({ chat: { id, lastSeq, readSeq } }) =>
    readSeq !== undefined && lastSeq > readSeq ? [{ id, seq: lastSeq }] : [],
  )
  const newest = useRef(news)
  newest.current = news
  const key = news.map(({ id, seq }) => `${id} ${seq}`).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is new is in its key
  useEffect(() => {
    // An engine of an older version does not know it, and the next change tries again.
    for (const one of newest.current) client.request('chat.read', one).catch(() => {})
  }, [client, key])

  const onScreen = (chatId: string) => now.current.find(({ chat }) => chat.id === chatId)?.chat
  return {
    seeing,
    openedAgain: drop,
    markRead: ({ id }) => {
      drop(id)
      void client
        .request('chat.read', { id, seq: Number.MAX_SAFE_INTEGER })
        .catch((error: unknown) => onProblem(messageOf(error)))
    },
    markUnread: ({ id }) => {
      const live = onScreen(id)
      const keep = (seq: number) =>
        setKept((all) => [...all.filter(({ chatId }) => chatId !== id), { chatId: id, seq }])
      if (live) keep(live.lastSeq)
      void client
        .request('chat.unread', { id })
        .then((updated) => {
          if (live && onScreen(updated.id)) {
            setKept((all) =>
              all.map((one) => (one.chatId === updated.id ? { chatId: updated.id, seq: updated.lastSeq } : one)),
            )
          }
        })
        .catch((error: unknown) => {
          if (live) drop(id)
          onProblem(messageOf(error))
        })
    },
    markAllRead: (tasks) => {
      if (tasks.length === 0) return
      drop(...tasks.map(({ chat }) => chat.id))
      void Promise.allSettled(
        tasks.map(({ chat }) => client.request('chat.read', { id: chat.id, seq: Number.MAX_SAFE_INTEGER })),
      ).then((results) => {
        const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
        if (failed) onProblem(messageOf(failed.reason))
      })
    },
  }
}
