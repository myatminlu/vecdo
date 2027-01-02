import {
  atTime,
  type GoesOn,
  LEFT_TITLE,
  type LeftOption,
  OLD_LEFT,
  quoteLine,
  type TaskPull,
  type WaitsYours,
  waitsWhyWords,
  withoutTaskLinks,
} from '@vecdo/protocol'
import { type KeyboardEvent, memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconDecider from '../assets/icon-decider.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { composing } from '../composer/MessageEditor.tsx'
import { bridge } from '../engine.ts'
import { PullMark } from '../parts/Pull.tsx'
import { Icon, StateMark } from '../parts/parts.tsx'
import { withTasks } from '../parts/TaskLink.tsx'
import { isSecondHalf } from '../parts/useMeant.ts'
import { GoesOnLine, GoesOnMark, type WhatNext } from './GoesOn.tsx'
import { goesOnWhen, type Unanswered, unanswered } from './goes-on.ts'
import styles from './LeftCard.module.css'
import {
  type Answers,
  answeredCount,
  answersMessage,
  type CardItem,
  type CardLeft,
  type CardSource,
  type Carried,
  cardState,
  carriedAnswers,
  choicesOf,
  dotsOf,
  isOpen,
  isUnsent,
  linkLabel,
  matchThings,
  messageIdOf,
  nextOpen,
  pullsIn,
  quietWords,
  type SendsAnswers,
  SKIPPED,
  skippedCount,
  withActions,
} from './left.ts'
import { keep, keptOf, sent, startSending, useKept } from './left-answers.ts'
import { Linked } from './Markdown.tsx'
import { PageRow } from './PageRow.tsx'
import { DecideMark } from './StatusCard.tsx'
import type { PageBeside, ShownPage } from './shown.ts'
import { useReady } from './together.ts'
import type { Over } from './transcript.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Words that begin a sentence of their own, like why after a label: with a capital, when their script has one. */
const sentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

/** Signs in to an MCP server, by its name. It ends once that has ended, also when the signal says so. */
export type SignsIn = (server: string, signal: AbortSignal) => Promise<void>

/** Lets what the answer of a turn asks wait for the user, or go on now, see `TaskState.goesOn`. */
export type HoldsAsks = (what: 'wait' | 'goOn', turnId: string) => Promise<void>

/** What marks the Decider's own answer among the options, with how sure it is. */
const recommendedOf = (item: CardItem) => `Recommended${item.sure === null ? '' : ` · ${item.sure}% sure`}`

/** An option as a copy of the chat gives it: its label, whether it is recommended, and what it means under them. */
const optionWords = (option: LeftOption, item: CardItem) =>
  [`${option.label}${option.leaning ? ` · ${recommendedOf(item)}` : ''}`, option.means.trim()]
    .filter(Boolean)
    .join('\n')

/**
 * Whether nothing has the focus, as when what had it went with the thing before, or `inside` has it, where it may move
 * on: never when the user has gone on elsewhere, like to the composer.
 */
const lostFocus = (inside: HTMLElement | null) => {
  const now = document.activeElement
  return now === null || now === document.body || (inside?.contains(now) ?? false)
}

/** Gives the focus to the first element of `card` that `selector` finds, once it is drawn. */
const focusIn = (card: HTMLElement | null, selector: string) =>
  requestAnimationFrame(() =>
    requestAnimationFrame(() => card?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })),
  )

/**
 * Where a card that is drawn the first time goes on from one it took on, which had the focus, like words being written
 * in it when the Decider left its things again: at the same thing, and in its field when the words were. Worked out
 * while that card is still there with the focus, before it is gone.
 */
function focusFrom(items: CardItem[], carry: Carried[]): { at: number; field: boolean } | null {
  const now = document.activeElement
  const from = now?.closest<HTMLElement>('[data-left]')
  const left = from ? carry.find(({ id }) => id === from.dataset.left)?.left : undefined
  if (!from || !left) return null
  const at = matchThings(items, left.items).indexOf(Number(from.dataset.place))
  return at === -1 ? null : { at, field: now instanceof HTMLTextAreaElement }
}

/** What an answer says in the card: the answer, or that the thing was skipped. */
const answerWords = (answer: string) => (answer === SKIPPED ? 'Skipped' : `Answered: ${answer}`)

/**
 * What only the user can decide or do, in the chat, open at once and never folded. What the Decider leaves to them, or
 * what the agent asks them in its status, shows one thing at a time with a dot for each, and is answered in the card like
 * a question of an agent, as the owner asked on 2026-12-10; a note that asks them to act shows its words.
 */
