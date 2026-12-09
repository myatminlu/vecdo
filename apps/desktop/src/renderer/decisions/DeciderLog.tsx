import type { DeciderMerge, DeciderRun, Decision } from '@vecdo/protocol'
import { useState } from 'react'
import { MERGE_STEP_NAMES, outcomeOf, stepText, sureOf, titleOf, weekLine, whoOf } from '../decider/plan.ts'
import { type Rate, Rating } from '../decider/Rating.tsx'
import { timeOfDay } from '../task/transcript.ts'
import styles from './DecisionsPage.module.css'
import { dayLabel } from './plan.ts'

const mark = (checked: boolean | null) => (checked === true ? '✓' : checked === false ? '✗' : '?')

/**
 * Decision Box / Decider: everything it thought, the newest first, by day. A row opens why: in plain words first, and
 * the whole deliberation under it, for who wants to check it.
 */
export function DeciderLog({ runs, decisions, onRate }: { runs: DeciderRun[]; decisions: Decision[]; onRate: Rate }) {
  const [open, setOpen] = useState<string | null>(null)
  const shown = runs.filter(({ status }) => status !== 'skipped').toSorted((a, b) => b.createdAt - a.createdAt)
  if (shown.length === 0)
    return (
      <p className={styles.empty}>
        The Decider has not thought about anything yet. What it thinks and decides comes here.
      </p>
    )
  const days = new Map<string, DeciderRun[]>()
  for (const run of shown) days.set(dayLabel(run.createdAt), [...(days.get(dayLabel(run.createdAt)) ?? []), run])
  return (
    <>
      <p className={styles.week}>{weekLine(runs)}</p>
      {[...days].map(([day, list]) => (
        <section key={day} className={styles.group} aria-label={day}>
          <div className={styles.heading}>
            <span className={styles.headingTitle}>{day}</span>
            <span className={styles.headingNote}>{list.length}</span>
          </div>
          <div className={styles.gap} />
          {list.map((run) => (
            <div key={run.id} className={styles.deciderItem}>
              <button
                type="button"
                className={styles.row}
                aria-expanded={open === run.id}
                onClick={() => setOpen(open === run.id ? null : run.id)}
              >
                <span className={run.council ? styles.whoCouncil : styles.who}>{whoOf(run)}</span>
                <span className={styles.what}>{titleOf(run, decisions)}</span>
                <span className={styles.result}>{outcomeOf(run)}</span>
                <span className={styles.time}>{timeOfDay(run.createdAt)}</span>
              </button>
              {open === run.id && <Why run={run} onRate={onRate} />}
            </div>
          ))}
        </section>
      ))}
    </>
  )
}

