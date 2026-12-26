import { doneWords } from '@vecdo/protocol'
import { useContext, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconShield from '../assets/icon-shield.svg'
import { DoneRow } from '../decisions/DoneRow.tsx'
import type { DoneStep } from '../decisions/done.ts'
import { Icon } from '../parts/parts.tsx'
import { PermissionHere } from '../permission/FullPermission.tsx'
import styles from './DoneLine.module.css'

/**
 * At the end of a turn with full permission, as the owner asked on 2026-12-25: all that the agent did without asking,
 * folded to one line, each with its whole command. The log of the task has the same, and that of every turn before.
 */
export function DoneLine({
  steps,
  folder,
  chatId,
}: {
  steps: readonly DoneStep[]
  /** The folder of the task, without which the commands are shown. */
  folder: string | null
  chatId: string
}) {
  const [open, setOpen] = useState(false)
  const block = useRef<HTMLDivElement>(null)
  const here = useContext(PermissionHere)
  return (
    <div ref={block} className={styles.block} data-copy="skip">
      <button
        type="button"
        className={styles.head}
        aria-expanded={open}
        onClick={() => {
          flushSync(() => setOpen(!open))
          // It stands at the end of a turn, so what opens is mostly under the edge of the chat.
          if (!open) block.current?.scrollIntoView?.({ block: 'nearest' })
        }}
      >
        <Icon src={iconShield} size={14} />
        <span className={styles.words}>{doneWords(steps.length)}</span>
        <span className={open ? styles.chevronOpen : styles.chevron}>
          <Icon src={iconChevronRight} size={12} />
        </span>
      </button>
      {open && (
        <div className={styles.list}>
          <div className={styles.steps}>
            {steps.map((step) => (
              <DoneRow key={step.id} step={step} folder={folder} />
            ))}
          </div>
          {here && (
            <p className={styles.why}>
              <button type="button" className={styles.link} onClick={() => here.openLog(chatId || null)}>
                The whole log of this task
              </button>
              {' · '}
              <button type="button" className={styles.link} onClick={here.openSettings}>
                When to ask
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  )
}