export const LeftCard = memo(function LeftCard({
  id,
  left,
  text,
  open,
  answered,
  source = 'decider',
  again = false,
  carry = NONE,
  replyId = null,
  dropped = false,
  ended = false,
  onAnswers,
  onAnswerQuestion,
  onSignIn,
  page = null,
  onPage,
  goesOn = null,
  stays = null,
  onHold,
  at = null,
  over = NOT_OVER,
  elsewhere = null,
  pulls = NO_PULLS,
  foot = null,
}: {
  id: string
  left: CardLeft | null
  text: string
  /** Nothing came from the user after it, and its question waits. */
  open: boolean
  /** What the user answered to its question. */
  answered: string | null
  /** Who left the things: the Decider, or the agent in its status. */
  source?: CardSource
  /** The Decider left its things again at the end of a later turn, in a card below, which asks them now. */
  again?: boolean
  /** The cards whose things this one took on, with the answers given in them. */
  carry?: Carried[]
  /** The message after it that closed it: its own, when its answers went, also when the app did not hear back. */
  replyId?: string | null
  /** Its question is no longer asked, since its turn ended without an answer. */
  dropped?: boolean
  /** The user ended the work of the chat after it, so nobody waits for an answer. */
  ended?: boolean
  /** Sends the answers of the card to the agent, as one message with this id. */
  onAnswers?: SendsAnswers | undefined
  /** Answers the question that waits for it. */
  onAnswerQuestion?: ((decisionId: string, answer: string) => Promise<void>) | undefined
  /** Signs the login of the task in to an MCP server, by its name, until the signal ends that. */
  onSignIn?: SignsIn | undefined
  /** The page that the things are about, like mock-ups to choose from, and what previews it beside the chat. */
  page?: PageBeside | null
  onPage?: ((page: ShownPage) => void) | undefined
  /** When the task goes on without the user with some of these things, or with all, and what holds or hurries that. */
  goesOn?: GoesOn | null
  /** Why others wait for them all the same. Neither: nothing goes on there without them at all. */
  stays?: WaitsYours | null
  onHold?: HoldsAsks | undefined
  /** When it was asked. */
  at?: number | null
  /** What of it is over by now, by the places of its things. */
  over?: readonly (Over | null)[] | undefined
  /** They answered it in the chat of Vecdo Bot, in these words. */
  elsewhere?: { at: number; text: string } | null
  /** The pull requests of the task, as GitHub says. */
  pulls?: readonly TaskPull[] | undefined
  /** What can be done with all of its things at once, instead of an answer, at the end of the card while it asks. */
  foot?: ReactNode
}) {
  if (left === null) return <Words text={text} open={open} />
  return (
    <Things
      id={id}
      left={left}
      open={open}
      answered={answered}
      source={source}
      again={again}
      carry={carry}
      replyId={replyId}
      dropped={dropped}
      ended={ended}
      onAnswers={onAnswers}
      onAnswerQuestion={onAnswerQuestion}
      onSignIn={onSignIn}
      page={page}
      onPage={onPage}
      goesOn={goesOn}
      stays={stays}
      onHold={onHold}
      askedAt={at}
      over={over}
      elsewhere={elsewhere}
      pulls={pulls}
      foot={foot}
    />
  )
})

/** No cards to take answers from, the same each time, so that the memo of the card holds. */
const NONE: Carried[] = []
const NOT_OVER: readonly (Over | null)[] = []
const NO_PULLS: readonly TaskPull[] = []

/** That it is over, and since when, as it is read now. */
const overWords = ({ pulls, words }: Over): string =>
  pulls.length === 0
    ? words
    : pulls
        .map(({ name, state, at }) => {
          return state === 'merged'
            ? `${name} was merged ${atTime(at)}`
            : `${name} was closed ${atTime(at)}, without a merge`
        })
        .join(', and ')

/** The mark of how it is over: that of its pull request, or a check. */
const OverMark = ({ is }: Pick<Over, 'is'>) =>
  is === 'away' ? <Icon src={iconDone} size={12} /> : <PullMark pull={{ is }} />

/** What is over, above what is still asked. */
const OverLine = ({ over, title }: { over: Over; title?: string }) => (
  <p className={styles.over} title={title}>
    <OverMark is={over.is} />
    <span>{overWords(over)}</span>
  </p>
)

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
      {/* Who left it is no words of the things, like who asks on the card of a question: a copy leaves it out. */}
      {source === 'decider' && (
        <span className={styles.from} data-copy="skip">
          <Icon src={iconDecider} size={12} />
          The Decider
        </span>
      )}
      {source === 'agent' && (
        <span className={styles.from} data-copy="skip">
          The agent
        </span>
      )}
      {children}
    </div>
  )
}

/**
 * The things, one at a time. Each answer is kept, and the card goes on to the next thing without one; once every thing
 * has an answer, or was skipped, Send sends the answers to the agent together, in one message, and the card is one
 * quiet line that shows them again. A question that waits is answered at once; one that takes more than one option is answered in
 * its own card. The agent's points are optional: each can be skipped, and what is skipped is not sent.
 */
