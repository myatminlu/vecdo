import { useRef, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import type { BoardCard } from './plan.ts'
import type { CardActions } from './useCards.tsx'

/**
 * On a group of the Board of which several cards ask something: the user need not see these there any more, as with the
 * cross on each of them. It answers nothing, so it is asked once more, about those that stood there when they pressed it:
 * nothing that comes later goes with them.
 */
export function TakeOut({
  cards,
  className,
  onPutAway,
}: {
  cards: readonly BoardCard[]
  className: string | undefined
  onPutAway: CardActions['onPutAway']
}) {
  const [taking, setTaking] = useState<NonNullable<BoardCard['asked']>[] | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const asked = cards.flatMap((card) => card.asked ?? [])
  const title = `Take these ${taking?.length} out of “Needs you”?`
  return (
    <>
      {asked.length > 1 && (
        <button ref={button} type="button" className={className} onClick={() => setTaking(asked)}>
          Take all out…
        </button>
      )}
      {taking && (
        <Confirm
          title={title}
          action={`Take ${taking.length} out`}
          cancel="Keep them"
          look="primary"
          enter="cancel"
          says={title}
          onClose={() => {
            setTaking(null)
            // The keys go on from here, also when the cards leave a moment later.
            requestAnimationFrame(() => button.current?.focus())
          }}
          onConfirm={async () => {
            for (const { chatId, at } of taking) onPutAway(chatId, at)
          }}
        >
          <p>None of them is answered. Each stays in its chat, and does not come back here until you write there.</p>
        </Confirm>
      )}
    </>
  )
}
