import { type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconReply from '../assets/icon-reply-12.svg'
import { Icon } from '../parts/parts.tsx'
import { wordsIn } from './copying.ts'
import styles from './SelectionReply.module.css'

/** How tall the button is with the room under it, and how near to the edges of the window it may come. */
const ROOM = 36
const EDGE = 12

/**
 * "Reply to this" over words that the user selected in one message of the chat, as the owner chose on 2026-12-23, so
 * that a long answer is quoted with only what is meant. It goes away with the selection.
 */
export function SelectionReply({
  root,
  onReply,
}: {
  /** The chat, whose messages say with `data-message` which one they are, and with `data-words` where their words are. */
  root: RefObject<HTMLElement | null>
  onReply: (key: string, words: string) => void
}) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const pressed = useRef(false)
  useEffect(() => {
    let frame = 0
    const look = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const found = pressed.current ? null : selectedIn(root.current)
        setAt(found && placeOver(found.range.getBoundingClientRect()))
      })
    }
    const press = ({ target }: PointerEvent) => {
      // The button itself keeps the selection, and stays until it is clicked. It is known as itself and not by its class:
      // that has several names in the app, and a selector of them found nothing, so the button went under each press.
      if (target instanceof Node && button.current?.contains(target)) return
      pressed.current = true
      setAt(null)
    }
    const release = () => {
      pressed.current = false
      look()
    }
    document.addEventListener('selectionchange', look)
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('pointerup', release, true)
    document.addEventListener('pointercancel', release, true)
    document.addEventListener('scroll', look, true)
    window.addEventListener('resize', look)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', look)
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('pointerup', release, true)
      document.removeEventListener('pointercancel', release, true)
      document.removeEventListener('scroll', look, true)
      window.removeEventListener('resize', look)
    }
  }, [root])
  if (!at) return null
  return createPortal(
    <button
      ref={button}
      type="button"
      className={styles.reply}
      style={at}
      data-copy="skip"
      // The words stay selected until it is clicked.
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        const found = selectedIn(root.current)
        const words = found ? wordsIn(found.range, found.words) : ''
        document.getSelection()?.removeAllRanges()
        setAt(null)
        if (found && words) onReply(found.key, words)
      }}
    >
      <Icon src={iconReply} size={12} colour="var(--text-main)" />
      Reply to this
    </button>,
    document.body,
  )
}

/** The message of the chat that the whole selection is in, and where its words are. `null`: none, or more than one. */
function selectedIn(chat: HTMLElement | null): { range: Range; key: string; words: Element } | null {
  const selection = document.getSelection()
  if (!chat || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const { startContainer: start } = range
  const message = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>('[data-message]')
  if (!message || !chat.contains(message)) return null
  // Three clicks select a paragraph up to the beginning of what comes after it, without a letter of that.
  const after = document.createRange()
  after.setStartAfter(message)
  if (range.compareBoundaryPoints(Range.START_TO_END, after) > 0) {
    after.setEnd(range.endContainer, range.endOffset)
    if (after.toString().trim()) return null
  }
  const words = message.querySelector('[data-words]') ?? message
  if (!range.intersectsNode(words) || !selection.toString().trim()) return null
  return { range, key: message.dataset.message ?? '', words }
}

/** Over the selection, or under it where its beginning is above what shows. */
function placeOver({ left, width, top, bottom }: DOMRect): { left: number; top: number } | null {
  if (bottom < EDGE || top > window.innerHeight - EDGE) return null
  const middle = Math.min(Math.max(left + width / 2, 80), window.innerWidth - 80)
  if (top - ROOM > EDGE + ROOM) return { left: middle, top: top - ROOM }
  return { left: middle, top: Math.min(bottom + 8, window.innerHeight - ROOM - EDGE) }
}
