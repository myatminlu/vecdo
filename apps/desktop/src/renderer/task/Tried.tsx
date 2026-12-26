import { type TriedInGuard, triedInWords } from '@vecdo/protocol'
import styles from './Tried.module.css'

/**
 * How a command ended in the guard before somebody is asked to let it run outside of it, as the engine saw it. What it
 * printed stands apart from that, as code: any program can print it, so it is no word of Vecdo.
 */
export function Tried({ tried }: { tried: TriedInGuard }) {
  const { words, printed } = triedInWords(tried)
  return (
    <div className={styles.tried}>
      <p>{words}</p>
      {printed && <code className={styles.printed}>{printed}</code>}
    </div>
  )
}
