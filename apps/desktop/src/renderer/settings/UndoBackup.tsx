import type { Backup } from '@vecdo/protocol'
import { useContext, useEffect, useRef, useState } from 'react'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { KeptBackups, shortCommand } from './kept.ts'
import { shortPath } from './plan.ts'
import own from './UndoBackup.module.css'

/**
 * Asks before what a backup kept is put back: what comes back and where, and what is in the way now, which Vecdo keeps
 * first, so that this Undo can be undone too. Only the user can say so.
 */
export function UndoBackup({ backup, onClose }: { backup: Backup; onClose: () => void }) {
  const here = useContext(KeptBackups)
  /** What is in the way, `null` while the engine looks. */
  const [lines, setLines] = useState<string[] | null>(null)
  const { id } = backup
  // Asked once when the dialog opens, also while what is around it is drawn again.
  const look = useRef(here?.inTheWay)
  useEffect(() => {
    let over = false
    // Not knowing what is in the way stops nothing: the engine keeps it first whatever this says.
    look.current?.(id).then(
      (found) => !over && setLines(found),
      () => !over && setLines([]),
    )
    return () => {
      over = true
    }
  }, [id])
  if (!here) return null
  return (
    <Confirm
      title={`Put ${lowerFirst(backup.what)} back?`}
      action="Put back"
      look="primary"
      onConfirm={() => here.undo(id)}
      onClose={onClose}
    >
      <p>
        {backup.detail ? `${backup.detail}. ` : ''}
        {backup.kind === 'database' ? (
          'All of it is again'
        ) : (
          <>
            It comes back to <span className={own.where}>{shortPath(backup.where, bridge?.home ?? null)}</span>,
          </>
        )}{' '}
        as it was before <span className={own.where}>{shortCommand(backup.command, bridge?.home ?? null)}</span>.
        {backup.kind === 'database' &&
          ' What was written into it since then is not in it, and what is connected to it has to connect again.'}
      </p>
      {lines === null && <p>Looking at what is there now…</p>}
      {lines !== null && lines.length > 0 && (
        <>
          <ul className={own.lines}>
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>Vecdo keeps that first, for 7 days, so that you can undo this Undo too.</p>
        </>
      )}
    </Confirm>
  )
}

const lowerFirst = (words: string) =>
  /^[A-Z][a-z ]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words
