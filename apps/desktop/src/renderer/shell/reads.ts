import type { EngineClient } from '@vecdo/client'
import type { Chat } from '@vecdo/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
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
  /** They read further up in a chat on the screen, and have seen it up to this event. `null`: they are at its end again. */
  onSaw: (chatId: string, seq: number | null) => void
  /** They look away from a chat, and have read it up to this event, which the engine may not know yet. */
  onRead: (chatId: string, seq: number) => void
  /** Up to when they have seen what the tasks of each main chat did there, see `ReadingHere`. */
  sawTasks: Map<string, number>
}

/**
 * What the user has seen: all that comes into the chats on the screen while the window is in front, but what comes at the end
 * of one while they read further up in it (`onSaw`). The engine keeps that for every app, the tab and the row of a chat show
 * a dot for the rest, and in the chat a line says where that begins (new-part.ts). One that the user marks as unread while
 * they look at it stays so until they open it again, go elsewhere or something new comes into it.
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

  /** Up to where they have seen the chats in which they read further up. */
  const [saw, setSaw] = useState<ReadonlyMap<string, number>>(new Map())
  const onSaw = useCallback<Reads['onSaw']>((chatId, seq) => {
    setSaw((all) => {
      if ((all.get(chatId) ?? null) === seq) return all
      const next = new Map(all)
      if (seq === null) next.delete(chatId)
      else next.set(chatId, seq)
      return next
    })
  }, [])
  const onRead = useCallback<Reads['onRead']>(
    (id, seq) => void client.request('chat.read', { id, seq }).catch(() => {}),
    [client],
  )
  const [sawTasks] = useState(() => new Map<string, number>())

  const sees = shown.flatMap(({ chat, seen }) => {
    const isKept = stays.some(({ chatId }) => chatId === chat.id)
    return seen && !isKept ? [{ chat, upTo: Math.min(chat.lastSeq, saw.get(chat.id) ?? chat.lastSeq) }] : []
  })
  const seeing = useSame(sees.flatMap(({ chat, upTo }) => (upTo === chat.lastSeq ? [chat.id] : [])))
  const news = sees.flatMap(({ chat: { id, readSeq }, upTo }) =>
    readSeq !== undefined && upTo > readSeq ? [{ id, seq: upTo }] : [],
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
    ...{ seeing, onSaw, onRead, sawTasks },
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
