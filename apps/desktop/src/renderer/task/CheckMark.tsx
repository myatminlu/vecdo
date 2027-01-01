import iconCut from '../assets/icon-dash-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import iconSkipped from '../assets/icon-skipped-12.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './CheckMark.module.css'
import { type CheckStep, checkWords } from './transcript.ts'

/**
 * How a check is, by an icon and its colour instead of words, as the owner wants it since 2026-12-30: each state has a
 * shape of its own too, for who does not tell the colours apart. A screen reader says it in words, which the row around
 * it has for the mouse (`checkWords`).
 */
export function CheckMark({ check, className = '' }: { check: CheckStep; className?: string | undefined }) {
  const { ok, waits, needs, unfinished } = check
  return (
    <span className={`${styles.mark} ${className}`} role="img" aria-label={checkWords(check)}>
      {ok === null && unfinished ? (
        <Icon src={iconCut} size={12} colour="var(--text-quiet)" />
      ) : ok === null ? (
        <span className={waits ? styles.waits : styles.runs} />
      ) : ok ? (
        <Icon src={iconDone} size={12} colour="var(--status-done)" />
      ) : needs ? (
        <Icon src={iconSkipped} size={12} colour="var(--status-waiting)" />
      ) : (
        <Icon src={iconProblem} size={12} colour="var(--status-danger)" />
      )}
    </span>
  )
}
