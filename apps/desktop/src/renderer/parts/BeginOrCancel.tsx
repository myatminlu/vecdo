import { useState } from 'react'
import styles from './parts.module.css'
import { Button } from './parts.tsx'
import { useMeant } from './useMeant.ts'

/**
 * Begins something that takes minutes, like an installation, and ends it in the same place while it runs, so that the
 * keys stay on it. A press counts only for what stood there when it began: the second one of a double click neither
 * cancels what the first one began nor begins it again. It says "Cancelling…" until that has ended, because only then
 * the next one can begin.
 */
export function BeginOrCancel({
  runs,
  begin,
  title,
  disabled = false,
  onBegin,
  onCancel,
}: {
  runs: boolean
  /** What it says while nothing runs, like "Install". */
  begin: string
  title?: string | undefined
  /** It cannot begin now. */
  disabled?: boolean
  onBegin: () => void
  /** Answers once it has ended, or could not be. */
  onCancel: () => Promise<void>
}) {
  const [ending, setEnding] = useState(false)
  const meant = useMeant(String(runs))
  const cancel = () => {
    if (ending) return
    setEnding(true)
    void onCancel().finally(() => setEnding(false))
  }
  return (
    <span ref={meant} className={styles.held}>
      <Button
        look="secondary"
        title={title}
        disabled={disabled && !runs}
        // Not `disabled`, which would take the keys away from it.
        aria-disabled={runs && ending ? true : undefined}
        onClick={runs ? cancel : onBegin}
      >
        {!runs ? begin : ending ? 'Cancelling…' : 'Cancel'}
      </Button>
    </span>
  )
}
