import { LEFT_TITLE, type LeftItem, type LeftToYou, OLD_LEFT } from '@vecdo/protocol'
import { type KeyboardEvent, memo, type ReactNode, useRef, useState } from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconDecider from '../assets/icon-decider.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import { composing } from '../composer/MessageEditor.tsx'
import { Icon } from '../parts/parts.tsx'
import styles from './LeftCard.module.css'
import { type Answers, answeredCount, answersMessage, choicesOf, dotsOf, footOf, nextOpen, quietWords } from './left.ts'
import { keep, useKept } from './left-answers.ts'
import { Linked } from './Markdown.tsx'
import { DecideMark } from './StatusCard.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Words that begin a sentence of their own, like why after a label: with a capital, when their script has one. */
const sentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

/**
 * What only the user can decide or do, in the chat, open at once and never folded, in the colour of what waits for them.
 * What the Decider leaves to them shows one thing at a time, with "1 of 3" to go through them, and is answered in the
 * card like a question of an agent, as the owner asked on 2026-12-10; a note that asks them to act shows its words.
 */
export const LeftCard = memo(function LeftCard({
  id,
  left,
  text,
  open,
  answered,
  onAnswers,
  onAnswerQuestion,
}: {
  id: string
  left: LeftToYou | null
  text: string
  /** Nothing came from the user after it, and its question waits. */
  open: boolean
  /** What the user answered to its question. */
  answered: string | null
  /** Sends the answers of the card to the agent, as one message with this id. */
  onAnswers?: ((words: string, id: string) => Promise<void>) | undefined
  /** Answers the question that waits for it. */
  onAnswerQuestion?: ((decisionId: string, answer: string) => Promise<void>) | undefined
}) {
  if (left === null) return <Words text={text} open={open} />
  return (
    <Things
      id={id}
      left={left}
      open={open}
      answered={answered}
      onAnswers={onAnswers}
      onAnswerQuestion={onAnswerQuestion}
    />
  )
})

/** A note that asks the user to act, and what an older engine left to them: its words. */
function Words({ text, open }: { text: string; open: boolean }) {
  const old = text.startsWith(OLD_LEFT)
  return (
    <section className={open ? styles.open : styles.card} aria-label={LEFT_TITLE}>
      <Head from={old} />
      <p className={styles.words}>
        <Linked text={old ? text.slice(OLD_LEFT.length) : text} />
      </p>
    </section>
  )
}

/** The title of the card, with "!" in the colour of what waits, who left it, and what goes beside it. */
function Head({ from, children }: { from: boolean; children?: ReactNode }) {
  return (
    <div className={styles.head}>
      <span className={styles.mark}>
        <DecideMark />
      </span>
      <span className={styles.title}>{LEFT_TITLE}</span>
      {from && (
        <span className={styles.from}>
          <Icon src={iconDecider} size={12} />
          The Decider
        </span>
      )}
      {children}
    </div>
  )
}

/**
 * What the Decider leaves to the user, one thing at a time. Each answer is kept, and the card goes on to the next thing
 * without one; once every thing has an answer, they go to the agent together, in one message, and the card is one quiet
 * line that shows them again. A question that waits is answered at once.
 */
