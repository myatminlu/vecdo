import iconArrowDown from '../assets/icon-arrow-down-12.svg'
import { leavesKeys } from '../composer/cursor.ts'
import { PixelV } from '../parts/PixelV.tsx'
import { Icon } from '../parts/parts.tsx'
import { onlyThisClick } from '../shell/press-guard.ts'
import styles from './WayButton.module.css'

/** Where the user can go from where they read: to the line of what is new, as long as they have not come to it, or to the end. */
export type Way = { to: 'new'; side: 'above' | 'below'; count: number; more: boolean } | { to: 'end'; count: number }

const shownCount = (count: number, more = false): string => (count > 99 ? '99+' : `${count}${more ? '+' : ''}`)

/** What the button does, in words. */
export function wayWords(way: Way): string {
  if (way.to === 'end') return 'Go to the latest message'
  if (way.count === 1 && !way.more) return 'Go to what is new'
  return `Go to the first of ${way.more ? 'more than ' : ''}${way.count} new messages`
}

/**
 * The button above the message box while there is somewhere to go: first to the line of what is new, and then to the end,
 * always the same one in the middle, where nothing else stands, as the user asked on 2027-01-02. To the line it says how
 * much is new, and to the end how it is there, with what came since. With the keyboard the keys go along.
 */
export function WayButton({
  way,
  working,
  waiting = false,
  colour,
  onNew,
  onEnd,
}: {
  way: Way
  working: boolean
  waiting?: boolean
  colour: string
  onNew: (byKeys: boolean) => void
  onEnd: (byKeys: boolean) => void
}) {
  const words = wayWords(way)
  const isNew = way.to === 'new'
  const says = [
    words,
    !isNew && way.count > 0 && `${way.count} came since`,
    waiting ? 'It waits for you' : working && 'Its agent works',
  ]
  return (
    <button
      type="button"
      className={styles.button}
      title={words}
      aria-label={says.filter(Boolean).join('. ')}
      data-way={way.to}
      data-shortcut={isNew ? undefined : '⌘↓'}
      {...leavesKeys}
      onClick={({ currentTarget }) => {
        // What the chat shows there then, like a card with its "Allow", was not under the pointer when they pressed.
        onlyThisClick()
        // The mouse leaves the keys where they are, so they are on it only where it was pressed with them.
        ;(isNew ? onNew : onEnd)(currentTarget === document.activeElement)
      }}
    >
      {working && <PixelV colour={colour} waiting={waiting} size={12} />}
      {!isNew && <span>{waiting ? 'Waits for you' : working ? 'Working' : 'Latest'}</span>}
      {way.count > 0 && <span className={styles.count}>{shownCount(way.count, isNew && way.more)} new</span>}
      <Icon
        src={iconArrowDown}
        size={12}
        colour="currentColor"
        {...(isNew && way.side === 'above' && styles.up ? { className: styles.up } : {})}
      />
    </button>
  )
}
