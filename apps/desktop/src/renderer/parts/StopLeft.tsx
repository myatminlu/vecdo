import type { EngineClient } from '@vecdo/client'
import { type LeftProgram, leftWords } from '@vecdo/protocol'
import { useState } from 'react'
import styles from './StopLeft.module.css'
import { isSecondHalf } from './useMeant.ts'

/** Stops these by their ids, also where their data may be gone then (`data`). Fails with why one of them still runs. */
export type StopsLeft = (ids: string[], data: boolean) => Promise<void>

export const stopsLeft =
  (client: EngineClient): StopsLeft =>
  async (ids, data) => {
    const { programs } = await client.request('leftRunning.stop', { ids, ...(data ? { data } : {}) })
    const still = programs.filter(({ ended }) => !ended)
    if (still.length > 0) throw new Error(`This did not end: ${leftWords(still)}.`)
  }

/** What of these the user can stop: what still runs, and what the engine knows by an id. */
export const stoppable = (programs: readonly LeftProgram[]): LeftProgram[] =>
  programs.filter(({ ended, id }) => !ended && id !== undefined)

/**
 * "Stop" for what the work of a task left running, in the line of its chat and in the tab Computer, as the owner chose on
 * 2027-01-02. What may lose its data then asks for a second press, which says so, and never for the second click of a
 * double one. `programs`: what is there by the last look, which may still name what it stopped since, or something new.
 */
export function StopLeft({ programs, onStop }: { programs: readonly LeftProgram[]; onStop: StopsLeft }) {
  const [is, setIs] = useState<'there' | 'sure' | 'busy'>('there')
  /** What it stopped, by the ids. */
  const [stopped, setStopped] = useState<readonly string[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const there = programs.filter(({ id = '' }) => !stopped.includes(id))
  const isOver = there.length === 0
  const loses = there.some((one) => one.loses)
  const stop = () => {
    const ids = [...new Set(there.flatMap(({ id }) => id ?? []))]
    setIs('busy')
    setProblem(null)
    onStop(ids, loses)
      .then(() => setStopped((all) => [...all, ...ids]))
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))
      .finally(() => setIs('there'))
  }
  const named = leftWords(isOver ? programs : there)
  return (
    <>
      <button
        type="button"
        className={styles.press}
        data-sure={is === 'sure' || undefined}
        disabled={is === 'busy' || isOver}
        aria-label={is === 'sure' ? `Stop ${named}, its data may be gone then` : `Stop ${named}`}
        title={is === 'sure' ? 'What is only in it is gone once it stops' : `Stops ${named}`}
        onClick={(event) => {
          if (isSecondHalf(event)) return
          if (loses && is === 'there') setIs('sure')
          else stop()
        }}
      >
        {is === 'busy' ? 'Stopping…' : isOver ? 'Stopped' : is === 'sure' ? 'Stop, its data may go' : 'Stop'}
      </button>
      {problem && (
        <span role="alert" className={styles.problem}>
          {problem}
        </span>
      )}
    </>
  )
}
