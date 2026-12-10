import { LEFT_TITLE, OLD_LEFT } from '@vecdo/protocol'
import { type KeyboardEvent, memo, type ReactNode, useEffect, useRef, useState } from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconDecider from '../assets/icon-decider.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import { composing } from '../composer/MessageEditor.tsx'
import { bridge } from '../engine.ts'
import { Icon } from '../parts/parts.tsx'
import styles from './LeftCard.module.css'
import {
  type Answers,
  answeredCount,
  answersMessage,
  type CardItem,
  type CardLeft,
  type CardSource,
  choicesOf,
  dotsOf,
  footOf,
  isOpen,
  linkLabel,
  nextOpen,
  quietWords,
  SKIPPED,
  skippedCount,
} from './left.ts'
import { keep, keptOf, sent, startSending, useKept } from './left-answers.ts'
import { Linked } from './Markdown.tsx'
import { DecideMark } from './StatusCard.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Words that begin a sentence of their own, like why after a label: with a capital, when their script has one. */
const sentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

/** What an answer says in the card: the answer, or that the thing was skipped. */
const answerWords = (answer: string) => (answer === SKIPPED ? 'Skipped' : `Answered: ${answer}`)

/**
 * What only the user can decide or do, in the chat, open at once and never folded. What the Decider leaves to them, or
 * what the agent left to them in its status, which is mostly optional, shows one thing at a time with a dot for each,
 * and is answered in the card like a question of an agent, as the owner asked on 2026-12-10; a note that asks them to
 * act shows its words.
 */
export const LeftCard = memo(function LeftCard({
  id,
  left,
  text,
  open,
  answered,
  source = 'decider',
  byDecider = false,
  onAnswers,
  onAnswerQuestion,
  onSignIn,
}: {
  id: string
  left: CardLeft | null
  text: string
  /** Nothing came from the user after it, and its question waits. */
  open: boolean
  /** What the user answered to its question. */
  answered: string | null
  /** Who left the things: the Decider, or the agent in its status, whose points are optional. */
  source?: CardSource
  /** The Decider answered the agent's points in the place of the user. */
  byDecider?: boolean
  /** Sends the answers of the card to the agent, as one message with this id. */
  onAnswers?: ((words: string, id: string) => Promise<void>) | undefined
  /** Answers the question that waits for it. */
  onAnswerQuestion?: ((decisionId: string, answer: string) => Promise<void>) | undefined
  /** Signs the login of the task in to an MCP server, by its name. */
  onSignIn?: ((server: string) => Promise<void>) | undefined
}) {
  if (left === null) return <Words text={text} open={open} />
  return (
    <Things
      id={id}
      left={left}
      open={open}
      answered={answered}
      source={source}
      byDecider={byDecider}
      onAnswers={onAnswers}
      onAnswerQuestion={onAnswerQuestion}
      onSignIn={onSignIn}
    />
  )
})

/** A note that asks the user to act, and what an older engine left to them: its words. */
function Words({ text, open }: { text: string; open: boolean }) {
  const old = text.startsWith(OLD_LEFT)
  return (
    <section className={open ? styles.open : styles.card} aria-label={LEFT_TITLE}>
      <Head source={old ? 'decider' : null} />
      <p className={styles.words}>
        <Linked text={old ? text.slice(OLD_LEFT.length) : text} />
      </p>
    </section>
  )
}

/** The title of the card, with "!", who left it, and what goes beside it. */
function Head({ source, children }: { source: CardSource | null; children?: ReactNode }) {
  return (
    <div className={styles.head}>
      <span className={styles.mark}>
        <DecideMark />
      </span>
      <span className={styles.title}>{LEFT_TITLE}</span>
      {source === 'decider' && (
        <span className={styles.from}>
          <Icon src={iconDecider} size={12} />
          The Decider
        </span>
      )}
      {source === 'agent' && <span className={styles.from}>The agent · Optional</span>}
      {children}
    </div>
  )
}

/**
 * The things, one at a time. Each answer is kept, and the card goes on to the next thing without one; once every thing
 * has an answer, or was skipped, the answers go to the agent together, in one message, and the card is one quiet line
 * that shows them again. A question that waits is answered at once. The agent's points are optional: each can be
 * skipped, and what is skipped is not sent.
 */