function Things({
  id,
  left,
  open,
  answered,
  source,
  again,
  carry,
  replyId,
  dropped,
  ended,
  onAnswers,
  onAnswerQuestion,
  onSignIn,
  page,
  onPage,
  goesOn,
  stays,
  onHold,
  askedAt,
  over,
  elsewhere,
  pulls,
  foot,
}: {
  id: string
  left: CardLeft
  open: boolean
  answered: string | null
  source: CardSource
  again: boolean
  carry: Carried[]
  replyId: string | null
  dropped: boolean
  ended: boolean
  onAnswers?: SendsAnswers | undefined
  onAnswerQuestion?: ((decisionId: string, answer: string) => Promise<void>) | undefined
  onSignIn?: SignsIn | undefined
  page: PageBeside | null
  onPage?: ((page: ShownPage) => void) | undefined
  goesOn: GoesOn | null
  stays: WaitsYours | null
  onHold?: HoldsAsks | undefined
  askedAt: number | null
  over: readonly (Over | null)[]
  elsewhere: { at: number; text: string } | null
  pulls: readonly TaskPull[]
  foot: ReactNode
}) {
  const { decisionId } = left
  // A point of the agent that the Decider left to the user keeps its link and its sign-in.
  const items = useMemo(() => withActions(left.items, carry), [left.items, carry])
  // Answers given in the cards that this one took on, like the agent's points or what the Decider left before, worked
  // out before it is first drawn, so that the words begun there are in their field at once.
  const [carried] = useState(() =>
    !decisionId && open && keptOf(id) === null && carry.length > 0 ? carriedAnswers(left, carry, keptOf) : null,
  )
  const stored = useKept(id)
  const kept = stored ?? (carried ? { ...carried, message: null, sent: false, at: 0 } : null)
  const count = items.length
  const optional = source === 'agent'
  /** What is over needs no answer, like what the user skipped. */
  const isOver = (n: number) => Boolean(over[n])
  const withOver = (all: Answers): Answers =>
    over.length === 0 ? all : Array.from({ length: count }, (_, n) => (isOver(n) ? SKIPPED : (all[n] ?? null)))
  const answers: Answers = decisionId ? [answered] : withOver(kept?.answers ?? [])
  /** The places of the things that are still asked. */
  const places = items.map((_, n) => n).filter((n) => !isOver(n))
  // The message with its answers came after it, also when the app did not hear back that it went.
  const wentOut = kept?.sent === true || (replyId !== null && kept?.message === replyId)
  const [handed] = useState(() => (open && carry.length > 0 ? focusFrom(left.items, carry) : null))
  /** With what the task goes on without the user, and why the rest waits for them, by the places of the things. */
  const alone = useMemo(
    () => unanswered({ goesOn, stays }, items, source, carry),
    [goesOn, stays, items, source, carry],
  )
  /** What waits for them is first where the rest goes on without them: they came for that. */
  const waitsFirst = goesOn === null ? undefined : [...alone.stays.keys()].find((n) => isOpen(answers, n))
  const [chosen, setAt] = useState(() => handed?.at ?? waitsFirst ?? nextOpen(answers, count, -1) ?? 0)
  // What is shown may be over while the card is on the screen.
  const at = isOver(chosen) ? (nextOpen(answers, count, chosen) ?? places[0] ?? chosen) : chosen
  // Words written there to change an answer are written on here.
  const [changing, setChanging] = useState<number | null>(() =>
    handed?.field && !isOpen(answers, handed.at) ? handed.at : null,
  )
  const [shown, setShown] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** The sign-ins that are open in the browser now, with what ends each, and why one did not work, by their places. */
  const [signing, setSigning] = useState<ReadonlyMap<number, AbortController>>(new Map())
  const [signProblems, setSignProblems] = useState<Record<number, string>>({})
  /** The turn whose things wait for the user now, because they said so or began to answer here. */
  const [holds, setHolds] = useState<string | null>(null)
  const card = useRef<HTMLElement>(null)
  /** What a sign-in that ends later needs to know then: that the card is there, still asks, and which thing it shows. */
  const alive = useRef(true)
  // Set again in the effect itself: React runs it twice in development (StrictMode), with its cleanup between.
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const asking = useRef(false)
  const shownNow = useRef(0)
  /** The card had the focus when it went quiet, which then goes to its Show. */
  const hadFocus = useRef(false)

  /** Sends the answers, once: one message at a time for the card, with the same id for the same words. */
  const send = async (all: Answers) => {
    // Everything skipped: nothing to send.
    if (answeredCount(all, count) === 0) return keep(id, { answers: all, sent: true })
    if (!onAnswers || !startSending(id)) return
    const words = answersMessage(left, all)
    const message = messageIdOf(keptOf(id), words, () => crypto.randomUUID())
    keep(id, { answers: all, message, words, failed: false })
    setBusy(true)
    try {
      await onAnswers(words, message)
      keep(id, { sent: true })
      setProblem(null)
    } catch (error) {
      // It waits for a click now, also after a reload: it never goes again by itself after a problem.
      keep(id, { failed: true })
      setProblem(messageOf(error))
      if (lostFocus(card.current)) focusIn(card.current, '[data-retry]')
    } finally {
      sent(id)
      setBusy(false)
    }
  }
  // What it took on is kept as its own, once, before the card is first seen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, before the card is first seen
  useLayoutEffect(() => {
    if (carried && keptOf(id) === null) keep(id, carried)
  }, [])
  // It takes the focus of the card it took on, which is gone now: in the field after the words, or the card itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when it is first drawn
  useLayoutEffect(() => {
    if (!handed || !lostFocus(null)) return
    const field = handed.field ? card.current?.querySelector('textarea') : null
    if (!field) return void card.current?.focus({ preventScroll: true })
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
  }, [])
  // Every thing has its answer and they were on their way, but the app was closed before it heard back: they go again
  // now, with the same id, which the engine keeps once. Never after a problem it heard of: then a click sends them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the card shows
  useEffect(() => {
    const now = keptOf(id)
    if (!open || decisionId || !now?.message || now.failed || wentOut) return
    const all = withOver(now.answers)
    if (cardState(all, count, now.sent) === 'ready' && answeredCount(all, count) > 0) void send(all)
  }, [])

  // On a page with the cards of other tasks, one press sends these answers with theirs. Not while they give another answer
  // here, or began to write one: what would go is the one before it, and that press is far from here.
  const changes = changing !== null || kept?.drafts?.some((words) => words?.trim()) === true
  const waitsForSend = open && !wentOut && !busy && !changes && !decisionId && onAnswers !== undefined
  useReady(id, waitsForSend && cardState(answers, count, false) === 'ready' ? () => void send(answers) : null)

  const item = items[at] ?? items[0]
  asking.current = open && !wentOut
  shownNow.current = at
  if (!item) return null
  // Everything was picked, then the user wrote a message instead of pressing Send.
  if (onAnswers && isUnsent({ open, again, left, replyId }, kept && { ...kept, answers })) {
    return (
      <Unsent
        items={items}
        answers={answers}
        problem={problem}
        busy={busy}
        onSend={() => void send(answers)}
        onDiscard={() => keep(id, { answers: [], drafts: [], message: null, words: null, failed: false })}
      />
    )
  }
  // The agent's points that were not answered here stay in its report, like in older chats: no card for them.
  if (optional && !open && !wentOut) return null
  const lastOver = open && !wentOut && places.length === 0 ? over.find((one) => one !== null) : null
  const away = !open && !wentOut && !again ? elsewhere : null
  if (lastOver || away) {
    const words = lastOver
      ? `${overWords(lastOver)}.`
      : `You wrote to it in the chat of Vecdo Bot ${atTime(away?.at ?? 0)}:`
    const rest = lastOver ? 'Nothing is asked any more.' : `“${quoteLine(away?.text ?? '')}”`
    return (
      <Quiet
        left={left}
        answers={[]}
        title={words}
        words={rest}
        mark={<OverMark is={lastOver?.is ?? 'away'} />}
        shown={shown}
        focus={hadFocus.current}
        onShow={() => setShown(!shown)}
        // Something else may still be open there, like another pull request.
        foot={lastOver && !decisionId ? foot : null}
      />
    )
  }
  if (!open || wentOut) {
    // Only what went to the agent counts as answered; what was only chosen here did not go.
    const given: Answers = decisionId ? answers : wentOut ? answers : []
    const skipped = skippedCount(given, count)
    const answer = decisionId ? answered : null
    return (
      <Quiet
        left={left}
        answers={given}
        words={quietWords(count, answeredCount(given, count), answer, {
          ...{ skipped, dropped, ended, again: again && !wentOut },
        })}
        shown={shown}
        // Not when it gave way: then the card below that asks its things takes the focus, when it had it.
        focus={hadFocus.current && !(again && !wentOut)}
        onShow={() => setShown(!shown)}
        // All of it skipped starts nothing, and something else may still be open there, like its pull request.
        foot={open && !decisionId && answeredCount(given, count) === 0 ? foot : null}
      />
    )
  }

  const state = cardState(answers, count, false)
  const canAnswer = decisionId ? onAnswerQuestion !== undefined : onAnswers !== undefined
  const goesAlone = goesOn !== null && holds !== goesOn.turnId ? goesOn : null
  /** Nothing goes on here any more until the user has answered. */
  const wait = async () => {
    if (!goesAlone || !onHold) return
    setHolds(goesAlone.turnId)
    try {
      await onHold('wait', goesAlone.turnId)
    } catch (error) {
      // Then it still goes on, and the card says so.
      if (alive.current) setHolds(null)
      throw error
    }
  }
  /**
   * What the line under the things says. While nothing goes on, why the thing that is shown waits, but for one that only
   * they can do: its button says that already. `null`: in a task that asks first, where all waits, nothing is said of it.
   */
  const why = alone.stays.get(at) ?? null
  const goesWith = goesAlone ? (alone.goes.get(at) ?? null) : null
  const named = item.options.some(({ label }) => label === goesWith) ? null : goesWith
  const next: WhatNext | null = goesAlone
    ? { is: 'goes', at: goesAlone.at, went: alone.goes.size, all: count, named }
    : holds !== null || (why !== null && why !== 'hands')
      ? { is: 'waits', why: why ?? 'said' }
      : null
  /** Who has begun to answer wants to end it: the task does not go on under their hands. */
  const begins = () => void wait().catch(() => {})
  /** Keeps the focus in the card when what had it is gone with the thing before, like a button of its options. */
  const keepFocus = () =>
    requestAnimationFrame(() => {
      const element = card.current
      if (element && !element.contains(document.activeElement)) element.focus({ preventScroll: true })
    })
  /**
   * Answers a thing by its place: the one shown, or one whose sign-in ended while another was shown. Picking only
   * picks, as the owner asked on 2026-12-17: when everything has its answer they wait for Send, so that a click by
   * mistake is not sent. Words that the user ended with Return go, and so does a sign-in that was all there was to do.
   */
  const answerAt = (place: number, answer: string, how: 'picked' | 'written' | 'signIn') => {
    setProblem(null)
    hadFocus.current = card.current?.contains(document.activeElement) ?? false
    if (decisionId) {
      setBusy(true)
      void onAnswerQuestion?.(decisionId, answer)
        .catch((error: unknown) => setProblem(messageOf(error)))
        .finally(() => setBusy(false))
      return
    }
    begins()
    // From the store, which a second click in the same moment already sees.
    const before = keptOf(id)
    const all = withOver(Array.from({ length: count }, (_, n) => (n === place ? answer : (before?.answers[n] ?? null))))
    // Everything skipped closes the card, with nothing to send.
    const goes = how === 'written' || (how === 'signIn' && count === 1) || answeredCount(all, count) === 0
    const drafts = [...(before?.drafts ?? [])]
    drafts[place] = ''
    keep(id, { answers: all, drafts })
    // Another thing shows, which stays.
    if (place !== shownNow.current) return
    setChanging(null)
    const next = nextOpen(all, count, place)
    if (next === null && goes) return void send(all)
    if (next !== null) setAt(next)
    if (hadFocus.current) keepFocus()
  }
  /**
   * Signs the login of the task in to a server that a thing asks for. It is the card's, not its buttons': going to
   * another thing meanwhile keeps it, and when it ends the thing it was for is answered, only while the card still asks
   * and nobody answered it otherwise. One that the user cancelled did not fail, and where it worked in that moment its
   * answer waits for Send.
   */
  const signInFor = (place: number, server: string) => {
    if (!onSignIn || signing.has(place)) return
    const stop = new AbortController()
    setSigning((now) => new Map(now).set(place, stop))
    setSignProblems(({ [place]: _, ...rest }) => rest)
    const done = () => setSigning((now) => new Map([...now].filter(([other]) => other !== place)))
    onSignIn(server, stop.signal).then(
      () => {
        if (!alive.current) return
        done()
        if (asking.current && isOpen(keptOf(id)?.answers ?? [], place))
          answerAt(place, `Signed in to ${server}`, stop.signal.aborted ? 'picked' : 'signIn')
      },
      (error: unknown) => {
        if (!alive.current) return
        done()
        if (!stop.signal.aborted) setSignProblems((now) => ({ ...now, [place]: messageOf(error) }))
      },
    )
  }
  const cancelSignIn = (place: number) => {
    signing.get(place)?.abort()
    setSigning((now) => new Map(now)) // which shows it
  }
  const draft = (words: string) => {
    begins()
    const drafts = [...(keptOf(id)?.drafts ?? [])]
    drafts[at] = words
    keep(id, { drafts })
  }
  const go = (to: number) => {
    setChanging(null)
    setAt(to)
  }
  const move = (step: number) => go(places[(places.indexOf(at) + step + places.length) % places.length] ?? at)
  // ← and → go through the things while the card has the focus, but not while words are written in it. On a dot, the
  // focus goes with them to the dot of the thing shown.
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (places.length < 2 || event.target instanceof HTMLTextAreaElement) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const onDot = event.target instanceof HTMLElement && event.target.dataset.dot !== undefined
      move(event.key === 'ArrowLeft' ? -1 : 1)
      if (onDot)
        requestAnimationFrame(() =>
          card.current?.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ focusVisible: true }),
        )
      else keepFocus()
    }
  }
  const answer = isOpen(answers, at) ? null : (answers[at] ?? null)
  const about = pullsIn(item, pulls)
  const old = about.find(({ pull }) => pull.asOf !== undefined)?.pull.asOf
  // What is over of what it asks, where it asks something besides: that is told once, also beside another thing.
  const overToo = about.flatMap(({ pull: { is, at: since }, name }): Over[] => {
    const isTold = over.some((one) => one?.pulls.some((pull) => pull.name === name))
    return isTold || (is !== 'merged' && is !== 'closed')
      ? []
      : [{ is, pulls: [{ name, state: is, at: since }], words: '' }]
  })
  // A question that takes more than one option: its own card lets the user pick them, here they are only read.
  const isOnlyRead = decisionId !== null && left.multiple === true
  return (
    <section
      ref={card}
      className={optional ? styles.optional : styles.open}
      aria-label={LEFT_TITLE}
      // For the card that takes it on, if it gives way while it has the focus: which card, at which thing.
      data-left={id}
      data-place={at}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrows go through its things when it has the focus
      tabIndex={0}
      onKeyDown={keys}
    >
      <Head source={source}>
        {askedAt !== null && (
          <span className={styles.asked} data-copy="skip">
            Asked {atTime(askedAt)}
          </span>
        )}
        {places.length > 1 && (
          <span className={styles.pager} data-copy="skip">
            <button type="button" className={styles.pagerButton} aria-label="Previous" onClick={() => move(-1)}>
              <Icon src={iconPrevious} size={14} />
            </button>
            <Dots items={items} places={places} answers={answers} at={at} alone={goesAlone ? alone : null} onGo={go} />
            <button type="button" className={styles.pagerButton} aria-label="Next" onClick={() => move(1)}>
              <Icon src={iconNext} size={14} />
            </button>
          </span>
        )}
      </Head>
      {over.map(
        // biome-ignore lint/suspicious/noArrayIndexKey: the things of a card never move
        (one, n) => one && <OverLine key={n} over={one} title={withoutTaskLinks(items[n]?.what ?? '')} />,
      )}
      {overToo.map((one) => (
        <OverLine key={one.pulls[0]?.name} over={one} />
      ))}
      {old !== undefined && (
        <p className={styles.old}>
          <Icon src={iconProblem} size={12} colour="currentColor" />
          <span>GitHub has not answered since {atTime(old).replace(/^(?:at|on) /, '')}, so this may be old.</span>
        </p>
      )}
      <p className={styles.what}>
        {goesAlone && alone.stays.has(at) && (
          <span className={styles.waits} data-copy="skip">
            <GoesOnMark is="waits" says={waitsWhyWords(alone.stays.get(at) ?? null)} />
          </span>
        )}
        {withTasks(item.what)}
      </p>
      {item.why && (
        <p className={styles.why}>
          <Linked text={`Why it is yours: ${item.why}`} />
        </p>
      )}
      {page && <PageRow beside={page} onPage={onPage ?? null} />}
      {isOnlyRead ? (
        <Elsewhere item={item} />
      ) : answer !== null && changing !== at ? (
        <p className={styles.answered} role="status">
          <Icon src={iconDone} size={12} />
          <span className={styles.answeredText}>
            {answer === SKIPPED ? 'Skipped' : 'Answered: '}
            {answer !== SKIPPED && <span className={styles.answer}>{answer}</span>}
          </span>
          {!decisionId && (
            // Not while the answers go: a change then would not go with them.
            <button
              type="button"
              className={styles.change}
              data-copy="skip"
              disabled={busy}
              onClick={() => {
                setChanging(at)
                // The button is gone with the answer: the first choice of the thing takes the focus.
                focusIn(card.current, '[data-choice], textarea')
              }}
            >
              Change
            </button>
          )}
        </p>
      ) : (
        <>
          <Actions
            item={item}
            signing={signing.get(at)?.signal ?? null}
            problem={signProblems[at] ?? null}
            onSignIn={onSignIn ? (server) => signInFor(at, server) : null}
            onCancel={() => cancelSignIn(at)}
          />
          <Choices
            key={at}
            item={item}
            disabled={!canAnswer || busy}
            draft={kept?.drafts?.[at] ?? ''}
            onDraft={draft}
            onChoose={(answer, how) => answerAt(at, answer, how)}
            onSkip={optional ? () => answerAt(at, SKIPPED, 'picked') : null}
            goesWith={goesAlone && goesWith !== null ? { answer: goesWith, at: goesAlone.at } : null}
          />
        </>
      )}
      {problem && (
        <p className={styles.problem} role="alert" data-copy="skip">
          {problem}
        </p>
      )}
      {!decisionId && state !== 'ready' && next && onHold && (
        <GoesOnLine
          next={next}
          onWait={() => {
            // Its button is gone with what it holds.
            keepFocus()
            return wait()
          }}
          onGoOn={async () => {
            if (goesAlone) await onHold('goOn', goesAlone.turnId)
          }}
        />
      )}
      {!decisionId && state === 'ready' && !busy && (
        // Every thing has its answer, but they have not gone yet: they go with this, also again after a problem. At the
        // right and with nothing under it, as the owner asked on 2026-12-19; what happens then is said on the button.
        <div className={styles.go} data-copy="skip">
          <span className={styles.readyWords}>Not sent yet</span>
          <button
            type="button"
            className={styles.send}
            title={left.next}
            data-retry
            // It may come where the answer was just picked: the second click of a double click does not send it.
            onClick={(event) => {
              if (!isSecondHalf(event)) void send(answers)
            }}
          >
            {problem || kept?.failed ? 'Try again' : count > 1 ? 'Send the answers' : 'Send the answer'}
          </button>
        </div>
      )}
      {/* Not under Send: who has answered all of it wants it to go. */}
      {foot && state !== 'ready' && (
        <div className={styles.foot} data-copy="skip">
          {foot}
        </div>
      )}
    </section>
  )
}

