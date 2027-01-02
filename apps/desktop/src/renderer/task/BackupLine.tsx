import { useContext, useState } from 'react'
import iconRestore from '../assets/icon-restore.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { canUndo, KeptBackups, restOf } from '../settings/kept.ts'
import { UndoBackup } from '../settings/UndoBackup.tsx'
import styles from './PreferenceLine.module.css'

/**
 * Where a command took something away that Vecdo kept first: what it was, how big and until when, with Undo while it
 * is kept. `asked`: the user allowed the command; else nobody was asked, because it was kept first. `kind`: a database
 * of this computer or an env file, like `.env`, about which nobody would have been asked without it either.
 */
export function BackupLine({
  id,
  what,
  detail,
  bytes,
  expiresAt,
  asked,
  kind,
}: {
  id: string
  what: string
  detail: string
  bytes: number
  expiresAt: number
  asked: boolean
  kind?: 'database' | 'env' | undefined
}) {
  const here = useContext(KeptBackups)
  const [undoing, setUndoing] = useState(false)
  const now = here?.list?.find((one) => one.id === id)
  /** Removed by the user, or older than it is kept. */
  const gone = here?.list != null && !now
  const back = now?.status === 'undone'
  const kept = now ? canUndo(now, Date.now()) : false
  const before = back
    ? 'Put back: '
    : gone
      ? 'No longer kept: '
      : kind === 'database'
        ? 'Kept first: '
        : kind === 'env'
          ? 'Changed, and kept as it was: '
          : asked
            ? 'Kept before it went: '
            : 'Not asked, because Vecdo kept it first: '
  const after = back || gone ? (detail ? ` · ${detail}` : '') : restOf(now ?? { detail, bytes, expiresAt })
  return (
    <div className={styles.line}>
      <span className={styles.icon}>
        <Icon src={iconRestore} size={14} />
      </span>
      <span className={styles.words}>
        {before}
        <b className={styles.what}>{what}</b>
        {after}
      </span>
      {here && now && (
        <span className={styles.buttons} data-copy="skip">
          {kept && (
            <Button look="ghost" onClick={() => setUndoing(true)}>
              Undo
            </Button>
          )}
          <Button look="ghost" onClick={here.open}>
            See all
          </Button>
        </span>
      )}
      {undoing && now && <UndoBackup backup={now} onClose={() => setUndoing(false)} />}
    </div>
  )
}
