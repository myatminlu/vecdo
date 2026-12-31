import type { Unproven } from '@vecdo/protocol'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useKeysBack } from '../composer/cursor.ts'
import dialog from '../parts/Confirm.module.css'
import { Button } from '../parts/parts.tsx'
import { takenOver } from './plan.ts'
import styles from './TookOver.module.css'

/**
 * Said once, after the first start with a key: what this app took over of what the user had allowed before, by what it
 * is, so that nothing counts that they do not know of.
 */
export function TookOver({ unproven, onClose }: { unproven: Unproven[]; onClose: () => void }) {
  useKeysBack()
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  const title = 'Vecdo now proves your answers with a key of this app'
  return createPortal(
    <div className={dialog.dim} data-dim>
      <div className={dialog.dialog} role="alertdialog" aria-modal aria-label={title}>
        <h2 className={dialog.title}>{title}</h2>
        <div className={dialog.text}>
          <p>It took over what you had allowed before:</p>
        </div>
        <div className={styles.groups}>
          {takenOver(unproven).map(({ kind, title: group, labels }) => (
            <section key={kind} className={styles.group} aria-label={group}>
              <p className={styles.groupTitle}>
                {group} <span className={styles.count}>{labels.length}</span>
              </p>
              <ul className={styles.labels}>
                {labels.map((label, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two things can have the same words, and the list never changes
                  <li key={index} className={styles.label}>
                    {label}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className={dialog.buttons}>
          <Button onClick={onClose} autoFocus>
            OK
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
