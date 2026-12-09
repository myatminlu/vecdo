import { type DeciderRun, type Decision, FULL_ACCESS, PERMISSION } from '@vecdo/protocol'
import { useState } from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import iconShield from '../assets/icon-shield.svg'
import { composing } from '../composer/MessageEditor.tsx'
import { DeciderAdvice } from '../decider/DeciderAnswer.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import styles from './DecisionCard.module.css'
import {
  CONSEQUENCES,
  commandOf,
  firstLineOf,
  lookOf,
  otherAnswers,
  ownAnswerHint,
  SCOPES,
  scopeNote,
  startingScope,
} from './decisions.ts'

/**
 * Decision of the design, as the owner chose on 2026-12-08: one request from one agent, in place of the composer. It
 * says first what the agent wants to do, in its own words, what kind of decision it is and what it can bring about, with
 * the command folded under it. The user can always answer in their own words, in the field at its end.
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
  const permission = look === 'scoped' || look === 'once'
  const offered = SCOPES.filter((scope) => decision.options.some((option) => option.label === scope.answer))
  const [scope, setScope] = useState<string>(() => startingScope(decision))
  const [picked, setPicked] = useState<string[]>([])
  const [whole, setWhole] = useState(false)
  const command = decision.detail === null ? null : commandOf(decision.detail, folder)
  // What the agent says the command does comes first; the command opens under it. A sign-in says what it is for.
  const about = permission || look === 'signIn' ? decision.about : null
  const [open, setOpen] = useState(about === null)
  const consequence = permission ? CONSEQUENCES[decision.category] : undefined
  const note =
    look === 'question'
      ? decision.options.length > 0
        ? decision.multiple
          ? 'Pick one or more.'
          : null
        : null
      : look === 'spend'
        ? 'Nothing more is spent before you answer.'
        : look === 'once'
          ? decision.category === 'guard'
            ? null
            : 'Asked every time, because it can lose data.'
          : scope === PERMISSION.always
            ? scopeNote(decision, scope)
            : null

  const choose = (label: string) => {
    if (!decision.multiple) return onAnswer(label)
    setPicked(picked.includes(label) ? picked.filter((other) => other !== label) : [...picked, label])
  }

  return (
    <section className={styles.card} aria-label={decision.title}>
      <div className={styles.header}>
        <Icon src={iconShield} size={14} colour="var(--status-waiting)" />
        <span className={styles.who}>{account} asks you</span>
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
      {about && <span className={styles.kind}>{decision.title}</span>}
      <p className={styles.title}>{about ?? decision.title}</p>
      {consequence && <p className={styles.consequence}>{consequence}</p>}
      {decider && <DeciderAdvice run={decider} />}

      {look === 'question' || look === 'spend' || look === 'signIn'
        ? decision.detail && <p className={styles.explanation}>{decision.detail}</p>
        : command &&
          (open ? (
            <div className={styles.commandBox}>
              <pre className={whole ? styles.commandWhole : styles.command}>
                {whole || !command.cut ? command.text : command.start}
              </pre>
              {(command.cut || about) && (
                <span className={styles.commandLinks}>
                  {command.cut && (
                    <button type="button" className={styles.more} onClick={() => setWhole(!whole)}>
                      {whole ? 'Show less' : `Show all ${command.lines} lines`}
                    </button>
                  )}
                  {about && (
                    <button type="button" className={styles.more} onClick={() => setOpen(false)}>
                      Hide the command
                    </button>
                  )}
                </span>
              )}
            </div>
          ) : (
            <button type="button" className={styles.folded} onClick={() => setOpen(true)}>
              <Icon src={iconChevronRight} size={12} />
              <span>Command</span>
              <code className={styles.foldedCommand}>{firstLineOf(command.text)}</code>
            </button>
          ))}

      {look === 'signIn' && (
        <div className={styles.choices}>
          {decision.options.map((option, index) => (
            <Button
              key={option.label}
              look={index === 0 ? 'primary' : 'secondary'}
              onClick={() => onAnswer(option.label)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      )}

      {look === 'question' && decision.options.length > 0 && (
        <div className={styles.choices}>
          {decision.options.map((option) => (
            <Button
              key={option.label}
              look={picked.includes(option.label) ? 'primary' : 'secondary'}
              wrap
              title={option.description ?? undefined}
              onClick={() => choose(option.label)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      )}

      {(permission || look === 'spend' || note || (look === 'question' && picked.length > 0)) && (
        <div className={styles.footer}>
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
          <p className={styles.note}>{note}</p>
          {look === 'question' && decision.multiple && picked.length > 0 && (
            <Button onClick={() => onAnswer(picked.join(', '))}>Answer</Button>
          )}
          {permission && (
            <>
              {otherAnswers(decision).map((option) => (
                <Button
                  key={option.label}
                  look={option.label === FULL_ACCESS ? 'secondary' : 'ghost'}
                  title={option.description ?? option.label}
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
              <Button
                key={option.label}
                look={index === 0 ? 'ghost' : 'primary'}
                onClick={() => onAnswer(option.label)}
              >
                {option.label}
              </Button>
            ))}
        </div>
      )}

      <OwnAnswer hint={ownAnswerHint(decision)} onAnswer={onAnswer} />
    </section>
  )
}

/** The answer of the user in their own words, in the card, so that they see that they can write one. */
function OwnAnswer({ hint, onAnswer }: { hint: string; onAnswer: (answer: string) => void }) {
  const [words, setWords] = useState('')
  const send = () => {
    if (!words.trim()) return
    onAnswer(words.trim())
    setWords('')
  }
  return (
    <form
      className={styles.own}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <textarea
        className={styles.ownField}
        data-composer
        rows={1}
        placeholder={hint}
        aria-label={hint}
        value={words}
        onChange={(event) => setWords(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || composing(event)) return
          event.preventDefault()
          send()
        }}
      />
      <button type="submit" className={words.trim() ? styles.ownSend : styles.ownIdle} aria-label="Send this answer">
        <Icon src={iconArrowUp} size={14} colour={words.trim() ? 'var(--action-text)' : 'var(--text-main)'} />
      </button>
    </form>
  )
}
