import { ago, type Chat } from '@vecdo/protocol'
import iconClose from '../assets/icon-close-12.svg'
import iconMore from '../assets/icon-more.svg'
import { BotMark } from '../bot/BotMark.tsx'
import { PullTag } from '../parts/Pull.tsx'
import { Dot, Icon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf } from '../parts/task-marks.ts'
import { isUnreadChat } from '../shell/plan.ts'
import { cardBeside } from './keys.ts'
import { type BoardCard, cardWords, sinceWords } from './plan.ts'
import styles from './TaskCard.module.css'

/** Of a main chat with many pull requests as many as fit into a line. The first one is what it waits for. */
const PULLS = 3

/** What a card shows of its task besides what the engine says of how it stands. */
export interface CardFacts {
  /** The name of its project. */
  project: string
  /** The colour of the agent that worked on it last, for Pixel V while it works and for its check. */
  colourOf: (chat: Chat) => string
  /** Vecdo Bot leads it. */
  led: boolean
}

/**
 * One task on the Board, or one of its steps that was set aside: whose project, what it is and what it needs, and nothing
 * that the group above it says already. A press opens the chat, where everything of it is answered. Nothing on a card
 * allows anything: what an agent wrote on it is only words.
 */
export function TaskCard({
  card,
  marked,
  project,
  colourOf,
  led,
  menuOpen,
  onOpen,
  onMenu,
  onPutAway,
}: CardFacts & {
  card: BoardCard
  /** It stands where nothing else says how it is, like among the older ones. */
  marked: boolean
  menuOpen: boolean
  onOpen: () => void
  /** Opens the menu of its task under `anchor`. */
  onMenu: (anchor: HTMLElement) => void
  /** Takes what its last answer asks off the Board. Without it nothing of it can be taken off, like a question that waits. */
  onPutAway?: (() => void) | undefined
}) {
  const { task, line, more, at } = card
  const { chat } = task
  const unread = isUnreadChat(chat)
  const pulls = chat.pulls ?? []
  return (
    <div className={`${styles.card} ${menuOpen ? styles.menuOpen : ''}`}>
      <button
        type="button"
        data-card
        className={styles.open}
        title={chat.title}
        aria-label={cardWords(card, { project, led, unread })}
        onClick={onOpen}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.currentTarget)
        }}
      >
        <span className={styles.top}>
          {marked && <TaskMark is={markOf(chat)} colour={colourOf(chat)} />}
          <span className={styles.project}>{project}</span>
          {led && <BotMark led />}
          {unread && <Dot colour="var(--status-running)" size={7} />}
          <span className={styles.time} title={sinceWords(at)}>
            {ago(at)}
          </span>
        </span>
        <span className={styles.title}>{chat.title}</span>
        {(pulls.length > 0 || line) && (
          <span className={styles.says}>
            {pulls.length > 0 && (
              <span className={styles.pulls}>
                {pulls.slice(0, PULLS).map((pull) => (
                  <PullTag key={pull.url} pull={pull} />
                ))}
                {pulls.length > PULLS && <span className={styles.more}>+{pulls.length - PULLS}</span>}
              </span>
            )}
            {line && (
              <span className={styles.line} title={line}>
                {line}
                {more > 0 && <span className={styles.more}> +{more}</span>}
              </span>
            )}
          </span>
        )}
      </button>
      <span className={styles.actions}>
        {onPutAway && (
          <button
            type="button"
            className={styles.action}
            title="Take it out of “Needs you”. It stays in the chat."
            aria-label={`Take ${chat.title} out of “Needs you”`}
            onClick={(event) => {
              // This card goes, and with it what has the keyboard.
              cardBeside(event.currentTarget)?.focus()
              onPutAway()
            }}
          >
            <Icon src={iconClose} size={12} />
          </button>
        )}
        <button
          type="button"
          className={styles.action}
          aria-label={`What to do with ${chat.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => onMenu(event.currentTarget)}
        >
          <Icon src={iconMore} size={14} />
        </button>
      </span>
    </div>
  )
}
