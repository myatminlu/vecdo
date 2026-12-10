import { type DeciderRun, type Decision, FULL_ACCESS, PERMISSION, type TrashItem, trashOnly } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import iconShield from '../assets/icon-shield.svg'
import { composing } from '../composer/MessageEditor.tsx'
import { DeciderAdvice } from '../decider/DeciderAnswer.tsx'
import { bridge } from '../engine.ts'
import { Button, CheckBox, Icon } from '../parts/parts.tsx'
import { shortPath } from '../settings/plan.ts'
import { formatBytes } from '../settings/storage.ts'
import { copySelection } from './copying.ts'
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
import { elapsed } from './transcript.ts'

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

  if (decision.trash) {
    return (
      <TrashCard
        decision={decision}
        items={decision.trash}
        account={account}
        task={task}
        pager={count > 1 ? { position, count, onMove } : null}
        onAnswer={onAnswer}
      />
    )
  }

  return (
    <section
      className={styles.card}
      aria-label={decision.title}
      onCopy={(event) => copySelection(event.nativeEvent, event.currentTarget)}
    >
      <div className={styles.header} data-copy="skip">
        <Icon src={iconShield} size={14} colour="var(--status-waiting)" />
        <span className={styles.who}>{account} asks you</span>
        <span className={styles.task}>{task}</span>
        <Waited since={decision.createdAt} />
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
      {decision.also.length > 0 && (
        // One answer for the whole line: the question is about the most severe of what it does.
        <p className={styles.consequence}>Also in this command: {alsoInWords(decision)}</p>
      )}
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
                <span className={styles.commandLinks} data-copy="skip">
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
        <div className={styles.choices} data-copy="skip">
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
        // What the user can choose is part of the question: copied, its options are points.
        <div className={styles.choices} data-copy="list">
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
        <div className={styles.footer} data-copy="skip">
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

/**
 * A move to the Trash, as the owner chose on 2026-12-10: what the agent says, then each item with the size Vecdo measured
 * itself, all ticked, so that the user can keep some. Only what stays ticked goes, and it can be put back from the Trash.
 */
function TrashCard({
  decision,
  items,
  account,
  task,
  pager,
  onAnswer,
}: {
  decision: Decision
  items: TrashItem[]
  account: string
  task: string
  pager: { position: number; count: number; onMove: (step: 1 | -1) => void } | null
  onAnswer: (answer: string) => void
}) {
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  const going = items.filter(({ path }) => !kept.has(path))
  const known = going.every(({ bytes }) => bytes !== null)
  const total = going.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0)
  const toggle = (path: string, on: boolean) => {
    const next = new Set(kept)
    if (on) next.delete(path)
    else next.add(path)
    setKept(next)
  }
  const move = () => onAnswer(kept.size === 0 ? PERMISSION.once : trashOnly(going.map(({ path }) => path)))
  return (
    <section
      className={styles.card}
      aria-label={decision.title}
      onCopy={(event) => copySelection(event.nativeEvent, event.currentTarget)}
    >
      <div className={styles.header} data-copy="skip">
        <Icon src={iconShield} size={14} colour="var(--status-waiting)" />
        <span className={styles.who}>{account} asks you</span>
        <span className={styles.task}>{task}</span>
        <Waited since={decision.createdAt} />
        {pager && (
          <span className={styles.pager}>
            <button
              type="button"
              className={styles.pagerButton}
              aria-label="Previous decision"
              onClick={() => pager.onMove(-1)}
            >
              <Icon src={iconPrevious} size={14} />
            </button>
            <span className={styles.position}>
              {pager.position} of {pager.count}
            </span>
            <button
              type="button"
              className={styles.pagerButton}
              aria-label="Next decision"
              onClick={() => pager.onMove(1)}
            >
              <Icon src={iconNext} size={14} />
            </button>
          </span>
        )}
      </div>
      <span className={styles.kind}>Move to the Trash</span>
      <p className={styles.title}>{decision.about ?? decision.title}</p>
      <p className={styles.consequence}>
        They go to the Trash, from where the Finder puts them back. Their space is free only when the Trash is emptied.
      </p>
      <ul className={styles.trash} aria-label="What goes to the Trash">
        {items.map(({ path, bytes }, index) => (
          <li key={path}>
            <label className={styles.trashItem} htmlFor={`${decision.id}-${index}`}>
              <CheckBox
                id={`${decision.id}-${index}`}
                checked={!kept.has(path)}
                label={`Move ${path} to the Trash`}
                onChange={(on) => toggle(path, on)}
              />
              <code className={styles.trashPath} title={path}>
                {shortPath(path, bridge?.home ?? null)}
              </code>
              <span className={styles.trashSize}>{bytes === null ? 'Size unknown' : formatBytes(bytes)}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className={styles.footer} data-copy="skip">
        <p className={styles.note}>Vecdo measured the sizes itself.</p>
        <Button look="ghost" onClick={() => onAnswer(PERMISSION.no)}>
          Don’t allow
        </Button>
        <Button disabled={going.length === 0} onClick={move}>
          {going.length === 0
            ? 'Move to the Trash'
            : `Move ${going.length === items.length && items.length > 1 ? 'all ' : ''}${known ? formatBytes(total) : going.length} to the Trash`}
        </Button>
      </div>
      <OwnAnswer hint="Or answer in your own words" onAnswer={onAnswer} />
    </section>
  )
}

/**
 * How long the decision has waited for the user, as the owner decided on 2026-12-10: only here, never on the clock of
 * the working line, which stands still meanwhile. It counts on every frame without drawing the card again.
 */
function Waited({ since }: { since: number }) {
  const clock = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const timer = setInterval(() => {
      if (clock.current) clock.current.textContent = elapsed(Date.now() - since)
    }, 100)
    return () => clearInterval(timer)
  }, [since])
  return (
    <span className={styles.waited}>
      Waiting for your answer · <span ref={clock}>{elapsed(Date.now() - since)}</span>
    </span>
  )
}

/** The other things of the command that the answer allows too, like "Publish a package? · Push to the server?". */
export const alsoInWords = (decision: Pick<Decision, 'also'>) => decision.also.map(({ title }) => title).join(' · ')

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