function Things({
  id,
  left,
  open,
  answered,
  source,
  byDecider,
  onAnswers,
  onAnswerQuestion,
  onSignIn,
}: {
  id: string
  left: CardLeft
  open: boolean
  answered: string | null
  source: CardSource
  byDecider: boolean
  onAnswers?: ((words: string, id: string) => Promise<void>) | undefined
  onAnswerQuestion?: ((decisionId: string, answer: string) => Promise<void>) | undefined
  onSignIn?: ((server: string) => Promise<void>) | undefined
}) {
  const kept = useKept(id)
  const { items, decisionId } = left
  const count = items.length
  const optional = source === 'agent'
  const answers: Answers = decisionId ? [answered] : (kept?.answers ?? [])
  const [at, setAt] = useState(() => nextOpen(answers, count, -1) ?? 0)
  const [changing, setChanging] = useState<number | null>(null)
  const [shown, setShown] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const card = useRef<HTMLElement>(null)

  /** Sends the answers, once: one message at a time for the card, always with the same id, which the engine keeps once. */
  const send = async (all: Answers) => {
    // Everything skipped: nothing to send.
    if (!onAnswers || answeredCount(all, count) === 0) return keep(id, { answers: all, sent: true })
    if (!startSending(id)) return
    const message = keptOf(id)?.message ?? crypto.randomUUID()
    keep(id, { answers: all, message })
    setBusy(true)
    try {
      await onAnswers(answersMessage(left, all), message)
      keep(id, { sent: true })
      setProblem(null)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      sent(id)
      setBusy(false)
    }
  }
  // Every thing has its answer, but they did not go, like when the app was closed while they went: they go now.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the card shows
  useEffect(() => {
    const now = keptOf(id)
    if (open && !decisionId && now && !now.sent && nextOpen(now.answers, count, -1) === null) void send(now.answers)
  }, [])

  const item = items[at] ?? items[0]
  if (!item) return null
  // The agent's points that were not answered here stay in its report, like in older chats: no card for them.
  if (optional && !open && !kept?.sent) return null
  if (!open || kept?.sent) {
    // Only what went to the agent counts as answered; what was only chosen here did not go.
    const given: Answers = decisionId ? answers : kept?.sent ? answers : []
    const skipped = skippedCount(given, count)
    return (
      <Quiet
        left={left}
        answers={given}
        words={quietWords(count, answeredCount(given, count), decisionId ? answered : null, { skipped, byDecider })}
        shown={shown}
        onShow={() => setShown(!shown)}
      />
    )
  }

  const canAnswer = decisionId ? onAnswerQuestion !== undefined : onAnswers !== undefined
  const choose = (answer: string) => {
    setProblem(null)
    if (decisionId) {
      setBusy(true)
      void onAnswerQuestion?.(decisionId, answer)
        .catch((error: unknown) => setProblem(messageOf(error)))
        .finally(() => setBusy(false))
      return
    }
    // From the store, which a second click in the same moment already sees.
    const before = keptOf(id)?.answers ?? []
    const all = Array.from({ length: count }, (_, n) => (n === at ? answer : (before[n] ?? null)))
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
      requestAnimationFrame(() => {
        const element = card.current
        if (!element) return
        if (onDot) element.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ focusVisible: true })
        // A button of the thing before is gone with it: the focus stays in the card.
        else if (!element.contains(document.activeElement)) element.focus({ preventScroll: true })
      })
    }
  }
  const answer = isOpen(answers, at) ? null : (answers[at] ?? null)
  return (
    <section
      ref={card}
      className={optional ? styles.optional : styles.open}
      aria-label={LEFT_TITLE}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrows go through its things when it has the focus
      tabIndex={0}
      onKeyDown={keys}
    >
      <Head source={source}>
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
      {item.why && (
        <p className={styles.why}>
          <Linked text={`Why it is yours: ${item.why}`} />
        </p>
      )}
      {answer !== null && changing !== at ? (
        <p className={styles.answered}>
          <Icon src={iconDone} size={12} />
          <span className={styles.answeredText}>
            {answer === SKIPPED ? 'Skipped' : 'Answered: '}
            {answer !== SKIPPED && <span className={styles.answer}>{answer}</span>}
          </span>
          {!decisionId && (
            // Not while the answers go: a change then would not go with them.
            <button type="button" className={styles.change} disabled={busy} onClick={() => setChanging(at)}>
              Change
            </button>
          )}
        </p>
      ) : (
        <>
          <Actions key={`actions-${at}`} item={item} onSignIn={onSignIn} onSignedIn={choose} />
          <Choices
            key={at}
            item={item}
            disabled={!canAnswer || busy}
            onChoose={choose}
            onSkip={optional ? () => choose(SKIPPED) : null}
          />
        </>
      )}
      <p className={styles.foot}>{footOf(left)}</p>
      {problem && (
        <p className={styles.problem}>
          {problem}
          {!decisionId && nextOpen(answers, count, -1) === null && (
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
 * What Vecdo does for a point right there: opens its link, like a pull request, and signs the login of the task in to an
 * MCP server that the point asks for, which then answers it.
 */
function Actions({
  item,
  onSignIn,
  onSignedIn,
}: {
  item: CardItem
  onSignIn?: ((server: string) => Promise<void>) | undefined
  onSignedIn: (answer: string) => void
}) {
  const [signing, setSigning] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { url, signIn } = item
  if (!url && !(signIn && onSignIn)) return null
  const signInNow = (server: string) => {
    if (!onSignIn) return
    setSigning(true)
    setProblem(null)
    onSignIn(server).then(
      () => onSignedIn(`Signed in to ${server}`),
      (error: unknown) => {
        setSigning(false)
        setProblem(messageOf(error))
      },
    )
  }
  return (
    <div className={styles.actions}>
      {url && (
        <button
          type="button"
          className={styles.action}
          title={url}
          onClick={() => (bridge ? void bridge.open(url) : window.open(url, '_blank', 'noopener'))}
        >
          {linkLabel(url)} ↗
        </button>
      )}
      {signIn && onSignIn && (
        <button type="button" className={styles.action} disabled={signing} onClick={() => signInNow(signIn)}>
          {signing ? `Signing in to ${signIn}…` : `Sign in to ${signIn}`}
        </button>
      )}
      {problem && <span className={styles.actionProblem}>{problem}</span>}
    </div>
  )
}

/**
 * A dot for each thing, which goes to it: a ring while it is open, filled once it has an answer, a dash when it was
 * skipped, longer for the one shown. Its title shows when it is pointed at or has the focus. Past 12 things, the dots
 * around the one shown, and how many more there are on each side.
 */
function Dots({
  items,
  answers,
  at,
  onGo,
}: {
  items: CardItem[]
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
        const answer = isOpen(answers, n) ? null : (answers[n] ?? null)
        const state = answer !== null ? answerWords(answer) : n === at ? 'Shown now' : 'No answer yet'
        return (
          <button
            key={n}
            type="button"
            className={styles.dot}
            data-dot
            data-at={n === at ? '' : undefined}
            data-answered={answer && answer !== SKIPPED ? '' : undefined}
            data-skipped={answer === SKIPPED ? '' : undefined}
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
 * recommended one marked with how sure the Decider is and why, and the user's own words. Nothing is chosen for them. A
 * point of the agent can be skipped.
 */
function Choices({
  item,
  disabled,
  onChoose,
  onSkip,
}: {
  item: CardItem
  disabled: boolean
  onChoose: (answer: string) => void
  onSkip: (() => void) | null
}) {
  const [words, setWords] = useState('')
  const own = () => {
    const answer = words.trim()
    if (!answer || disabled) return
    onChoose(answer)
    setWords('')
  }
  const choices = choicesOf(item)
  return (
    <>
      {choices.length > 0 && (
        <div className={styles.options}>
          {choices.map((option) => (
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
      )}
      {item.leaning !== null && item.reason && (
        <p className={styles.reason}>
          <Icon src={iconDecider} size={12} />
          <span>
            <Linked text={item.reason} />
          </span>
        </p>
      )}
      <div className={styles.ownRow}>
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
            placeholder={choices.length > 0 ? 'Or tell it what to do instead…' : 'Your answer…'}
            aria-label={choices.length > 0 ? 'Or tell it what to do instead' : 'Your answer'}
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
        {onSkip && (
          <button type="button" className={styles.skip} disabled={disabled} onClick={onSkip}>
            Skip
          </button>
        )}
      </div>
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
  left: CardLeft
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
          {left.items.map((item, n) => {
            const answer = isOpen(answers, n) ? null : (answers[n] ?? null)
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: the things of a note never move
              <li key={n} className={styles.listItem}>
                <span className={styles.listWhat}>{item.what}</span>
                <span className={styles.listAnswer}>
                  {answer !== null
                    ? answerWords(answer)
                    : item.why
                      ? `Why it is yours: ${sentence(item.why)}`
                      : 'Not answered'}
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
