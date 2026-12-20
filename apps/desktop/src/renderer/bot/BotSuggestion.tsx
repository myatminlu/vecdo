import type { Decision } from '@vecdo/protocol'
import { BotMark } from './BotMark.tsx'
import styles from './BotSuggestion.module.css'

/**
 * In a question of a task that Vecdo Bot leads: what the bot would answer, and why, in its words. It answers nothing:
 * nothing is picked by it, and the question waits for the user.
 */
export function BotSuggestion({ suggestion }: { suggestion: NonNullable<Decision['suggestion']> }) {
  return (
    <div className={styles.suggestion} data-bot="suggestion">
      <p className={styles.title}>
        <BotMark />
        <span className={styles.words}>
          Vecdo Bot suggests: <b className={styles.answer}>{suggestion.answer}</b>
        </span>
      </p>
      {suggestion.why && <p className={styles.why}>{suggestion.why}</p>}
    </div>
  )
}

/** On the choice that it would take. */
export function BotTag() {
  return (
    <span className={styles.tag} data-copy="skip">
      <BotMark />
      Vecdo Bot
    </span>
  )
}
