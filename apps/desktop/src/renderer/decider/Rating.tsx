import type { DeciderRun } from '@vecdo/protocol'
import { useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './Decider.module.css'

/** What the user says of an answer of the Decider. */
export type Rate = (run: DeciderRun, rating: 'up' | 'down', wanted: string | null, why: string | null) => Promise<void>

/**
 * 👍 / 👎 under an answer of the Decider, as the owner wanted: one tap, and with 👎 the answer the user wanted and, if
 * they like, why. It asks "would you choose this", not "did it work", so that luck does not count.
 */
export function Rating({ run, options, onRate }: { run: DeciderRun; options: string[]; onRate: Rate }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [own, setOwn] = useState('')
  const [why, setWhy] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const others = options.filter((option) => option !== run.answer)

  if (run.rating) {
    return (
      <p className={styles.rated}>
        {run.rating === 'up'
          ? 'You would choose this. It learns from that.'
          : run.wanted
            ? `You wanted: ${run.wanted}. It learns from that${run.status === 'decided' ? ', and the agent was told' : ''}.`
            : 'Not what you would choose. It learns from that.'}
      </p>
    )
  }
  const rate = (rating: 'up' | 'down', wanted: string | null) => {
    setProblem(null)
    onRate(run, rating, wanted, why.trim() || null).catch((error: unknown) =>
      setProblem(error instanceof Error ? error.message : String(error)),
    )
  }
  const wanted = (picked ?? own).trim()
  return (
    <div className={styles.rating} data-copy="skip">
      <div className={styles.thumbs}>
        <span className={styles.ask}>Would you choose this?</span>
        <button
          type="button"
          className={styles.thumb}
          aria-label="I would choose this"
          onClick={() => rate('up', null)}
        >
          👍
        </button>
        <button
          type="button"
          className={open ? styles.thumbOn : styles.thumb}
          aria-label="I would not choose this"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          👎
        </button>
      </div>
      {open && (
        <div className={styles.wanted}>
          <p className={styles.wantedTitle}>What would you choose?</p>
          {others.length > 0 && (
            <div className={styles.choices}>
              {others.map((option) => (
                <Button
                  key={option}
                  look={picked === option ? 'primary' : 'secondary'}
                  wrap
                  onClick={() => {
                    setPicked(picked === option ? null : option)
                    setOwn('')
                  }}
                >
                  {option}
                </Button>
              ))}
            </div>
          )}
          <input
            className={styles.input}
            placeholder={others.length > 0 ? 'Or in your own words' : 'In your own words'}
            aria-label="What you would choose, in your own words"
            value={own}
            onChange={(event) => {
              setOwn(event.target.value)
              setPicked(null)
            }}
          />
          <input
            className={styles.input}
            placeholder="Why (if you like)"
            aria-label="Why"
            value={why}
            onChange={(event) => setWhy(event.target.value)}
          />
          <div className={styles.send}>
            <Button look="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => rate('down', wanted || null)}>Send</Button>
          </div>
        </div>
      )}
      {problem && <p className={styles.problem}>{problem}</p>}
    </div>
  )
}
