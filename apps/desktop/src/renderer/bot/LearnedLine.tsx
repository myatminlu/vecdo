import type { ChatEvent, LearnedRule } from '@vecdo/protocol'
import { useContext, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './LearnedLine.module.css'
import { LearnedRules, offerRows, offerTitle } from './learned.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** One request at a time, with what went wrong. Repeated, it changes nothing: the engine knows the rule by its id. */
export function useSaying() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const say = (does: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    does()
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false))
  }
  return { busy, problem, say }
}

type Said = Extract<ChatEvent['event'], { type: 'learned' }>

/**
 * In the chat of Vecdo Bot: what it may do by itself from now on, with Undo, what it did so, and what it asks to be
 * handed over. The words are those of the engine, and the buttons follow how the rule stands now.
 */
export function LearnedLine({
  did,
  text,
  rules,
  last,
}: Pick<Said, 'did' | 'text' | 'rules'> & {
  /** Those of its rules that no later line is about. */
  last: readonly string[]
}) {
  const here = useContext(LearnedRules)
  const now = rules.flatMap((id) => here?.rules?.find((rule) => rule.id === id) ?? [])
  const waiting = now.filter(({ status }) => status === 'offered')
  const offered = waiting.filter(({ id }) => last.includes(id))
  if (did === 'offered') {
    const [offer] = offered
    if (offer) return <HandOver rule={offer} />
    const [rule] = now
    if (waiting.length > 0) return <Line text={text} state="Asked again below." />
    // Handed over: the line that says so follows, with all of these words.
    if (rule?.status === 'active') return null
    const became = rule ? 'You keep being asked.' : 'Not offered any more.'
    return <Line text={text} state={here?.rules ? became : null} />
  }
  if (did === 'week')
    return (
      <>
        <Line text={text} state={here?.rules && waiting.length === 0 ? 'Nothing of it waits any more.' : null} />
        {offered.map((rule) => (
          <HandOver key={rule.id} rule={rule} />
        ))}
      </>
    )
  const [active] = now.filter(({ status }) => status === 'active')
  if (did === 'ended' || !here?.rules) return <Line text={text} state={null} />
  // Taking it back does not undo what ran, so only what can be undone says Undo.
  const label = did === 'widened' ? 'Undo' : 'Take back'
  const state = active || did === 'used' ? null : 'Not any more: you are asked again.'
  return <Line text={text} state={state} back={active} label={label} />
}

function Line({
  text,
  state,
  back,
  label,
}: {
  text: string
  state: string | null
  back?: LearnedRule | undefined
  label?: string
}) {
  return (
    <div className={styles.line}>
      <span className={styles.chip}>learned</span>
      <span className={styles.words}>
        {text}
        {state && <span className={styles.state}> {state}</span>}
      </span>
      {back && <TakeBack rule={back} label={label} />}
    </div>
  )
}

/** Vecdo Bot asks again before it does this. What it did until then stays as it is. */
export function TakeBack({
  rule,
  label = 'Take back',
  look = 'ghost',
}: {
  rule: Pick<LearnedRule, 'id'>
  label?: string | undefined
  look?: 'ghost' | 'secondary'
}) {
  const here = useContext(LearnedRules)
  const { busy, problem, say } = useSaying()
  if (!here) return null
  return (
    <span className={styles.back} data-copy="skip">
      <Button
        look={look}
        disabled={busy}
        title={problem ?? 'Vecdo Bot asks you again before it does this. What it did until then is not undone.'}
        onClick={() => say(() => here.takeBack(rule.id))}
      >
        {problem ? 'Try again' : label}
      </Button>
    </span>
  )
}

/** What the user allowed often enough and no backup undoes: they are asked once whether the bot may do it by itself. */
function HandOver({ rule }: { rule: LearnedRule }) {
  const here = useContext(LearnedRules)
  const { busy, problem, say } = useSaying()
  if (!here) return null
  const title = offerTitle(rule)
  return (
    <section className={styles.card} aria-label={title}>
      <span className={styles.asks}>Hand over?</span>
      <p className={styles.title}>{title}</p>
      <dl className={styles.rows}>
        {offerRows(rule, here.projectName).map(({ name, text, code }) => (
          <div key={name} className={styles.row}>
            <dt className={styles.name}>{name}</dt>
            <dd className={styles.text}>
              {code !== undefined && (
                <>
                  <code className={styles.code}>{code}</code>,{' '}
                </>
              )}
              {text}
            </dd>
          </div>
        ))}
      </dl>
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.foot} data-copy="skip">
        <Button look="ghost" disabled={busy} onClick={() => say(() => here.takeBack(rule.id))}>
          Keep asking me
        </Button>
        <Button disabled={busy} onClick={() => say(() => here.handOver(rule))}>
          Hand over
        </Button>
      </div>
    </section>
  )
}
