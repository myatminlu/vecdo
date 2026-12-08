import { type DeciderRun, type Decision, PERMISSION } from '@vecdo/protocol'
import { useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import iconShield from '../assets/icon-shield.svg'
import { DeciderAdvice } from '../decider/DeciderAnswer.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import styles from './DecisionCard.module.css'
import { commandOf, lookOf, NOTHING_YET, otherAnswers, SCOPES, scopeNote, startingScope } from './decisions.ts'

/**
 * Decision of the design: one request from one agent, above the composer. The user can always answer in their own words
 * too, in the composer under it.
 */
export function DecisionCard({
  decision,
  account,
  task,
  position,
  count,
  onMove,
  onAnswer,
  folder = null,
  decider = null,
}: {
  decision: Decision
  /** What the Decider thinks of it, when it is turned on: that it thinks, or its advice. */
  decider?: DeciderRun | null
  /** The folder of the task, which the command shows without. */
  folder?: string | null
  /** The name of the account that asks. */
  account: string
  /** The title of its task. */
  task: string
  position: number
  count: number
  onMove: (step: 1 | -1) => void
  onAnswer: (answer: string) => void
}) {
  const look = lookOf(decision)
  const offered = SCOPES.filter((scope) => decision.options.some((option) => option.label === scope.answer))
  const [scope, setScope] = useState<string>(() => startingScope(decision))
  const [picked, setPicked] = useState<string[]>([])
  const [whole, setWhole] = useState(false)
  const command = decision.detail === null ? null : commandOf(decision.detail, folder)

  const choose = (label: string) => {
    if (!decision.multiple) return onAnswer(label)
    setPicked(picked.includes(label) ? picked.filter((other) => other !== label) : [...picked, label])
  }

  return (
    <section className={styles.card} aria-label={decision.title}>
      <div className={styles.header}>
        <Icon src={iconShield} size={14} />
        <span className={styles.who}>
          {look === 'question' ? `${account} has a question` : `${account} needs a decision`}
        </span>
        <span className={styles.task}>{task}</span>
        {count > 1 && (
          <span className={styles.pager}>
            <button
              type="button"
              className={styles.pagerButton}
              aria-label="Previous decision"
              onClick={() => onMove(-1)}
            >
              <Icon src={iconPrevious} size={14} />
            </button>
            <span className={styles.position}>
              {position} of {count}
            </span>
            <button type="button" className={styles.pagerButton} aria-label="Next decision" onClick={() => onMove(1)}>
              <Icon src={iconNext} size={14} />
            </button>
          </span>
        )}
      </div>
      <p className={styles.title}>{decision.title}</p>
      {decider && <DeciderAdvice run={decider} />}

      {look === 'question' || look === 'spend'
        ? decision.detail && <p className={styles.explanation}>{decision.detail}</p>
        : command && (
            <div className={styles.commandBox}>
              <pre className={whole ? styles.commandWhole : styles.command}>
                {whole || !command.cut ? command.text : command.start}
              </pre>
              {command.cut && (
                <button type="button" className={styles.more} onClick={() => setWhole(!whole)}>
                  {whole ? 'Show less' : `Show all ${command.lines} lines`}
                </button>
              )}
            </div>
          )}

      {look === 'question' && decision.options.length > 0 && (
        <div className={styles.choices}>
          {decision.options.map((option) => (
            <Button
              key={option.label}
              look={picked.includes(option.label) ? 'primary' : 'secondary'}
              title={option.description ?? undefined}
              onClick={() => choose(option.label)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      )}

      <div className={styles.footer}>
        <p className={styles.note}>
          {look === 'question'
            ? decision.options.length === 0
              ? 'Write your answer below.'
              : decision.multiple
                ? 'Pick one or more, or write your own answer below.'
                : 'Pick one or write your own answer below.'
            : look === 'spend'
              ? 'Nothing more is spent before you answer.'
              : look === 'once'
                ? 'Asked every time, because it can lose data.'
                : (scopeNote(decision, scope) ?? NOTHING_YET[decision.category] ?? 'Nothing has run yet.')}
        </p>
        {look === 'question' && decision.multiple && picked.length > 0 && (
          <Button onClick={() => onAnswer(picked.join(', '))}>Answer</Button>
        )}
        {look === 'scoped' && (
          <label className={styles.scope}>
            <span className={styles.scopeLabel}>{offered.find((choice) => choice.answer === scope)?.label}</span>
            <Icon src={iconChevronDown} size={12} />
            <select
              className={styles.scopeSelect}
              aria-label="How long it lasts"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              {offered.map((choice) => (
                <option key={choice.answer} value={choice.answer}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {(look === 'scoped' || look === 'once') && (
          <>
            {otherAnswers(decision).map((option) => (
              <Button
                key={option.label}
                look="ghost"
                title={option.description ?? undefined}
                onClick={() => onAnswer(option.label)}
              >
                {option.label === PERMISSION.everything ? 'Bypass all permissions' : option.label}
              </Button>
            ))}
            <Button look="ghost" onClick={() => onAnswer(PERMISSION.no)}>
              Don’t allow
            </Button>
            <Button onClick={() => onAnswer(look === 'once' ? PERMISSION.once : scope)}>
              {look === 'once' ? 'Allow once' : 'Allow'}
            </Button>
          </>
        )}
        {look === 'spend' &&
          decision.options.toReversed().map((option, index) => (
            <Button key={option.label} look={index === 0 ? 'ghost' : 'primary'} onClick={() => onAnswer(option.label)}>
              {option.label}
            </Button>
          ))}
      </div>
    </section>
  )
}
