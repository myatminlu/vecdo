import { ago, type TaskPull } from '@vecdo/protocol'
import iconClose from '../assets/icon-close-12.svg'
import iconMore from '../assets/icon-more.svg'
import { BotMark } from '../bot/BotMark.tsx'
import { PullTag } from '../parts/Pull.tsx'
import { Dot, HiddenMark, Icon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf, standsWords } from '../parts/task-marks.ts'
import { isSecondHalf, useMeant } from '../parts/useMeant.ts'
import { Lead, SELECT_LINE, SelectBox } from '../selection/Selection.tsx'
import { hiddenWords } from '../shell/hiding.ts'
import { useIsOpen } from '../shell/open-task.ts'
import { isUnreadChat } from '../shell/plan.ts'
import { cardBeside } from './keys.ts'
import { type BoardCard, cardWords, choicesOf, timeWords } from './plan.ts'
import styles from './TaskCard.module.css'
import type { CardFacts } from './useCards.tsx'

/** Of a main chat with many pull requests as many as fit into a line. The first one is what it waits for. */
const PULLS = 3

/**
 * One task on the Board, or what is left for the user of one that goes on: whose project, what it is and what it needs, and
 * nothing that the group above it says already. A press opens the chat, where everything of it is answered. Nothing on a
 * card allows anything: what an agent wrote on it is only words.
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
}) {
  const { task, line, more, asks, at, aside } = card
  const { chat } = task
  // A step that is set aside opens elsewhere.
  const isOpen = useIsOpen(task.workspace.id) && aside !== 'step'
  const mark = markOf(chat)
  const unread = isUnreadChat(chat)
  const pulls = chat.pulls ?? []
  return (
    <div className={`${styles.card} ${SELECT_LINE} ${menuOpen ? styles.menuOpen : ''}`}>
      <SelectBox id={task.workspace.id} title={chat.title} />
      <button
        type="button"
        data-card
        data-select={task.workspace.id}
        className={styles.open}
        aria-current={isOpen || undefined}
        // The box stands in the place of the mark while the pointer is on the card. When one goes on stands nowhere else.
        title={marked || mark === 'later' ? `${chat.title}\n${standsWords(chat)}` : chat.title}
        aria-label={cardWords(card, { project, led, unread })}
        onClick={onOpen}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.currentTarget)
        }}
      >
        <span className={`${styles.top} ${marked ? '' : styles.unmarked}`}>
          {marked && (
            <Lead>
              <TaskMark is={mark} colour={colourOf(chat)} />
            </Lead>
          )}
          <span className={styles.project}>{project}</span>
          <HiddenMark words={hiddenWords(task)} />
          {led && <BotMark led />}
          {unread && <Dot colour="var(--status-running)" size={7} />}
          <span className={styles.time} title={timeWords(card)}>
            {ago(at)}
          </span>
        </span>
        <span className={styles.title}>{chat.title}</span>
        {asks && <Asks asks={asks} />}
        {(pulls.length > 0 || line) && (
          <span className={styles.says}>
            <Pulls pulls={pulls} />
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
        <CardButtons card={card} menuOpen={menuOpen} onMenu={onMenu} onPutAway={onPutAway} className={styles.action} />
      </span>
    </div>
  )
}

/** The marks of its pull requests, the one that it waits for first. */
export const Pulls = ({ pulls }: { pulls: readonly TaskPull[] }) =>
  pulls.length > 0 && (
    <span className={styles.pulls}>
      {pulls.slice(0, PULLS).map((pull) => (
        <PullTag key={pull.url} pull={pull} />
      ))}
      {pulls.length > PULLS && <span className={styles.more}>+{pulls.length - PULLS}</span>}
    </span>
  )

/** All that a task asked before it went on, each with its choices. Only words: it is answered in a chat. */
export const Asks = ({ asks }: { asks: NonNullable<BoardCard['asks']> }) =>
  asks.map((ask) => (
    <span key={ask.text} className={styles.ask}>
      {ask.text}
      {ask.options.length > 0 && <span className={styles.choices}>{choicesOf(ask)}</span>}
    </span>
  ))

/** What can be done with a card besides opening it, in the place of its time while the pointer or the keys are on it. */
export function CardButtons({
  card,
  menuOpen,
  onMenu,
  onPutAway,
  className,
}: Pick<CardFacts, 'menuOpen' | 'onMenu' | 'onPutAway'> & { card: BoardCard; className: string | undefined }) {
  const { title } = card.task.chat
  return (
    <>
      {onPutAway && <Cross card={card} onPress={onPutAway} className={className} />}
      <button
        type="button"
        className={className}
        aria-label={`What to do with ${title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(event) => onMenu(event.currentTarget)}
      >
        <Icon src={iconMore} size={14} />
      </button>
    </>
  )
}

/**
 * Takes what a task asks out of "Needs you", which does not come back by itself. A new question comes in over the others and
 * moves them, so a press is only for the card that stood there when the user made up their mind.
 */
function Cross({ card, onPress, className }: { card: BoardCard; onPress: () => void; className: string | undefined }) {
  const { task, asked, line, asks } = card
  const meant = useMeant(JSON.stringify([asked, line, asks]))
  return (
    <span ref={meant}>
      <button
        type="button"
        className={className}
        title="Take it out of “Needs you”. It stays in the chat."
        aria-label={`Take ${task.chat.title} out of “Needs you”`}
        onClick={(event) => {
          if (isSecondHalf(event)) return
          // This card goes, and with it what has the keyboard.
          cardBeside(event.currentTarget)?.focus()
          onPress()
        }}
      >
        <Icon src={iconClose} size={12} />
      </button>
    </span>
  )
}