/** Why it answered as it did: the answer and its reason, what Vecdo checked, the questions, and when to think again. */
function Why({ run, onRate }: { run: DeciderRun; onRate: Rate }) {
  const [whole, setWhole] = useState(false)
  const { trace, council } = run
  const sure = sureOf(run.confidence)
  const questions = [
    ...(trace?.questions.map(({ question, answer }) => ({ by: 'It asked itself', question, answer })) ?? []),
    ...(council?.questions.map(({ by, question, answer }) => ({
      by: { advocate: 'Defender', opponent: 'Opponent', user: 'Your voice' }[by],
      question,
      answer: answer || 'Only you can answer this.',
    })) ?? []),
  ]
  return (
    <div className={styles.why}>
      {run.answer && (
        <p className={styles.whyAnswer}>
          {run.kind === 'next' ? 'It answered:' : 'Answer:'} {run.kind === 'next' ? '' : run.answer}
          {sure && <span className={styles.badge}>{sure}</span>}
        </p>
      )}
      {run.items?.map((item) => (
        <p key={item.ask} className={styles.whyLine}>
          {item.ask}: <b>{item.answer}</b>
          {item.leftToUser ? ` — left to you: ${item.leftToUser}` : ` — ${item.reason}`}
        </p>
      ))}
      {run.reason && <p className={styles.whyLine}>{run.reason}</p>}
      {run.leftToUser && run.status !== 'decided' && <p className={styles.whyQuiet}>{run.leftToUser}</p>}
      {run.merge && <MergeLines merge={run.merge} />}
      {trace && trace.evidence.length > 0 && (
        <>
          <p className={styles.whyTitle}>Checked</p>
          {trace.evidence.map(({ claim, source, checked }) => (
            <p key={`${claim}${source}`} className={styles.whyLine}>
              <span className={checked === false ? styles.no : checked ? styles.yes : styles.unknown}>
                {mark(checked)}
              </span>{' '}
              {claim} <span className={styles.whyQuiet}>{source}</span>
            </p>
          ))}
        </>
      )}
      {council && council.checks.length > 0 && (
        <>
          <p className={styles.whyTitle}>The doubter checked, without seeing the answer</p>
          {council.checks.map(({ claim, holds, how }) => (
            <p key={claim} className={styles.whyLine}>
              <span className={holds === false ? styles.no : holds ? styles.yes : styles.unknown}>{mark(holds)}</span>{' '}
              {claim} <span className={styles.whyQuiet}>{how}</span>
            </p>
          ))}
        </>
      )}
      {council?.second && (
        <p className={styles.whyLine}>
          Second opinion: {council.second.answer ?? 'none'}
          {council.second.agreed === false ? ' (not the same)' : council.second.agreed ? ' (the same)' : ''}
        </p>
      )}
      {questions.length > 0 && (
        <>
          <p className={styles.whyTitle}>Questions</p>
          {questions.map(({ by, question, answer }) => (
            <p key={`${by}${question}`} className={styles.whyLine}>
              <span className={styles.whyQuiet}>{by}:</span> {question} — {answer}
            </p>
          ))}
        </>
      )}
      {trace?.tripwire && <p className={styles.whyQuiet}>It thinks again when: {trace.tripwire}</p>}
      {trace && (
        <button type="button" className={styles.more} onClick={() => setWhole(!whole)}>
          {whole ? 'Less' : 'The whole deliberation'}
        </button>
      )}
      {whole && trace && (
        <div className={styles.whole}>
          <p className={styles.whyLine}>Problem: {trace.problem}</p>
          {trace.options.map((option) => (
            <p key={option.label} className={styles.whyLine}>
              {option.label === run.answer ? '● ' : '○ '}
              {option.label}{' '}
              <span className={styles.whyQuiet}>({option.from === 'agent' ? 'the agent' : 'its own'})</span>
              {' — for: '}
              {option.for} · against: {option.against}
              {option.reversible === false ? ' · cannot be undone' : ''}
            </p>
          ))}
          {trace.assumptions.map((assumption) => (
            <p key={assumption} className={styles.whyQuiet}>
              Assumed: {assumption}
            </p>
          ))}
        </div>
      )}
      {run.answer && (
        <Rating
          run={run}
          options={trace?.options.filter(({ from }) => from === 'agent').map(({ label }) => label) ?? []}
          onRate={onRate}
        />
      )}
    </div>
  )
}

/** What the engine verified of a merge that the Decider decided, and how it ended. */
function MergeLines({ merge }: { merge: DeciderMerge }) {
  const ended =
    merge.state === 'merged'
      ? `Merged #${merge.number} into ${merge.base}${merge.at ? ` at ${timeOfDay(merge.at)}` : ''}, exactly ${merge.sha.slice(0, 7)}`
      : merge.state === 'checking'
        ? `Checks #${merge.number} before it merges`
        : `Did not merge #${merge.number}: ${merge.why ?? ''}`
  return (
    <>
      <p className={styles.whyTitle}>{ended}</p>
      {merge.steps
        .filter(({ state }) => state !== 'waiting')
        .map((step) => (
          <p key={step.kind} className={styles.whyLine}>
            <span className={step.state === 'ok' ? styles.yes : step.state === 'failed' ? styles.no : styles.unknown}>
              {step.state === 'ok' ? '✓' : step.state === 'failed' ? '✗' : '!'}
            </span>{' '}
            {MERGE_STEP_NAMES[step.kind]}: {stepText(step)}
          </p>
        ))}
    </>
  )
}
