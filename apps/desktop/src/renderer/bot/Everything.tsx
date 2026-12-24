import type { ChatEvent, VecdoBot } from '@vecdo/protocol'
import { type ContextType, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { Button } from '../parts/parts.tsx'
import type { EngineData } from '../state/engine-state.ts'
import { useEveryMinute } from '../state/same.ts'
import { MEANT_MS } from '../voice/presses.ts'
import board from './Board.module.css'
import { BotMark } from './BotMark.tsx'
import styles from './Everything.module.css'
import {
  ALLOWS,
  backWords,
  bannerWords,
  Everything,
  type EverythingNow,
  endWord,
  firstOfAll,
  fullWords,
  HAND,
  type Handed,
  MERGES,
  neverWords,
  sinceWords,
  stillHanded,
  TITLE,
  takenWords,
  whatWords,
} from './everything.ts'
import rows from './HandOver.module.css'
import { HandRow } from './HandRows.tsx'
import { HowLongPick } from './HowLongPick.tsx'
import { HandOvers, type HowLong, untilOf } from './hand-overs.ts'
import card from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'

// "Hand over everything, and stop asking me" on the screen: the card in the chat of Vecdo Bot, the same as a dialog for
// where the user finds it without the chat, the banner while it is so, and its place on the board. It is the most that
// they can hand over, so it begins and changes only with a press of one button, right after what that means was read.

/** What the user hands over, for all that is inside: one by one (`each`), and everything at once. */
export function AllHandOvers({
  each,
  everything,
  children,
}: {
  each: ContextType<typeof HandOvers>
  everything: EverythingNow | null
  children: ReactNode
}) {
  return (
    <HandOvers value={each}>
      <Everything value={everything}>{children}</Everything>
    </HandOvers>
  )
}

/**
 * Whether it stands there for long enough that a press is meant for it, and not for what was there before, like a row of
 * a menu that was clicked twice. The same once it says anew what the press does, like that a bot which Vecdo stopped
 * answers again with it: a press in that moment was meant for the words before.
 */
function useSettled({ way, merges, full }: EverythingNow): boolean {
  const says = [way, merges, ...full].join()
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(says), MEANT_MS)
    return () => clearTimeout(timer)
  }, [says])
  return settled === says
}

/** How it stands by the clock, drawn again every minute and right when its time is over. */
export function useHanded(here: EverythingNow | null): { now: number; handed: Handed | null } {
  useEveryMinute()
  const until = here?.handed?.until ?? null
  const [, setOver] = useState<number | null>(null)
  useEffect(() => {
    if (until === null) return
    // A little after it, because a timer can come a moment early.
    const timer = setTimeout(() => setOver(until), Math.max(0, until - Date.now()) + 50)
    return () => clearTimeout(timer)
  }, [until])
  const now = Date.now()
  return { now, handed: stillHanded(here?.handed, now) }
}

/** What it means, the same on the card and in the dialog. */
function Rows({ here, picked }: { here: EverythingNow; picked: ReactNode }) {
  const full = fullWords(here.full)
  return (
    <dl className={rows.rows}>
      {here.way && <HandRow name="Right now">{here.way}</HandRow>}
      <HandRow name="What">{whatWords(here)}</HandRow>
      <HandRow name="How long" wide>
        {picked}
      </HandRow>
      <HandRow name="It allows">{ALLOWS}</HandRow>
      {here.merges && <HandRow name="Also">{MERGES}</HandRow>}
      <HandRow name="Never does">{neverWords(here.merges)}</HandRow>
      {full && <HandRow name="Full access">{full}</HandRow>}
    </dl>
  )
}

/**
 * In the chat of Vecdo Bot: the user asked it to lead everything and not to be asked. From the bot only the time is on
 * it, which it read in their words and which they see and can change here. Only the press of its button hands anything
 * over, which their app signs. Only the newest of these cards asks, and none that the user passed over.
 */
export function EverythingCard({
  until = null,
  text,
  passed = false,
  last = true,
}: {
  /** The time that the user named, `null` when they named none. */
  until?: number | null | undefined
  /** All of it in words, for where nothing can be handed over. */
  text: string
  /** The user wrote something of their own after it, or it was handed over since. */
  passed?: boolean
  /** No later card asks the same. */
  last?: boolean
}) {
  const here = useContext(Everything)
  const { now, handed } = useHanded(here)
  const { busy, problem, say } = useSaying()
  /** Whether it asks, by what the user did with it in this window. `null`: nothing yet. */
  const [asks, setAsks] = useState<boolean | null>(null)
  if (!here) return <p className={card.line}>{text}</p>
  if (handed) {
    return (
      <div className={card.line}>
        <span className={card.chip}>handed over</span>
        <span className={card.words}>Vecdo Bot leads everything {endWord(handed, now)}, and does not ask you.</span>
      </div>
    )
  }
  if (last && (asks ?? !passed)) {
    return (
      <Asking
        here={here}
        asked={until}
        now={now}
        busy={busy}
        problem={problem}
        onHand={(ends) =>
          say(async () => {
            await here.hand(ends)
            // Once it was handed over it does not ask again by itself, also not when that is over.
            setAsks(false)
          })
        }
        onLeave={() => setAsks(false)}
      />
    )
  }
  return (
    <div className={card.line}>
      <span className={card.words}>
        Vecdo Bot does not lead everything, and you are asked as before.
        {!last && <span className={card.state}> The card was shown again below.</span>}
      </span>
      {last && (
        <span className={card.back} data-copy="skip">
          <Button look="ghost" onClick={() => setAsks(true)}>
            Show the card
          </Button>
        </span>
      )}
    </div>
  )
}

