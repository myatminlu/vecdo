import { BACKUP_DAYS, type Backup } from '@vecdo/protocol'
import { useState } from 'react'
import iconRestore from '../assets/icon-restore.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import own from './KeptForUndo.module.css'
import { canUndo, dayOf, keptBytes, putBackOn, shortCommand } from './kept.ts'
import { shortPath } from './plan.ts'
import { SettingsHeading, SettingsList } from './rows.tsx'
import { formatBytes } from './storage.ts'
import { UndoBackup } from './UndoBackup.tsx'

/**
 * What Vecdo kept before commands took it away, as the owner decided on 2026-12-19: each with what, where, how big and
 * until when, with Undo, which only the user has, and Remove, which frees its room for good.
 */
export function KeptForUndo({
  state,
  titleOf,
  measured,
  busy,
  onFreed,
}: {
  state: EngineState
  /** The title of a task. */
  titleOf: (workspaceId: string) => string
  /** What the folder of the backups takes on the disk, as the page measured it, so that it says one size. */
  measured: number | undefined
  /** Something else of the page works now. */
  busy: boolean
  /** Backups were removed, with the bytes that are free again. */
  onFreed: (freed: number) => void
}) {
  const { client } = state
  const data = useEngineData(state)
  const [undoing, setUndoing] = useState<Backup | null>(null)
  /** The backup to remove, or all of them. */
  const [removing, setRemoving] = useState<Backup | 'all' | null>(null)
  const list = data.backups ?? []
  const now = Date.now()
  const total = keptBytes(list)
  const detailOf = (backup: Backup) =>
    [
      data.projects.find(({ id }) => id === backup.projectId)?.name,
      backup.workspaceId ? titleOf(backup.workspaceId) : undefined,
      shortCommand(backup.command, bridge?.home ?? null),
      backup.detail,
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <>
      <SettingsHeading
        title="Kept for Undo"
        note={`${formatBytes(list.length > 0 ? (measured ?? total) : 0)} · what commands deleted or changed, for ${BACKUP_DAYS} days`}
        action={
          list.length > 0 ? (
            <Button look="ghost" disabled={busy} onClick={() => setRemoving('all')}>
              Remove all
            </Button>
          ) : undefined
        }
      />
      <SettingsList label="Kept for Undo">
        {list.length === 0 && (
          <p className={own.empty}>
            Nothing is kept now. Before a command that you allowed, or that runs with full permission, deletes files or
            git history, and before one changes the tables of a database on this computer or deletes from it, Vecdo
            keeps them here for {BACKUP_DAYS} days.
          </p>
        )}
        {list.map((backup) => {
          const back = backup.status === 'undone'
          return (
            <div key={backup.id} className={own.row} title={shortPath(backup.where, bridge?.home ?? null)}>
              <span className={own.icon}>
                <Icon src={iconRestore} />
              </span>
              <span className={own.text}>
                <span className={own.name}>{backup.what}</span>
                <span className={own.detail}>{detailOf(backup)}</span>
              </span>
              <span className={own.when}>
                {back
                  ? `Put back ${putBackOn(backup.undoneAt ?? now, now)}`
                  : `${formatBytes(backup.bytes)} · until ${dayOf(backup.expiresAt)}`}
              </span>
              {canUndo(backup, now) && (
                <Button look="secondary" disabled={busy} onClick={() => setUndoing(backup)}>
                  Undo
                </Button>
              )}
              <Button look="ghost" disabled={busy} onClick={() => setRemoving(backup)}>
                Remove
              </Button>
            </div>
          )
        })}
      </SettingsList>
      {undoing && <UndoBackup backup={undoing} onClose={() => setUndoing(null)} />}
      {removing && (
        <Confirm
          title={removing === 'all' ? 'Remove all that is kept?' : `Remove what is kept of ${removing.what}?`}
          action="Remove"
          onConfirm={() =>
            client
              .request('backup.remove', removing === 'all' ? {} : { id: removing.id })
              .then(({ freed }) => onFreed(freed))
          }
          onClose={() => setRemoving(null)}
        >
          <p>
            {removing === 'all'
              ? `${formatBytes(total)} are free again. Nothing of it can be put back after this.`
              : removing.status === 'undone'
                ? 'It was put back already. Only its line here goes.'
                : `${formatBytes(removing.bytes)} are free again. It cannot be put back after this.`}
          </p>
        </Confirm>
      )}
    </>
  )
}