function Things({
  id,
  left,
  open,
  answered,
  onAnswers,
  onAnswerQuestion,
}: {
  id: string
  left: LeftToYou
  open: boolean
  answered: string | null
  onAnswers?: ((words: string, id: string) => Promise<void>) | undefined
  onAnswerQuestion?: ((decisionId: string, answer: string) => Promise<void>) | undefined
}) {
  const kept = useKept(id)
  const { items, decisionId } = left
  const count = items.length
  const answers: Answers = decisionId ? [answered] : (kept?.answers ?? [])
  const [at, setAt] = useState(() => nextOpen(answers, count, -1) ?? 0)
  const [changing, setChanging] = useState<number | null>(null)
  const [shown, setShown] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const card = useRef<HTMLElement>(null)
  const item = items[at] ?? items[0]
  if (!item) return null

  if (!open || kept?.sent) {
    return (
      <Quiet
        left={left}
        answers={answers}
        words={quietWords(count, answeredCount(answers, count), decisionId ? answered : null)}
        shown={shown}
        onShow={() => setShown(!shown)}
      />
    )
  }

  const canAnswer = decisionId ? onAnswerQuestion !== undefined : onAnswers !== undefined
  const send = async (all: Answers) => {
    if (!onAnswers) return
    // The same id when it is sent again after a problem, so that the agent gets it once.
    const message = kept?.message ?? crypto.randomUUID()
    keep(id, { answers: all, message })
    setBusy(true)
    try {
      await onAnswers(answersMessage(left, all), message)
      keep(id, { sent: true })
      setProblem(null)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  const choose = (answer: string) => {
    setProblem(null)
    if (decisionId) {
      setBusy(true)
      void onAnswerQuestion?.(decisionId, answer)
        .catch((error: unknown) => setProblem(messageOf(error)))
        .finally(() => setBusy(false))
      return
    }
    const all = Array.from({ length: count }, (_, n) => (n === at ? answer : (answers[n] ?? null)))
    keep(id, { answers: all })
    setChanging(null)
    const next = nextOpen(all, count, at)
    if (next === null) void send(all)
    else setAt(next)
  }
  const go = (to: number) => {
    setChanging(null)
    setAt(to)
  }
  const move = (step: number) => go((at + step + count) % count)
  // ← and → go through the things while the card has the focus, but not while words are written in it. On a dot, the
  // focus goes with them to the dot of the thing shown.
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (count < 2 || event.target instanceof HTMLTextAreaElement) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const onDot = event.target instanceof HTMLElement && event.target.dataset.dot !== undefined
      move(event.key === 'ArrowLeft' ? -1 : 1)
      if (onDot) {
        requestAnimationFrame(() =>
          card.current?.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ focusVisible: true }),
        )
      }
    }
  }
  const answer = answers[at]
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrows go through its things when it has the focus
    <section ref={card} className={styles.open} aria-label={LEFT_TITLE} tabIndex={0} onKeyDown={keys}>
      <Head from>
        {count > 1 && (
          <span className={styles.pager}>
            <button type="button" className={styles.pagerButton} aria-label="Previous" onClick={() => move(-1)}>
              <Icon src={iconPrevious} size={14} />
            </button>
            <Dots items={items} answers={answers} at={at} onGo={go} />
            <button type="button" className={styles.pagerButton} aria-label="Next" onClick={() => move(1)}>
              <Icon src={iconNext} size={14} />
            </button>
          </span>
        )}
      </Head>
      <p className={styles.what}>{item.what}</p>
      <p className={styles.why}>
        <Linked text={`Why it is yours: ${item.why}`} />
      </p>
      {answer && changing !== at ? (
        <p className={styles.answered}>
          <Icon src={iconDone} size={12} />
          <span className={styles.answeredText}>
            Answered: <span className={styles.answer}>{answer}</span>
          </span>
          {!decisionId && (
            <button type="button" className={styles.change} onClick={() => setChanging(at)}>
              Change
            </button>
          )}
        </p>
      ) : (
        <Choices key={at} item={item} disabled={!canAnswer || busy} onChoose={choose} />
      )}
      <p className={styles.foot}>{footOf(left)}</p>
      {problem && (
        <p className={styles.problem}>
          {problem}
          {!decisionId && answeredCount(answers, count) === count && (
            <button type="button" className={styles.change} onClick={() => void send(answers)}>
              Try again
            </button>
          )}
        </p>
      )}
    </section>
  )
}

/**
 * A dot for each thing, which goes to it: a ring while it has no answer, filled once it has one, longer for the one shown.
 * Its title shows when it is pointed at or has the focus. Past 12 things, the dots around the one shown, and how many
 * more there are on each side.
 */
