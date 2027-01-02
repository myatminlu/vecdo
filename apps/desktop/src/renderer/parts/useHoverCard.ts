import { type FocusEvent, useEffect, useId, useRef, useState } from 'react'

// A line with a card that says more about it, like what came to main in the Changes (panel/ChangesTool.tsx) or what a part
// beside the chat of Vecdo Bot means (board/Meaning.tsx). The card only says something, so nothing in it can be pressed.

/** How long the pointer rests on the line before its card shows, so that it does not flash when the pointer passes. */
const AFTER_MS = 300
/** How long the card stays after the pointer left the line, so that it can go over the gap onto the card. */
const LEAVE_MS = 150
/**
 * The same while the card is beside the panel: the way onto it is longer there, over the padding and the edge of the
 * panel, and a pointer that goes slowly, or stops on its way, still comes onto it. It covers nothing of the panel meanwhile.
 */
const ACROSS_MS = 300

/**
 * When the card of a line shows: while the pointer rests on the line or on the card itself, and at once when the keys come
 * to the line. What scrolls the line away and Esc close it. `has`: whether there is anything to say now.
 *
 * `line` is for the element that the pointer rests on, `card` for the one that says more, which the line names with
 * `aria-describedby` only while it shows.
 */
export function useHoverCard<Line extends HTMLElement>(has: boolean) {
  const line = useRef<Line>(null)
  const card = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [isShown, setShown] = useState(false)
  const id = useId()
  const shown = isShown && has
  const stay = () => window.clearTimeout(timer.current)
  const hide = () => {
    stay()
    setShown(false)
  }
  const leave = () => {
    stay()
    const across = card.current?.getAttribute('data-popup') === 'left'
    timer.current = window.setTimeout(() => setShown(false), across ? ACROSS_MS : LEAVE_MS)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (!shown) return
    // Only what moves the line itself leaves the card behind, like the panel that scrolls; not the chat that follows what
    // the agent writes.
    const scrolled = (event: Event) => {
      const at = line.current
      if (at && event.target instanceof Node && event.target.contains(at)) setShown(false)
    }
    // Esc closes it also when the keys are elsewhere, like after the pointer opened it, and then nothing under it.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setShown(false)
    }
    window.addEventListener('scroll', scrolled, true)
    document.addEventListener('keydown', onEscape)
    return () => {
      window.removeEventListener('scroll', scrolled, true)
      document.removeEventListener('keydown', onEscape)
    }
  }, [shown])
  return {
    shown,
    hide,
    line: {
      ref: line,
      onMouseEnter: () => {
        stay()
        if (has) timer.current = window.setTimeout(() => setShown(true), AFTER_MS)
      },
      onMouseLeave: leave,
      // Only with the keys: a click focuses a button too.
      onFocus: ({ target }: FocusEvent<HTMLElement>) => {
        if (!has || !target.matches(':focus-visible')) return
        stay()
        setShown(true)
      },
      onBlur: hide,
    },
    card: { ref: card, id, role: 'tooltip' as const, onMouseEnter: stay, onMouseLeave: leave },
  }
}

export type HoverCard<Line extends HTMLElement = HTMLElement> = ReturnType<typeof useHoverCard<Line>>
