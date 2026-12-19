import type { DeciderRun } from '@vecdo/protocol'
import styles from './Decider.module.css'
import { adviceOfRun, type DeciderAdviceInfo, sureOf } from './plan.ts'
import { type Rate, Rating } from './Rating.tsx'

const sentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

/** What the user may choose instead of an answer of the Decider: the options the agent offered. */
const optionsOf = (run: DeciderRun) =>
  run.trace?.options.filter(({ from }) => from === 'agent').map(({ label }) => label) ?? []

/** In the chat, where the Decider answered a question in the place of the user: what, why, and 👍 / 👎. */
export function DeciderAnswer({ run, question, onRate }: { run: DeciderRun; question: string; onRate: Rate }) {
  const sure = sureOf(run.confidence)
  return (
    <section className={styles.card} aria-label={`The Decider answered: ${question}`}>
      <div className={styles.top}>
        <span className={styles.mark}>◆ The Decider answered</span>
        {sure && <span className={styles.badge}>{sure}</span>}
        {run.council && <span className={styles.badge}>Questioned by its council</span>}
      </div>
      <p className={styles.question}>{question}</p>
      <p className={styles.answer}>{run.answer}</p>
      {run.reason && <p className={styles.reason}>{run.reason}</p>}
      <Rating run={run} options={optionsOf(run)} onRate={onRate} />
    </section>
  )
}

/** Under a message that the Decider wrote in the place of the user: what it left to them, and 👍 / 👎. */
export function DeciderMessage({ run, onRate }: { run: DeciderRun; onRate: Rate }) {
  const left = run.items?.filter(({ leftToUser }) => leftToUser !== null) ?? []
  return (
    <div className={styles.under}>
      {left.length > 0 && (
        <p className={styles.reason}>Left to you: {left.map(({ ask }) => ask.replace(/[?\s]+$/, '')).join(', ')}.</p>
      )}
      <Rating run={run} options={[]} onRate={onRate} />
    </div>
  )
}

/** In a question that waits, turned on: that the Decider thinks about it, or its advice when it leaves it to the user. */
export function DeciderAdvice({ run }: { run: DeciderRun | DeciderAdviceInfo }) {
  const info = 'mode' in run ? adviceOfRun(run) : run
  if (!info) return null
  if (info.status === 'thinking') return <p className={styles.thinking}>◆ The Decider thinks about it…</p>
  if (info.answer === null && !info.reason && !info.leftToUser) return null
  const sure = sureOf(info.confidence)
  return (
    <div className={styles.advice}>
      <div className={styles.adviceTop}>
        <p className={styles.adviceTitle}>
          {info.answer !== null ? `◆ The Decider would answer: ${info.answer}` : '◆ Left to you by the Decider'}
        </p>
        {sure && <span className={styles.badge}>{sure}</span>}
        {info.council && <span className={styles.badge}>Council</span>}
      </div>
      {info.leftToUser && <p className={styles.left}>Why it is yours: {sentence(info.leftToUser)}</p>}
      {info.reason && <p className={styles.reason}>{info.reason}</p>}
    </div>
  )
}