function Dots({
  items,
  answers,
  at,
  onGo,
}: {
  items: LeftItem[]
  answers: Answers
  at: number
  onGo: (to: number) => void
}) {
  const { start, end } = dotsOf(items.length, at)
  return (
    <fieldset className={styles.dots} aria-label={`${at + 1} of ${items.length}`}>
      {start > 0 && <span className={styles.more}>+{start}</span>}
      {items.slice(start, end).map((item, offset) => {
        const n = start + offset
        const answer = answers[n]
        const state = answer ? `Answered: ${answer}` : n === at ? 'Shown now' : 'No answer yet'
        return (
          <button
            key={n}
            type="button"
            className={styles.dot}
            data-dot
            data-at={n === at ? '' : undefined}
            data-answered={answer ? '' : undefined}
            aria-label={`${n + 1}. ${item.what}. ${state}`}
            aria-current={n === at ? 'step' : undefined}
            onClick={() => onGo(n)}
          >
            <span className={styles.dotMark} />
            <span className={styles.tip} aria-hidden>
              <span className={styles.tipWhat}>
                {n + 1}. {item.what}
              </span>
              <span className={styles.tipState}>{state}</span>
            </span>
          </button>
        )
      })}
      {end < items.length && <span className={styles.more}>+{items.length - end}</span>}
    </fieldset>
  )
}

/**
 * The choices of one thing, like those of a question of an agent: each option a button with what it means, the
 * Decider's own answer marked as recommended with how sure it is and why, and the user's own words. Nothing is chosen
 * for them.
 */
function Choices({
  item,
  disabled,
  onChoose,
}: {
  item: LeftItem
  disabled: boolean
  onChoose: (answer: string) => void
}) {
  const [words, setWords] = useState('')
  const own = () => {
    const answer = words.trim()
    if (!answer || disabled) return
    onChoose(answer)
    setWords('')
  }
  return (
    <>
      <div className={styles.options}>
        {choicesOf(item).map((option) => (
          <button
            key={option.label}
            type="button"
            className={styles.option}
            disabled={disabled}
            onClick={() => onChoose(option.label)}
          >
            <span className={styles.optionTop}>
              <span className={styles.optionLabel}>{option.label}</span>
              {option.leaning && (
                <span className={styles.recommended}>
                  Recommended{item.sure === null ? '' : ` · ${item.sure}% sure`}
                </span>
              )}
            </span>
            {option.means && <span className={styles.means}>{option.means}</span>}
          </button>
        ))}
      </div>
      {item.leaning !== null && item.reason && (
        <p className={styles.reason}>
          <Icon src={iconDecider} size={12} />
          <span>
            <Linked text={item.reason} />
          </span>
        </p>
      )}
      <form
        className={styles.own}
        onSubmit={(event) => {
          event.preventDefault()
          own()
        }}
      >
        <textarea
          className={styles.ownField}
          rows={1}
          placeholder="Or tell it what to do instead…"
          aria-label="Or tell it what to do instead"
          value={words}
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || composing(event)) return
            event.preventDefault()
            own()
          }}
        />
        <button
          type="submit"
          className={words.trim() ? styles.ownSend : styles.ownIdle}
          aria-label="Answer with these words"
          disabled={disabled}
        >
          <Icon src={iconArrowUp} size={14} colour={words.trim() ? 'var(--action-text)' : 'var(--text-main)'} />
        </button>
      </form>
    </>
  )
}

/**
 * Once the user has dealt with it: one quiet line that says what became of it, and shows the things with their answers
 * again.
 */
function Quiet({
  left,
  answers,
  words,
  shown,
  onShow,
}: {
  left: LeftToYou
  answers: Answers
  words: string
  shown: boolean
  onShow: () => void
}) {
  return (
    <section className={styles.quiet} aria-label={LEFT_TITLE}>
      <div className={styles.quietLine}>
        <Icon src={iconDone} size={12} />
        <span className={styles.quietTitle}>{LEFT_TITLE}</span>
        <span className={styles.quietWords}>· {words}</span>
        <button type="button" className={styles.show} aria-expanded={shown} onClick={onShow}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {shown && (
        <ol className={styles.list}>
          {left.items.map((item, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the things of a note never move
            <li key={n} className={styles.listItem}>
              <span className={styles.listWhat}>{item.what}</span>
              <span className={styles.listAnswer}>
                {answers[n] ? `Answered: ${answers[n]}` : `Why it is yours: ${sentence(item.why)}`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
