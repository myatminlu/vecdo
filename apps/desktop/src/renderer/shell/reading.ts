import { createContext } from 'react'

/** What the window tells the chats in one of its two places, and hears of them. */
export interface ReadingHere {
  /** The user sees what stands there now: the window is in front, and nothing lies over it. */
  seen: boolean
  /** The newest event that they have seen of a chat, as long as they do not look at its end. `null`: they do. */
  onSaw: (chatId: string, seq: number | null) => void
  /** They look away from a chat, and have read it up to this event. */
  onRead: (chatId: string, seq: number) => void
}

/** What the user has read goes by it, so that what they have not seen of a chat on the screen stays unread (reads.ts). */
export const Reading = createContext<ReadingHere>({ seen: true, onSaw: () => {}, onRead: () => {} })
