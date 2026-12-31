import { type ReactNode, useRef, useState } from 'react'
import styles from './CardList.module.css'
import type { BoardCard } from './plan.ts'

/**
 * Cards of the Board below each other. Of more than `most` only these show until the user wants the rest, so that one
 * long group does not push the others away, and never is one card alone put behind a press.
 */
export function CardList({
  cards,
  most = Number.POSITIVE_INFINITY,
  drawCard,
}: {
  cards: readonly BoardCard[]
  most?: number
  drawCard: (card: BoardCard) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const cut = cards.length > most + 1
  return (
    <>
      <ul className={styles.cards}>
        {(cut && !open ? cards.slice(0, most) : cards).map((card) => (
          <li key={card.id} data-stands>
            {drawCard(card)}
          </li>
        ))}
      </ul>
      {cut && (
        <button
          ref={button}
          type="button"
          className={styles.rest}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
            // Its place is far above when the list is short again.
            if (open) requestAnimationFrame(() => button.current?.scrollIntoView({ block: 'nearest' }))
          }}
        >
          {open ? 'Show fewer' : `Show ${cards.length - most} more`}
        </button>
      )}
    </>
  )
}
