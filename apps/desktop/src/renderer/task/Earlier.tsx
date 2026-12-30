import { Component, type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react'
import { Button } from '../parts/parts.tsx'
import type { Read } from '../state/feed.ts'
import styles from './Earlier.module.css'

/** What is so many heights of the box above what the user sees is read already, so that nobody waits for it. */
const AHEAD = 1.5

/** Whether the user has come so near to the first message that is read that those before it are needed. */
export const nearsStart = (box: Pick<HTMLElement, 'scrollTop' | 'clientHeight'>): boolean =>
  box.scrollTop < AHEAD * box.clientHeight

/**
 * Above the first message of a chat of which only the newest part is read. What is before it comes by itself when the
 * user scrolls up there; the button is for the keyboard and for a screen reader, and for another try. `more`: whether
 * something is before it. One that was read back to its beginning says so, which takes the focus from the button.
 */
export function Earlier({ more, reading, problem, onRead }: Read['earlier'] & { more: boolean; onRead: () => void }) {
  const end = useRef<HTMLSpanElement>(null)
  const had = useRef(false)
  had.current ||= more
  const wasIn = useRef(false)
  useLayoutEffect(() => {
    if (!more && wasIn.current) end.current?.focus({ preventScroll: true })
    wasIn.current = false
  }, [more])
  if (!had.current) return null
  return (
    <div className={styles.earlier}>
      {/* Always there, so that a screen reader says it when its words change. */}
      <span ref={end} role="status" tabIndex={-1} className={styles.words}>
        {more ? (reading ? 'Reading earlier messages…' : '') : 'The chat begins here'}
      </span>
      {more && problem !== null && !reading && (
        <span className={styles.problem} role="alert">
          The earlier messages could not be read: {problem}
        </span>
      )}
      {more && (
        // It stays while it reads, so that the keyboard keeps its place.
        <span className={reading ? styles.reading : undefined}>
          <Button
            look="ghost"
            aria-disabled={reading}
            onClick={() => !reading && onRead()}
            onFocus={() => {
              wasIn.current = true
            }}
            onBlur={() => {
              wasIn.current = false
            }}
          >
            {problem === null || reading ? 'Show earlier messages' : 'Try again'}
          </Button>
        </span>
      )}
    </div>
  )
}

/**
 * Keeps what the user reads where it is while earlier messages come in above it. `of`: the chat, and `first`: the key of
 * its first block. A class, because only that can look at the page right before it changes.
 */
export class KeepsPlace extends Component<{
  box: RefObject<HTMLElement | null>
  of: string
  first: string | undefined
  children: ReactNode
}> {
  /** What is at the top of the box, and where. */
  override getSnapshotBeforeUpdate(before: { of: string; first: string | undefined }) {
    const { box, of, first } = this.props
    const view = box.current
    if (!view || of !== before.of || first === before.first) return null
    const { top } = view.getBoundingClientRect()
    for (const part of view.querySelectorAll('[data-copy-area] > *')) {
      const at = part.getBoundingClientRect()
      if (at.bottom > top) return { part, top: at.top }
    }
    return null
  }

  override componentDidUpdate(_: unknown, __: unknown, was: { part: Element; top: number } | null): void {
    const view = this.props.box.current
    if (view && was?.part.isConnected) view.scrollTop += was.part.getBoundingClientRect().top - was.top
  }

  override render(): ReactNode {
    return this.props.children
  }
}
