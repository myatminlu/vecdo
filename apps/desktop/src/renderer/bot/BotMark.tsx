import styles from './BotMark.module.css'

/** A small Ember square: on a task that Vecdo Bot leads, and before what it says. */
export function BotMark({ led = false }: { led?: boolean }) {
  return led ? (
    <span className={styles.mark} role="img" aria-label="Led by Vecdo Bot" title="Vecdo Bot leads this task" />
  ) : (
    <span className={styles.mark} aria-hidden />
  )
}

/** The same square as the icon of Vecdo Bot itself. */
export function BotIcon() {
  return (
    <span className={styles.icon} aria-hidden>
      <span className={styles.mark} />
    </span>
  )
}
