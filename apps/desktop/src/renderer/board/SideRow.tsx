import { ago } from '@vecdo/protocol'
import { PullTag } from '../parts/Pull.tsx'
import { Dot, HiddenMark } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf, standsWords } from '../parts/task-marks.ts'
import { hiddenWords } from '../shell/hiding.ts'
import { useIsOpen } from '../shell/open-task.ts'
import { isUnreadChat } from '../shell/plan.ts'
import { type BoardCard, cardWords, timeWords } from './plan.ts'
import styles from './SideRow.module.css'
import { Asks, CardButtons, Pulls } from './TaskCard.tsx'
import type { CardFacts } from './useCards.tsx'

/** How a row is drawn, besides what is on it. */
export interface RowLook {
  /** It needs the user: with what it asks, whose it is and all of its pull requests. Else it is one line. */
  full?: boolean
  /** The name of its group, where it is the only one of that and stands for it. */
  of?: string | null
  /** With its mark, where nothing else says how it is, like among the older ones, or where it shows that an agent works. */
  marked?: boolean
}

/**
 * A card of the Board as a row of the list beside the chat of Vecdo Bot. It shows less, because the list is narrow, and says
 * and does the same: a press opens the chat, and what an agent wrote on it is only words.
 */
export function SideRow({
  card,
  full = false,
  of = null,
  marked = false,
  project,
  colourOf,
  led,
  menuOpen,
  onOpen,
  onMenu,
  onPutAway,
}: CardFacts & RowLook & { card: BoardCard }) {
  const { task, line, more, asks, at, aside } = card
  const { chat } = task
  // A step that is set aside opens elsewhere.
  const isOpen = useIsOpen(task.workspace.id) && aside !== 'step'
  const unread = isUnreadChat(chat)
  const pulls = chat.pulls ?? []
  const [pull] = pulls
  const is = markOf(chat)
  const mark = marked && (
    <span className={styles.mark}>
      <TaskMark is={is} colour={colourOf(chat)} {...(is === 'looks' ? { says: standsWords(chat) } : {})} />
    </span>
  )
  // When it goes on by itself stands nowhere else on the row.
  const tells = is === 'later' ? standsWords(chat) : of && line
  // One that the user hid is here only because it needs them.
  const dot = (
    <>
      <HiddenMark words={hiddenWords(task)} />
      {unread && <Dot colour="var(--status-running)" size={7} />}
    </>
  )
  const says = line && (
    <span className={styles.says}>
      {line}
      {more > 0 && <span className={styles.more}> +{more}</span>}
    </span>
  )
  return (
    <div className={`${styles.row} ${menuOpen ? styles.menuOpen : ''}`}>
      <button
        type="button"
        data-card
        className={styles.open}
        aria-current={isOpen || undefined}
        title={[chat.title, tells, `${project} · ${timeWords(card)}`].filter(Boolean).join('\n')}
        aria-label={cardWords(card, { project, led, unread })}
        onClick={onOpen}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.currentTarget)
        }}
      >
        {full ? (
          <>
            <span className={styles.top}>
              {mark}
              <span className={styles.title}>{chat.title}</span>
            </span>
            {asks ? <Asks asks={asks} /> : says}
            <span className={styles.below}>
              <span className={styles.whose}>
                {project} · {ago(at)}
              </span>
              {dot}
              <Pulls pulls={pulls} />
            </span>
          </>
        ) : (
          <>
            <span className={styles.top}>
              {mark}
              {of && <span className={styles.of}>{of}</span>}
              <span className={styles.title}>{chat.title}</span>
              {pull && <PullTag pull={pull} />}
              {dot}
              <span className={styles.time}>{ago(at)}</span>
            </span>
            {!of && says}
          </>
        )}
      </button>
      <span className={styles.actions}>
        <CardButtons card={card} menuOpen={menuOpen} onMenu={onMenu} onPutAway={onPutAway} className={styles.action} />
      </span>
    </div>
  )
}
