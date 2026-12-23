import { Segmented } from '../parts/parts.tsx'
import styles from './HandOver.module.css'
import { firstChoice, type HowLong, howLongs, untilOf } from './hand-overs.ts'
import { untilWord } from './plan.ts'

/** "How long" where the user hands something over: the choices, and under them what the chosen one means. */
export function HowLongPick({
  value,
  now,
  asked = null,
  onChange,
}: {
  /** `null`: nothing is chosen yet. */
  value: HowLong | null
  now: number
  /** The time that the user named to the bot, which is a choice of its own as long as it can be. */
  asked?: number | null
  onChange: (value: HowLong) => void
}) {
  const until = value && untilOf(value, now, asked)
  const means =
    until === null
      ? 'It has no end. Every seven days the chat of the bot says that it is still handed over.'
      : `Until ${untilWord(until, now)}. Then it is yours again by itself.`
  return (
    <div className={styles.howLong}>
      <Segmented wraps choices={howLongs(now, asked)} value={value} label="How long" onChange={onChange} />
      <p className={styles.means} aria-live="polite">
        {value ? means : firstChoice(asked, now).why}
      </p>
    </div>
  )
}