/** The card as long as it asks. */
function Asking({
  here,
  asked,
  now,
  busy,
  problem,
  onHand,
  onLeave,
}: {
  here: EverythingNow
  asked: number | null
  /** What is signed is the time that stands there, so it is of the same moment. */
  now: number
  busy: boolean
  problem: string | null
  onHand: (until: number | null) => void
  onLeave: () => void
}) {
  const settled = useSettled(here)
  const [picked, setPicked] = useState<HowLong | null>(null)
  const how = picked === null || picked === 'asked' ? firstOfAll(asked, now) : picked
  return (
    <section className={card.card} aria-label={TITLE}>
      <span className={card.asks}>Hand over?</span>
      <p className={card.title}>{TITLE}</p>
      <Rows here={here} picked={<HowLongPick value={how} now={now} asked={asked} onChange={setPicked} />} />
      {problem && <p className={card.problem}>{problem}</p>}
      <div className={card.foot} data-copy="skip">
        <Button look="ghost" disabled={busy} onClick={onLeave}>
          Not now
        </Button>
        <Button
          disabled={busy || !settled || !here.on || how === null}
          title={here.on ? undefined : 'Vecdo Bot is off'}
          // The second of a double click is of the first: that was on something under it, which folded then and moved it.
          onClick={({ detail }) => how && detail < 2 && onHand(untilOf(how, now, asked))}
        >
          {HAND}
        </Button>
      </div>
    </section>
  )
}

/**
 * The same as a dialog, from the board, a menu or the settings. While everything is handed over it only asks how long.
 * When that ends while it is open, it is the whole question again, so that nothing begins without what it means.
 */
export function HandEverything({ here, onClose }: { here: EverythingNow; onClose: () => void }) {
  const { now, handed } = useHanded(here)
  // Once it asks that it stays so: the engine says that it is handed over before the answer that closes the dialog.
  const [begins, setBegins] = useState(handed === null)
  if (!begins && handed === null) setBegins(true)
  return begins || handed === null ? (
    <Begin here={here} now={now} onClose={onClose} />
  ) : (
    <Change here={here} handed={handed} now={now} onClose={onClose} />
  )
}

function Begin({ here, now, onClose }: { here: EverythingNow; now: number; onClose: () => void }) {
  const settled = useSettled(here)
  const [how, setHow] = useState<HowLong | null>(firstOfAll(null, now))
  return (
    <Confirm
      title={TITLE}
      action={HAND}
      cancel="Not now"
      look="primary"
      enter="cancel"
      ready={settled && here.on && how !== null}
      onConfirm={async () => how && (await here.hand(untilOf(how, now)))}
      onClose={onClose}
    >
      <Rows here={here} picked={<HowLongPick value={how} now={now} onChange={setHow} />} />
      <p>You can take it back at any time, all of it at once or one task alone.</p>
    </Confirm>
  )
}

function Change({
  here,
  handed,
  now,
  onClose,
}: {
  here: EverythingNow
  handed: Handed
  now: number
  onClose: () => void
}) {
  const settled = useSettled(here)
  // Where a time counts already, the user chooses another one: none stands there chosen as if it were that one.
  const [how, setHow] = useState<HowLong | null>(handed.until === null ? 'open' : null)
  return (
    <Confirm
      title="How long does Vecdo Bot lead everything?"
      action="Change"
      look="primary"
      enter="cancel"
      ready={settled && how !== null}
      onConfirm={async () => how && (await here.hand(untilOf(how, now)))}
      onClose={onClose}
    >
      <p>Now {endWord(handed, now)}, and you are not asked meanwhile.</p>
      <HowLongPick value={how} now={now} onChange={setHow} />
    </Confirm>
  )
}

/** What "Take everything back" does. It asks nothing first, and says where it stands what went wrong. */
export const BACK = 'All of it is yours again at once, also what you handed over one by one. Tasks work on as your own.'
const notBack = (problem: string) => `It is not taken back: ${problem}`

