import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useDraft } from '../composer/drafts.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { IdeaEditor } from './IdeaEditor.tsx'
import styles from './Ideas.module.css'
import { NEW_IDEA } from './plan.ts'

/** Keeps an idea from anywhere, over what the window shows. What is written stays when it is closed. */
export function IdeaCapture({
  state,
  data,
  project,
  onKept,
  onClose,
}: {
  state: EngineState
  data: EngineData
  project: string | null
  onKept: () => void
  onClose: () => void
}) {
  const [text, setText] = useDraft(NEW_IDEA)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  return createPortal(
    <div className={styles.dim} data-dim>
      <div className={styles.dialog} role="dialog" aria-modal aria-label="Keep an idea">
        <h2 className={styles.dialogTitle}>Keep an idea</h2>
        <IdeaEditor
          {...{ state, data, text, project }}
          idea={null}
          onText={setText}
          focus
          onKept={() => {
            onKept()
            onClose()
          }}
          onCancel={onClose}
        />
      </div>
    </div>,
    document.body,
  )
}
