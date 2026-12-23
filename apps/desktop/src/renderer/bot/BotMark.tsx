import styles from './BotMark.module.css'

/** A small Ember square: on a task that Vecdo Bot leads, and before what it says. */
export function BotMark({ led = false }: { led?: boolean }) {
  return led ? (
    <span className={styles.mark} role="img" aria-label="Led by Vecdo Bot" title="Vecdo Bot leads this task" />
  ) : (
    <span className={styles.mark} aria-hidden />
  )
}
