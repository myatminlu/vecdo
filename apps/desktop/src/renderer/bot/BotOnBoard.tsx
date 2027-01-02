import iconFold from '../assets/icon-chevron-right.svg'
import iconExpand from '../assets/icon-expand.svg'
import iconPause from '../assets/icon-pause.svg'
import iconResume from '../assets/icon-resume.svg'
import { Icon } from '../parts/parts.tsx'
import head from '../shell/BesideHead.module.css'
import { BotIcon } from './BotIcon.tsx'
import styles from './BotOnBoard.module.css'
import { BotSigns } from './BotRow.tsx'
import { BOT_NAME, type BotSide } from './plan.ts'

// Vecdo Bot at the end of the Board (shell/board-bot.ts): what stands over its chat there, and its name once it is folded.

/** What the button that stops it does, and the one that lets it go on, as in the title bar of its page. */
export const STOPS = 'It is not woken any more, and all that it started pauses at a safe point'
export const RESUMES = 'It goes on, and is told once what happened meanwhile'

/**
 * The head of its chat on the Board, like that of the chat of a task which came in from the right: who it is, the button
 * that stops it and all that it started, the way to its page, and what folds it.
 */
export function BotHead({
  side,
  detail,
  stopped,
  busy,
  onStop,
  onResume,
  onWhole,
  onFold,
}: {
  side: BotSide | null
  /** With which account it works, and how often it was woken. */
  detail: string
  stopped: boolean
  busy: boolean
  onStop: () => void
  onResume: () => void
  /** Its page, where its goals and all tasks stand beside the chat. */
  onWhole: () => void
  onFold: () => void
}) {
  const does = stopped ? 'Resume the bot' : 'Stop the bot'
  return (
    <header className={head.head}>
      <BotIcon words={side?.words ?? ''} />
      <h2 className={head.title} title={[BOT_NAME, detail].filter(Boolean).join('\n')}>
        {BOT_NAME}
      </h2>
      <span className={head.space} />
      <button
        type="button"
        className={head.button}
        aria-label={does}
        title={`${does}. ${stopped ? RESUMES : STOPS}.`}
        disabled={busy}
        onClick={stopped ? onResume : onStop}
      >
        <Icon src={stopped ? iconResume : iconPause} />
      </button>
      <button
        type="button"
        className={head.whole}
        data-shortcut="⇧⌘↩"
        title="The whole page for this chat, with its goals and all tasks beside it"
        onClick={onWhole}
      >
        <Icon src={iconExpand} size={14} colour="currentColor" />
        Open chat
      </button>
      <button
        type="button"
        className={head.button}
        aria-label={`Fold ${BOT_NAME}`}
        title={`Fold ${BOT_NAME} to its name`}
        onClick={onFold}
      >
        <Icon src={iconFold} />
      </button>
    </header>
  )
}

/**
 * Its name at the end of the Board once it is folded, as that of a folded column runs down. How it is and what waits for
 * the user there stands at it as in the sidebar.
 */
export function BotName({ side, onOpen }: { side: BotSide | null; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={styles.name}
      data-bot-name
      aria-label={`Open ${BOT_NAME}. ${side?.words ?? ''}`.trim()}
      title={[`Open ${BOT_NAME}`, side?.words].filter(Boolean).join('\n')}
      onClick={onOpen}
    >
      <BotIcon />
      <span className={styles.words}>{BOT_NAME}</span>
      {side && <BotSigns bot={side} />}
    </button>
  )
}
