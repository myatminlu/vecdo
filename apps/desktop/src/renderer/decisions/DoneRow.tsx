import { useContext, useState } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { canUndo, KeptBackups } from '../settings/kept.ts'
import { UndoBackup } from '../settings/UndoBackup.tsx'
import { BackupLine } from '../task/BackupLine.tsx'
import { timeOfDay } from '../task/transcript.ts'
import styles from './DoneRow.module.css'
import { type DoneStep, doneCommand, doneFacts, doneTitle } from './done.ts'

/**
 * One step that an agent did without asking: what it was and the first line of its command. It opens to the whole
 * command, why nobody was asked, and what Vecdo kept first, with Undo while it is kept. In the log and at the end of a
 * turn in the chat.
 */
export function DoneRow({
  step,
  folder,
  at = null,
  task = null,
}: {
  step: DoneStep
  /** The folder of the task, without which its command shows. */
  folder: string | null
  /** When, in a log over days. */
  at?: number | null
  /** Whose it is, in a log over several tasks, and how to open it. */
  task?: { name: string; onOpen: (() => void) | null } | null
}) {
  const [open, setOpen] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const backup = useContext(KeptBackups)?.list?.find(({ id }) => id === step.backupId) ?? null
  const command = doneCommand(step.detail, folder)
  return (
    <div className={styles.step}>
      <div className={styles.head}>
        <button type="button" className={styles.opens} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={open ? styles.chevronOpen : styles.chevron}>
            <Icon src={iconChevronRight} size={12} />
          </span>
          <span className={styles.lines}>
            <span className={styles.top}>
              <span className={styles.title}>{doneTitle(step.title)}</span>
              {task && <span className={styles.task}>{task.name}</span>}
            </span>
            {command && !open && <span className={styles.first}>{command.first}</span>}
          </span>
          {at !== null && <span className={styles.time}>{timeOfDay(at)}</span>}
        </button>
        {backup && canUndo(backup, Date.now()) && (
          <Button look="ghost" onClick={() => setUndoing(true)}>
            Undo
          </Button>
        )}
      </div>
      {open && (
        <div className={styles.more}>
          {command && <pre className={styles.whole}>{command.whole}</pre>}
          <p className={styles.facts}>
            {doneFacts(step)}
            {task?.onOpen && (
              <>
                {' · '}
                <button type="button" className={styles.link} onClick={task.onOpen}>
                  Open the task
                </button>
              </>
            )}
          </p>
          {backup && (
            <BackupLine
              id={backup.id}
              what={backup.what}
              detail={backup.detail}
              bytes={backup.bytes}
              expiresAt={backup.expiresAt}
              asked={false}
            />
          )}
        </div>
      )}
      {undoing && backup && <UndoBackup backup={backup} onClose={() => setUndoing(false)} />}
    </div>
  )
}
