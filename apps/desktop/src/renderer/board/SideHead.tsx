import type { ReactNode } from 'react'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { Icon } from '../parts/parts.tsx'
import { openInPlace } from '../task/at-end.ts'
import styles from './SideHead.module.css'
import { openPart, type SidePart, useSideView } from './side-view.ts'

/** The name of a part beside the chat of Vecdo Bot, with how much is in it. A press folds it to that and opens it again. */
export function SideHead({
  part,
  mark,
  name,
  children,
}: {
  part: SidePart
  mark: ReactNode
  name: string
  /** How much is in it, which it says also while it is folded. */
  children?: ReactNode
}) {
  const open = useSideView().open.includes(part)
  return (
    <h3 className={styles.heading}>
      <button
        type="button"
        className={styles.fold}
        aria-expanded={open}
        onClick={({ currentTarget }) =>
          openInPlace(currentTarget.closest('section'), !open, (is) => openPart(part, is))
        }
      >
        <span className={styles.mark}>{mark}</span>
        <span className={styles.name}>{name}</span>
        {children}
        <Arrow />
      </button>
    </h3>
  )
}

/** At the end of a line that opens in its place. Of one that is open it shows only when it is pointed at. */
export const Arrow = () => (
  <span className={styles.arrow}>
    <Icon src={iconDisclosure} size={12} colour="currentColor" />
  </span>
)

/** The keys go to the first thing of a part, and all of it lights up for a moment, so that the eye finds it. */
export function showPart(part: HTMLElement | null): void {
  if (!part) return
  part.scrollIntoView?.({ block: 'nearest' })
  const first = part.querySelector<HTMLElement>('[data-card]') ?? part.querySelector<HTMLElement>('button')
  first?.focus()
  const { lit } = styles
  if (!lit) return
  part.classList.add(lit)
  part.addEventListener('animationend', () => part.classList.remove(lit), { once: true })
}
