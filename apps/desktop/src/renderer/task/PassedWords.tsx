import { type PassedOn, saidInQuotes } from '@vecdo/protocol'
import iconPassed from '../assets/icon-reply-12.svg'
import { Icon } from '../parts/parts.tsx'
import { QuoteLine } from '../parts/QuoteLine.tsx'
import styles from './PassedWords.module.css'

/** What that they stand here means, for whoever rests on the mark before them and for a screen reader. */
export const COUNTS_HERE =
  'Vecdo Bot passed this on. For seven days it counts here as if you had written it here, unless you say no or press Stop.'

/**
 * What the user wrote in the chat of Vecdo Bot, under the message with which that passed it on to this task, as the
 * owner asked on 2026-12-29: their own words, as the engine read them there itself, count here as if they had written
 * them here, so they see which these are, and the question of an agent that they answered beside them, never as theirs. A
 * click shows them where they stand.
 */
export function PassedWords({
  passes,
  onOpen,
}: {
  passes: readonly PassedOn[]
  onOpen?: ((passed: PassedOn) => void) | undefined
}) {
  const mark = (
    <span className={styles.mark} role="img" aria-label={COUNTS_HERE} title={COUNTS_HERE}>
      <Icon src={iconPassed} size={12} colour="currentColor" />
    </span>
  )
  return (
    <div className={styles.passed}>
      {passes.map((one) => (
        <QuoteLine
          key={one.seq}
          quote={{ ...one, who: 'user', text: one.to ? saidInQuotes({ words: one.text, wordsTo: one.to }) : one.text }}
          who="You, to Vecdo Bot"
          mark={mark}
          onOpen={onOpen && (() => onOpen(one))}
        />
      ))}
    </div>
  )
}