/**
 * Over the chat of Vecdo Bot while everything is handed over: how it stands, how long, and "Take everything back". It is
 * gone right when the time is over. After it was taken back here it says what is so now, until the user closes that.
 */
export function EverythingBanner({
  bot,
  data: { projects, workspaces, pause },
  led,
}: {
  bot: VecdoBot
  data: Pick<EngineData, 'projects' | 'workspaces' | 'pause'>
  /** The workspaces of the tasks that the bot leads. */
  led: ReadonlySet<string>
}) {
  const here = useContext(Everything)
  const { now, handed } = useHanded(here)
  const { busy, problem, say } = useSaying()
  /** What the user took back here, by when it was handed over. */
  const [back, setBack] = useState<number | null>(null)
  const newest = useRef<number | null>(null)
  if (handed) newest.current = handed.at
  if (!here) return null
  if (!handed) {
    if (back === null || back !== newest.current) return null
    const left = workspaces.filter(({ id, archivedAt }) => archivedAt === null && led.has(id)).length
    const { strong, rest } = backWords(left)
    return (
      <div className={styles.banner} role="status" data-bot="taken-back">
        <span className={styles.words}>
          <span className={styles.strong}>{strong}.</span> {rest}
        </span>
        <Button look="ghost" onClick={() => setBack(null)}>
          OK
        </Button>
      </div>
    )
  }
  const taken = takenWords(handed, projects, workspaces)
  const { strong, rest } = bannerWords(bot, handed, { paused: pause.all !== null, taken, now })
  const takeBack = async () => {
    await here.takeBack()
    setBack(handed.at)
  }
  return (
    <section className={styles.banner} aria-label="Everything is handed over" data-bot="everything">
      <BotMark />
      <span className={styles.words}>
        {/* Only what changes seldom is read out, not every minute how long it still is. */}
        <span className={styles.strong} role="status">
          {strong}
        </span>{' '}
        {rest}
        {problem && (
          <span className={styles.problem} role="alert">
            {` ${notBack(problem)}`}
          </span>
        )}
      </span>
      <Button look="ghost" disabled={busy} onClick={here.ask}>
        Change how long…
      </Button>
      <Button look="secondary" disabled={busy} title={BACK} onClick={() => say(takeBack)}>
        {problem ? 'Try again' : 'Take everything back'}
      </Button>
    </section>
  )
}

/** On the board, first of what is handed over: everything with until when, or the button with which it begins. */
export function EverythingOnBoard() {
  const here = useContext(Everything)
  const { now, handed } = useHanded(here)
  const { busy, problem, say } = useSaying()
  if (!here?.on) return null
  if (!handed) {
    return (
      <span className={styles.offer}>
        <Button look="ghost" title="Every task of every project, and you are not asked" onClick={here.ask}>
          Hand over everything…
        </Button>
      </span>
    )
  }
  return (
    <div className={board.handed}>
      <button type="button" className={board.handedWhat} title="Change how long…" onClick={here.ask}>
        <span className={board.handedName}>Everything</span>
        <span className={board.handedUntil}>{problem ? notBack(problem) : endWord(handed, now)}</span>
      </button>
      <Button
        look="ghost"
        disabled={busy}
        aria-label="Take everything back"
        title={BACK}
        onClick={() => say(here.takeBack)}
      >
        {problem ? 'Try again' : 'Take back'}
      </Button>
    </div>
  )
}

type Said = Extract<ChatEvent['event'], { type: 'handed' }>

/**
 * In the chat of Vecdo Bot, what Vecdo says of everything that was handed over: that its time is nearly over, or over,
 * and every seven days that it still is. The last of these lines has the button for what the user may want then, and says
 * when it is not so any more.
 */
export function EverythingLine({ did, text, last }: Pick<Said, 'did' | 'text'> & { last: boolean }) {
  const here = useContext(Everything)
  const { now, handed } = useHanded(here)
  const { busy, problem, say } = useSaying()
  const since = here && last ? sinceWords(did, handed, now) : null
  const offers = here?.on && last && since === null
  return (
    <div className={card.line}>
      <span className={card.chip}>handed over</span>
      <span className={card.words}>
        {text}
        {(problem ?? since) && <span className={card.state}> {problem ? notBack(problem) : since}</span>}
      </span>
      {offers && (did !== 'ended' || !handed) && (
        <span className={card.back} data-copy="skip">
          {did === 'week' ? (
            <Button look="ghost" disabled={busy} title={BACK} onClick={() => say(here.takeBack)}>
              {problem ? 'Try again' : 'Take everything back'}
            </Button>
          ) : (
            <Button look="ghost" onClick={here.ask}>
              {did === 'ended' ? 'Hand over again…' : 'Change how long…'}
            </Button>
          )}
        </span>
      )}
    </div>
  )
}