/** What was picked in a card that a message of the user closed before it was sent: what it is, and Send or Discard. */
function Unsent({
  items,
  answers,
  problem,
  busy,
  onSend,
  onDiscard,
}: {
  items: CardItem[]
  answers: Answers
  problem: string | null
  busy: boolean
  onSend: () => void
  onDiscard: () => void
}) {
  const count = answeredCount(answers, items.length)
  return (
    <section className={styles.unsent} aria-label={LEFT_TITLE} data-copy="skip">
      <p className={styles.readyWords}>
        {count === 1 ? 'Your answer was not sent' : `Your ${count} answers were not sent`}
      </p>
      <ol className={styles.list}>
        {items.map((item, n) => {
          const answer = isOpen(answers, n) ? null : (answers[n] ?? null)
          if (answer === null || answer === SKIPPED) return null
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the things of a note never move
            <li key={n} className={styles.listItem}>
              <span className={styles.listWhat}>{withTasks(item.what)}</span>
              <span className={styles.listAnswer}>{answer}</span>
            </li>
          )
        })}
      </ol>
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.ready}>
        <button type="button" className={styles.send} disabled={busy} onClick={onSend}>
          {problem ? 'Try again' : count === 1 ? 'Send the answer' : 'Send the answers'}
        </button>
        <button type="button" className={styles.change} disabled={busy} onClick={onDiscard}>
          Discard
        </button>
      </div>
    </section>
  )
}

