import type { Decision } from '@vecdo/protocol'
import { useContext } from 'react'
import styles from './BotAnswer.module.css'
import { BotMark } from './BotMark.tsx'
import { TakeBack } from './LearnedLine.tsx'
import { LEARNED_FROM_YOU, LearnedRules } from './learned.ts'
import { answeredWords, BY_THE_BOT, botSaid, checkWords } from './plan.ts'

/**
 * In a question that waits: that Vecdo Bot or the Decider looks at it first, or what the bot prepared for the user and why
 * it is theirs. The buttons of the card are those of every question: only the user answers it now.
 */
export function BotSays({ decision }: { decision: Pick<Decision, 'status' | 'deciding' | 'bot' | 'suggestion'> }) {
  const said = botSaid(decision)
  if (!said) return null
  return (
    <div className={styles.said} data-bot={said.byBot ? decision.bot?.did : undefined}>
      <p className={styles.title}>
        {said.byBot && <BotMark />}
        {said.title}
      </p>
      {said.rows.length > 0 && (
        <dl className={styles.rows}>
          {said.rows.map(({ name, text }) => (
            <div key={name} className={styles.row}>
              <dt className={styles.name}>{name}</dt>
              <dd className={styles.text}>{text}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/**
 * In the chat, where Vecdo Bot answered in the place of the user: what, and why. It looks like no message of the user,
 * because it is none. `decision`: with why it did, once the window has it.
 */
export function BotAnswered({
  question,
  answer,
  decision,
}: {
  question: string
  answer: string
  decision: Decision | null
}) {
  const here = useContext(LearnedRules)
  const check = checkWords(decision?.bot?.check ?? null)
  const learned = decision?.bot?.learned ?? null
  const rule = here?.rules?.find(({ id, status }) => id === learned && status === 'active')
  return (
    <section className={styles.answered} aria-label={`${BY_THE_BOT}: ${question}`}>
      <div className={styles.by}>
        <BotMark />
        {BY_THE_BOT}
        {learned && ` · ${LEARNED_FROM_YOU}`}
        {rule && <TakeBack rule={rule} />}
      </div>
      {question && <p className={styles.question}>{question}</p>}
      <p className={styles.answer}>{answeredWords(answer)}</p>
      {decision?.bot?.why && <p className={styles.why}>{decision.bot.why}</p>}
      {check && <p className={styles.check}>{check}</p>}
    </section>
  )
}
