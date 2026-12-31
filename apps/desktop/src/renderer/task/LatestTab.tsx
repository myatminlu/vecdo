import iconArrowDown from '../assets/icon-arrow-down-12.svg'
import { leavesKeys } from '../composer/cursor.ts'
import { PixelV } from '../parts/PixelV.tsx'
import { Icon } from '../parts/parts.tsx'
import styles from './TaskView.module.css'

/**
 * The tab above the composer while the user reads higher up: back to the latest message, with Pixel V while the agent
 * works and how many messages came since. It floats over the end of the chat, above the composer, with nothing behind
 * it, as the owner chose on 2026-12-08.
 */
export function LatestTab({
  fresh,
  working,
  waiting,
  colour,
  onClick,
}: {
  fresh: number
  working: boolean
  waiting: boolean
  colour: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={styles.latest}
      title="Go to the latest message"
      data-shortcut="⌘↓"
      {...leavesKeys}
      onClick={onClick}
    >
      {working && <PixelV colour={colour} waiting={waiting} size={12} />}
      <span>{waiting ? 'Waits for you' : working ? 'Working' : 'Latest'}</span>
      {fresh > 0 && <span className={styles.fresh}>{fresh} new</span>}
      <Icon src={iconArrowDown} size={12} colour="var(--text-soft)" />
    </button>
  )
}
