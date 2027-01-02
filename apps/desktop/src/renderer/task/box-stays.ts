import { type RefObject, useLayoutEffect, useRef } from 'react'
import { writesIn } from '../composer/cursor.ts'
import { hasWords } from '../composer/MessageEditor.tsx'
import { foldsNow, isFolded, setFolds, useFolds, withFold } from './fold.ts'

// The card of a question stands in place of the message box, but never takes it from somebody who writes: it would go in
// the middle of a word, with the cursor, and what they type next would go nowhere. The box stays then, and the card is
// one line above it, like one that they folded, until they open it. What they send meanwhile goes to the agent, never as
// the answer to a question that they may not have read.

/** The chats whose box stayed when a question came, until none waits there any more. */
const kept = new Set<string>()

/** Whether the box of a chat is there under the line of its card, for somebody who wrote when the question came. */
export const keepsBox = (chatId: string): boolean => kept.has(chatId)

/**
 * Whether the message box of this part of the window would go with what the user writes: with words in it, or with the
 * dialog that is open from it, like the one for a secret.
 */
function isWritten(view: HTMLElement | null): boolean {
  const box = view?.querySelector<HTMLElement>('[data-composer][contenteditable]')
  if (!box || !writesIn(box)) return false
  return hasWords(box) || document.querySelector('[data-dialog]') !== null
}

/** Whether the box of a chat stays while these decisions wait there. It folds their card when one of them just came. */
export function useBoxStays(chatId: string, waiting: readonly string[], view: RefObject<HTMLElement | null>): boolean {
  const folded = isFolded(useFolds(), chatId, waiting)
  /** The chat that the page showed until now, and what waited there. */
  const shown = useRef<{ chatId: string; waiting: readonly string[] } | null>(null)
  const before = shown.current?.chatId === chatId ? shown.current.waiting : waiting
  const came = !folded && waiting.some((id) => !before.includes(id))
  // Read while it is drawn, when the box is still on the page as the user left it.
  const stays = came && isWritten(view.current)
  useLayoutEffect(() => {
    shown.current = { chatId, waiting }
    if (waiting.length === 0) kept.delete(chatId)
    if (!stays) return
    kept.add(chatId)
    setFolds(withFold(foldsNow(), chatId, waiting, true))
  })
  return stays || (folded && kept.has(chatId))
}
