import type { PassedOn } from '@vecdo/protocol'
import { QuoteLine } from '../parts/QuoteLine.tsx'
import styles from './PassedWords.module.css'

/**
 * What the user wrote in the chat of Vecdo Bot, under the message with which that passed it on to this task, as the
 * owner asked on 2026-12-29: their own words, as the engine read them there itself, count here as if they had written
 * them here, so they see which these are. A click shows them where they stand.
 */
export function PassedWords({
  passes,
  onOpen,
}: {
  passes: readonly PassedOn[]
  onOpen?: ((passed: PassedOn) => void) | undefined
}) {
  return (
    <div className={styles.passed}>
      <span className={styles.what} data-copy="skip">
        What you wrote to Vecdo Bot counts here as if you had written it here.
      </span>
      {passes.map((one) => (
        <QuoteLine key={one.seq} quote={{ ...one, who: 'user' }} onOpen={onOpen && (() => onOpen(one))} />
      ))}
    </div>
  )
}
