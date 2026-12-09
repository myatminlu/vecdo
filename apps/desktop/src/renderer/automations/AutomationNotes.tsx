import type { EngineClient } from '@vecdo/client'
import type { Automation } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './AutomationEditor.module.css'
import { decidedLines } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The notes of an automation, as the owner decided on 2026-12-09 (5A): what its runs keep for each other, like what they
 * looked at last, which the user can change, and what the user answered in its runs, which Vecdo writes. They are read
 * again after each run.
 */
export function AutomationNotes({ client, automation }: { client: EngineClient; automation: Automation }) {
  const [kept, setKept] = useState<{ notes: string; decided: string } | null>(null)
  const [edited, setEdited] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { id } = automation
  const lastRun = automation.lastRun ? `${automation.lastRun.id}:${automation.lastRun.status}` : ''

  // biome-ignore lint/correctness/useExhaustiveDependencies: `lastRun` is what makes them be read again
  useEffect(() => {
    let gone = false
    client.request('automation.notes', { id }).then(
      (notes) => !gone && setKept(notes),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, id, lastRun])

  const save = async () => {
    if (edited === null || saving) return
    setSaving(true)
    try {
      setKept(await client.request('automation.writeNotes', { id, text: edited }))
      setEdited(null)
      setProblem(null)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSaving(false)
    }
  }

  const decided = kept ? decidedLines(kept.decided) : []
  return (
    <div className={styles.field}>
      <span className={styles.label}>Notes</span>
      <textarea
        className={styles.notes}
        aria-label={`Notes of ${automation.name}`}
        value={edited ?? kept?.notes ?? ''}
        placeholder="What its runs found and wait for. They read it first and add to it, and you can change it."
        onChange={(event) => setEdited(event.target.value)}
      />
      <span className={styles.hint}>
        Each run reads these first, so that it does not do or report the same again, and adds what the next one should
        know.
      </span>
      {edited !== null && edited !== kept?.notes && (
        <div className={styles.notesActions}>
          <Button look="ghost" onClick={() => setEdited(null)}>
            Discard
          </Button>
          <Button look="secondary" disabled={saving} onClick={() => void save()}>
            Save notes
          </Button>
        </div>
      )}
      {decided.length > 0 && (
        <>
          <span className={styles.hint}>What you decided in its runs, which they follow:</span>
          <ul className={styles.decided}>
            {decided.map((line) => (
              <li key={line} className={styles.decidedLine}>
                {line}
              </li>
            ))}
          </ul>
        </>
      )}
      {problem && <p className={styles.problem}>{problem}</p>}
    </div>
  )
}
