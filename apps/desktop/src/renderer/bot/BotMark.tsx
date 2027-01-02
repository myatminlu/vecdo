import styles from './BotMark.module.css'
import { untilWord } from './plan.ts'

/**
 * A small Ember square: on a task or a whole project that Vecdo Bot leads, and before what it says. `until`: when it is
 * the user's again by itself.
 */
export function BotMark({
  led = false,
  until = null,
}: {
  led?: boolean | 'project'
  until?: number | null | undefined
}) {
  return led ? (
    <span
      className={styles.mark}
      role="img"
      aria-label="Led by Vecdo Bot"
      title={`Vecdo Bot leads this ${led === 'project' ? 'project' : 'task'}${until ? ` until ${untilWord(until)}` : ''}`}
    />
  ) : (
    <span className={styles.mark} aria-hidden />
  )
}