/** The options of a question that takes more than one, which its own card below lets the user pick. */
function Elsewhere({ item }: { item: CardItem }) {
  return (
    <>
      <ul className={styles.readOptions}>
        {item.options.map((option) => (
          <li key={option.label} className={styles.readOption}>
            <span className={styles.optionLabel}>{option.label}</span>
            {option.leaning && <span className={styles.recommended}>{recommendedOf(item)}</span>}
            {option.means && <span className={styles.means}>{option.means}</span>}
          </li>
        ))}
      </ul>
      {item.leaning !== null && item.reason && (
        <p className={styles.reason}>
          <Icon src={iconDecider} size={12} />
          <span>
            <Linked text={item.reason} />
          </span>
        </p>
      )}
      <p className={styles.elsewhere} data-copy="skip">
        More than one can be chosen: pick them in the question below.
      </p>
    </>
  )
}

/**
 * What Vecdo does for a point right there: opens its link, like a pull request, and signs the login of the task in to an
 * MCP server that the point asks for, which then answers it.
 */
function Actions({
  item,
  signing,
  problem,
  onSignIn,
  onCancel,
}: {
  item: CardItem
  /** Its sign-in, while that is open in the browser or ends. */
  signing: AbortSignal | null
  /** Why its sign-in did not work. */
  problem: string | null
  onSignIn: ((server: string) => void) | null
  onCancel: () => void
}) {
  const { url, signIn } = item
  if (!url && !(signIn && onSignIn)) return null
  return (
    <div className={styles.actions} data-copy="skip">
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
        <>
          <button
            type="button"
            className={styles.action}
            // Not `disabled`, which would take the keys away from it.
            aria-disabled={signing?.aborted ? true : undefined}
            onClick={(event) => {
              // The second click of a double click neither cancels what the first one began nor begins it again.
              if (event.detail > 1) return
              if (signing) onCancel()
              else onSignIn(signIn)
            }}
          >
            {!signing ? `Sign in to ${signIn}` : signing.aborted ? 'Cancelling…' : 'Cancel'}
          </button>
          {/* It is there before it says something, so that who hears the screen hears what comes into it. */}
          <span role="status">{signing && <StateMark is="asks" label={`Signing in to ${signIn}…`} />}</span>
        </>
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
  places,
  answers,
  at,
  alone,
  onGo,
}: {
  items: CardItem[]
  /** The places of those that are still asked. */
  places: readonly number[]
  answers: Answers
  at: number
  /** What becomes of the things that nobody answers. `null`: nothing goes on without the user. */
  alone: Unanswered | null
  onGo: (to: number) => void
}) {
  const open = (n: number) => {
    const answer = alone?.goes.get(n)
    if (answer) return `Goes on with ${answer}`
    return alone?.stays.has(n) ? 'Waits for you' : 'No answer yet'
  }
  const shown = places.indexOf(at)
  const { start, end } = dotsOf(places.length, shown)
  return (
    <fieldset className={styles.dots} aria-label={`${shown + 1} of ${places.length}`}>
      {start > 0 && <span className={styles.more}>+{start}</span>}
      {places.slice(start, end).flatMap((n, offset) => {
        const item = items[n]
        if (!item) return []
        const number = start + offset + 1
        const answer = isOpen(answers, n) ? null : (answers[n] ?? null)
        const state = answer !== null ? answerWords(answer) : n === at ? 'Shown now' : open(n)
        return (
          <button
            key={n}
            type="button"
            className={styles.dot}
            data-dot
            data-at={n === at ? '' : undefined}
            data-answered={answer && answer !== SKIPPED ? '' : undefined}
            data-skipped={answer === SKIPPED ? '' : undefined}
            aria-label={`${number}. ${withoutTaskLinks(item.what)}. ${state}`}
            aria-current={n === at ? 'step' : undefined}
            onClick={() => onGo(n)}
          >
            <span className={styles.dotMark} />
            <span className={styles.tip} aria-hidden>
              <span className={styles.tipWhat}>
                {number}. {withoutTaskLinks(item.what)}
              </span>
              <span className={styles.tipState}>{state}</span>
            </span>
          </button>
        )
      })}
      {end < places.length && <span className={styles.more}>+{places.length - end}</span>}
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
  draft,
  onDraft,
  onChoose,
  onSkip,
  goesWith,
}: {
  item: CardItem
  disabled: boolean
  /** What the user started to write for it, kept like a draft while they go to another thing or task. */
  draft: string
  onDraft: (words: string) => void
  onChoose: (answer: string, how: 'picked' | 'written') => void
  onSkip: (() => void) | null
  /** With which option the task goes on without the user, and when. */
  goesWith: { answer: string; at: number } | null
}) {
  const [words, setWords] = useState(draft)
  const own = () => {
    const answer = words.trim()
    if (!answer || disabled) return
    onChoose(answer, 'written')
    setWords('')
  }
  const choices = choicesOf(item)
  return (
    <>
      {choices.length > 0 && (
        // What the user can choose is part of the thing: copied, its options are points, like those of a question.
        <div className={styles.options} data-copy="list">
          {choices.map((option) => (
            <button
              key={option.label}
              type="button"
              className={styles.option}
              data-choice
              // Copied with more of the card, an option is one point as the card shows it, with what it means.
              data-copy-text={optionWords(option, item)}
              disabled={disabled}
              // The next thing takes its place at once: the second half of a double click is no answer to that.
              onClick={(event) => {
                if (!isSecondHalf(event)) onChoose(option.label, 'picked')
              }}
            >
              <span className={styles.optionTop}>
                <span className={styles.optionLabel}>{option.label}</span>
                {option.leaning && <span className={styles.recommended}>{recommendedOf(item)}</span>}
                {option.label === goesWith?.answer && (
                  <GoesOnMark is="goes" says={`Goes on with this ${goesOnWhen(goesWith.at)}`} />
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
      <div className={styles.ownRow} data-copy="skip">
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
            onChange={(event) => {
              setWords(event.target.value)
              onDraft(event.target.value)
            }}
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
          <button
            type="button"
            className={styles.skip}
            disabled={disabled}
            onClick={(event) => {
              if (!isSecondHalf(event)) onSkip()
            }}
          >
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
  title = LEFT_TITLE,
  words,
  mark = <Icon src={iconDone} size={12} />,
  shown,
  focus,
  onShow,
  foot,
}: {
  left: CardLeft
  answers: Answers
  /** What is said first, where that is not what the card was. */
  title?: string
  words: string
  mark?: ReactNode
  shown: boolean
  /** The card had the focus when it went quiet: its Show takes it, so that it is not lost. */
  focus: boolean
  onShow: () => void
  /** As at the end of the whole card. */
  foot: ReactNode
}) {
  const show = useRef<HTMLButtonElement>(null)
  // Only when the focus was lost with the card: not when the user went on to write meanwhile, like in the composer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the card goes quiet
  useEffect(() => {
    if (focus && lostFocus(null)) show.current?.focus({ preventScroll: true })
  }, [])
  return (
    <section className={styles.quiet} aria-label={LEFT_TITLE}>
      {/* Copied, the line is what became of the things, without Show, which is none of its words either. */}
      <div
        className={styles.quietLine}
        role="status"
        data-copy-text={title === LEFT_TITLE ? `${title} · ${words}` : `${title} ${words}`}
      >
        {mark}
        <span className={styles.quietTitle}>{title}</span>
        <span className={styles.quietWords}>{title === LEFT_TITLE ? `· ${words}` : words}</span>
        <button
          ref={show}
          type="button"
          className={styles.show}
          aria-expanded={shown}
          data-copy="skip"
          onClick={onShow}
        >
          {shown ? 'Hide' : 'Show'}
        </button>
        {foot && (
          <span className={styles.quietFoot} data-copy="skip">
            {foot}
          </span>
        )}
      </div>
      {shown && (
        <ol className={styles.list}>
          {left.items.map((item, n) => {
            const answer = isOpen(answers, n) ? null : (answers[n] ?? null)
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: the things of a note never move
              <li key={n} className={styles.listItem}>
                <span className={styles.listWhat}>{withTasks(item.what)}</span>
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
