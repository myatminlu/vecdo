import { DOCS_ANSWERS, type DocsAnswer, type DocsOffer, docsQuestion } from '@vecdo/protocol'
import { useState } from 'react'
import iconDocs from '../assets/icon-docs-14.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './Docs.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What the user says to an offer. `asked`: the time of the offer that they saw. */
export type SaysOfDocs = (answer: DocsAnswer, asked: number) => Promise<void>

/** In the order in which they stand: the one that begins something last, as in every card. */
const ANSWERS = ['no', 'always', 'yes'] as const satisfies readonly DocsAnswer[]

/**
 * Under the last answer, once, where finished work changed something that a document of the project does not say yet:
 * whether its agent brings that up to date. One calm line and no card, because nothing waits for it.
 */
export function DocsLine({ offer, onAnswer }: { offer: DocsOffer; onAnswer: SaysOfDocs }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // It comes by itself when the work ends, where a moment ago something else could be pressed.
  const box = useMeant(String(offer.at))
  const says = (answer: DocsAnswer) => {
    setBusy(true)
    setProblem(null)
    // Once that went, the line is gone with the offer.
    onAnswer(answer, offer.at)
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false))
  }
  return (
    <section ref={box} className={styles.line} aria-label="The documents of the project" data-copy="skip">
      <span className={styles.icon}>
        <Icon src={iconDocs} size={14} />
      </span>
      <div className={styles.words}>
        <p className={styles.question} title={offer.files.join('\n')}>
          {docsQuestion(offer)}
        </p>
        {offer.what && <p className={styles.what}>{offer.what}</p>}
        {problem && (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        )}
      </div>
      <span className={styles.answers}>
        {ANSWERS.map((answer) => (
          <Button
            key={answer}
            look={answer === 'yes' ? 'secondary' : 'ghost'}
            disabled={busy}
            title={DOCS_ANSWERS[answer].means}
            onClick={() => says(answer)}
          >
            {DOCS_ANSWERS[answer].name}
          </Button>
        ))}
      </span>
    </section>
  )
}
