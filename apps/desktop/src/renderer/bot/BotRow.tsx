import shell from '../shell/Sidebar.module.css'
import { BotIcon } from './BotIcon.tsx'
import styles from './BotRow.module.css'
import { BOT_NAME, type BotSide } from './plan.ts'
import { openSetUp } from './setting-up.ts'
import { SET_UP } from './setup.ts'

/**
 * Vecdo Bot in the sidebar, below "New conversation", as the owner asked on 2026-12-24: one for all projects, with a dot
 * for how it is. Blue while it or its tasks work, amber with how many questions of its tasks wait, a ring while it is
 * stopped. How much is set aside for the user stands there as quietly as the row: it holds nothing up. While it is off
 * what turns it on stands there.
 */
export function BotRow({ bot, selected, onOpen }: { bot: BotSide; selected: boolean; onOpen: () => void }) {
  const { look, asks, aside, words, unread } = bot
  const dot = look === 'quiet' ? (unread ? 'unread' : null) : look === 'off' ? null : look
  const row = (
    <button
      type="button"
      className={`${shell.menuRow} ${selected ? shell.selected : ''}`}
      title={words}
      aria-label={`${BOT_NAME}. ${words}`}
      onClick={onOpen}
    >
      <BotIcon />
      <span className={shell.menuName}>{BOT_NAME}</span>
      {asks > 0 && <span className={styles.asks}>{asks}</span>}
      {asks === 0 && aside > 0 && look !== 'off' && <span className={styles.aside}>{aside}</span>}
      {dot && <span className={styles.dot} data-look={dot} aria-hidden />}
    </button>
  )
  if (look !== 'off') return row
  return (
    <div className={styles.row}>
      {row}
      <button type="button" className={styles.setUp} title={SET_UP} aria-label={SET_UP} onClick={openSetUp}>
        Set up
      </button>
    </div>
  )
}
