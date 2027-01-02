import {
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import iconCheck from '../assets/icon-check-16.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconMic from '../assets/icon-mic.svg'
import iconMicOff from '../assets/icon-mic-off.svg'
import iconPause from '../assets/icon-pause-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import iconWave from '../assets/icon-wave.svg'
import { Icon } from '../parts/parts.tsx'
import { useAtEnd } from '../task/at-end.ts'
import { type Voice, VoiceContext } from './context.ts'
import { Bars, Clock, Trouble } from './parts.tsx'
import { aboutOf, pressOf, resultOf, secondsLeft, waitsFor } from './plan.ts'
import { watchSeen } from './seen.ts'
import type { Act, Place, Talk, TalkControl, TalkState } from './talk-control.ts'
import styles from './Voice.module.css'

// Talk as the owner chose it on 2026-12-23: a button beside the microphone (A1), and a card over the message box that
// shows what is said, and the exact words of what it is about to do, for some seconds, with Cancel (B2).

const NOTHING: TalkState = { talk: null, place: null }
const NEVER = () => () => {}

/** A part of what Talk shows, drawn again only when that part changes: the voice brings new words all the time. */
const useTalkPart = <T,>(talk: TalkControl | null, part: (state: TalkState) => T): T =>
  useSyncExternalStore(talk?.subscribe ?? NEVER, () => part(talk?.state() ?? NOTHING))

const runs = ({ talk }: TalkState) => talk !== null && talk.phase !== 'over'

/** Talk in a composer: its button, and the card while it shows there. `off`: this composer sends nothing. */
export function useTalk(
  composer: RefObject<HTMLElement | null>,
  { off }: { off: boolean },
): { card: ReactNode; button: ReactNode } | null {
  const voice = useContext(VoiceContext)
  const talk = off ? null : (voice?.control.talk ?? null)
  const [place, setPlace] = useState<Place | null>(null)
  useLayoutEffect(() => {
    if (!talk) return
    const made: Place = { element: () => composer.current }
    setPlace(made)
    const leave = talk.stand(made)
    return () => {
      setPlace(null)
      leave()
    }
  }, [talk, composer])
  const live = useTalkPart(talk, runs)
  const here = useTalkPart(talk, (state) => place !== null && state.talk !== null && state.place === place)
  if (!voice || !talk || !place) return null
  return {
    card: here && <TalkCard voice={voice} />,
    button: voice.settings.talk && (
      <button
        type="button"
        className={live ? `${styles.button} ${styles.live}` : styles.button}
        aria-label={live ? 'End the talk' : 'Talk'}
        aria-pressed={live}
        title={live ? 'End the talk' : 'Talk about your tasks: ask, start, tell or stop one'}
        data-shortcut="⇧⌘L"
        // The cursor stays in the words.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => talk.toggle(place)}
      >
        <Icon src={iconWave} colour={live ? 'var(--brand-ember)' : undefined} />
      </button>
    ),
  }
}

/** Talk where no message box is on the screen, like in the settings. `covered`: what lies over the chats there now. */
export function TalkAtEnd({ voice, covered }: { voice: Voice; covered: string }) {
  const { control } = voice
  const { talk } = control
  // biome-ignore lint/correctness/useExhaustiveDependencies: what comes over a chat or goes is what changes the place
  useLayoutEffect(() => control.look(), [control, covered])
  const here = useTalkPart(talk, (state) => state.talk !== null && state.place === null)
  if (!here) return null
  return (
    <div className={styles.atEnd}>
      <TalkCard voice={voice} />
    </div>
  )
}

function TalkCard({ voice }: { voice: Voice }) {
  const { talk: control } = voice.control
  const talk = useTalkPart(control, (state) => state.talk)
  if (!talk) return null
  const live = talk.phase !== 'over'
  return (
    <section className={styles.talk} aria-label="Talk">
      {live && <Head voice={voice} talk={talk} />}
      {live && <Lines talk={talk} />}
      {talk.act && <Asked key={talk.act.action.id} voice={voice} act={talk.act} live={live} muted={talk.muted} />}
      {talk.problem && (
        <Trouble
          voice={voice}
          problem={talk.problem}
          onAgain={() => control.begin()}
          onClose={() => control.dismiss()}
        />
      )}
    </section>
  )
}

/** The cursor stays in the words of the message. */
const keepsCursor = (event: { preventDefault: () => void }) => event.preventDefault()

function Head({ voice, talk }: { voice: Voice; talk: Talk }) {
  const { phase, since, muted } = talk
  const { control } = voice
  return (
    <div className={styles.head}>
      <Bars control={control} />
      <span className={styles.name}>{muted ? 'Muted' : phase === 'listening' ? 'Talking' : 'Connecting…'}</span>
      <Clock since={since} />
      <span className={styles.space} />
      <button
        type="button"
        className={muted ? `${styles.close} ${styles.muted}` : styles.close}
        aria-label={muted ? 'Unmute' : 'Mute'}
        aria-pressed={muted}
        title={
          muted ? 'It hears nothing. Press to let it hear you again.' : 'Mute: it hears nothing until you press again'
        }
        onMouseDown={keepsCursor}
        onClick={() => control.talk.mute()}
      >
        <Icon src={muted ? iconMicOff : iconMic} />
      </button>
      <button
        type="button"
        className={styles.act}
        title="End the talk. What was not done yet is not done any more."
        onMouseDown={keepsCursor}
        onClick={() => control.talk.end()}
      >
        End
      </button>
    </div>
  )
}

/** The last things that were said. */
function Lines({ talk: { lines, phase } }: { talk: Talk }) {
  const { end } = useAtEnd()
  // The end shows, which is what is said now, unless the user reads further up.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new words are what move it
  useLayoutEffect(() => void end.look(), [lines])
  return (
    <div
      ref={end.box}
      className={styles.lines}
      role="log"
      aria-label="What was said"
      onScroll={(event) => void end.scrolled(event)}
    >
      {lines.length === 0 && (
        <span className={styles.hint}>
          {phase === 'opening'
            ? 'Opening the microphone…'
            : 'Ask how your tasks go, or say what to do. What it reads of them goes to Google too.'}
        </span>
      )}
      {lines.map(({ n, who, text }) => (
        <div key={n} className={styles.line}>
          <span className={styles.who}>{who === 'user' ? 'You' : 'Gemini'}</span>
          <span className={styles.text}>{text}</span>
        </div>
      ))}
    </div>
  )
}

/** A click that comes sooner after something is on the screen was meant for what was there before. */
const READ_MS = 400

/** What Talk wants to do: the exact words, the seconds until it is done, and after that what came of it. */
function Asked({ voice, act, live, muted }: { voice: Voice; act: Act; live: boolean; muted: boolean }) {
  const { action, at } = act
  const { talk } = voice.control
  const box = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLSpanElement>(null)
  /** Since when it is on the screen, and since when the user can see it. */
  const [cameAt] = useState(() => Date.now())
  const seenAt = useRef<number | null>(null)
  const asks = action.state === 'asks'
  // The engine counts only while the user can see it, and all of the seconds again after that.
  useEffect(() => {
    if (!asks || !live || !box.current) return
    return watchSeen(box.current, words.current, (seen) => {
      seenAt.current = seen === 'hidden' ? null : (seenAt.current ?? Date.now())
      talk.answer(action.id, seen)
    })
  }, [talk, action.id, asks, live])
  const answer = (say: 'yes' | 'no', since: number | null) => {
    if (since !== null && Date.now() - since >= READ_MS) talk.answer(action.id, say)
  }
  if (!asks) return <Came voice={voice} act={act} live={live} />
  return (
    <div ref={box} className={styles.asked}>
      {action.why === null && <Ring key={at} seconds={live ? action.wait : null} at={at} muted={muted} />}
      <div className={styles.what} role="status">
        <span className={styles.about}>{aboutOf(action)}</span>
        {action.question && <span className={styles.question}>{action.question}</span>}
        <span ref={words} className={styles.words}>
          {action.words ?? 'Its agent stops working. What it did stays.'}
        </span>
        {action.why && <span className={styles.about}>{action.why}</span>}
      </div>
      {live && (
        <span className={styles.presses}>
          <button type="button" className={styles.act} onMouseDown={keepsCursor} onClick={() => answer('no', cameAt)}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.does}
            onMouseDown={keepsCursor}
            onClick={() => answer('yes', seenAt.current)}
          >
            {pressOf(action)}
          </button>
        </span>
      )}
    </div>
  )
}

const CAME = {
  done: { src: iconCheck, size: 14, colour: 'var(--status-done)' },
  cancelled: { src: iconClose, size: 12, colour: 'var(--text-quiet)' },
  failed: { src: iconProblem, size: 12, colour: 'var(--status-waiting)' },
}

/** What came of it. */
function Came({ voice, act: { action, others }, live }: { voice: Voice; act: Act; live: boolean }) {
  const { state, what, workspaceId } = action
  const icon = state === 'done' || state === 'cancelled' || state === 'failed' ? CAME[state] : null
  return (
    <div className={`${styles.asked} ${styles.came}`} role="status">
      {icon && <Icon {...icon} />}
      <span className={styles.what}>{resultOf(action, others)}</span>
      {what === 'new' && state === 'done' && workspaceId && (
        <button
          type="button"
          className={styles.act}
          onMouseDown={keepsCursor}
          onClick={() => {
            voice.onOpenTask(workspaceId)
            if (!live) voice.control.talk.dismiss()
          }}
        >
          Open
        </button>
      )}
      {state === 'failed' && !live && (
        <button type="button" className={styles.close} aria-label="Close" onClick={() => voice.control.talk.dismiss()}>
          <Icon src={iconClose} size={12} />
        </button>
      )}
    </div>
  )
}

/** The seconds until it is done. `null`: they do not count now, because a "no" would not be heard or seen in time. */
function Ring({ seconds, at, muted }: { seconds: number | null; at: number; muted: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  /** The card may have come to another place of the screen meanwhile. */
  const [begun] = useState(() => at - Date.now())
  useEffect(() => {
    if (seconds === null) return
    const timer = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(timer)
  }, [seconds])
  const left = seconds === null ? null : secondsLeft(seconds, at, now)
  return (
    <span className={styles.ring} title={left === null ? waitsFor(muted) : undefined}>
      <svg width="26" height="26" aria-hidden>
        <circle cx="13" cy="13" r="11" />
        <circle
          className={seconds === null ? undefined : styles.runs}
          style={seconds === null ? undefined : { animationDuration: `${seconds}s`, animationDelay: `${begun}ms` }}
          cx="13"
          cy="13"
          r="11"
        />
      </svg>
      {left === null ? <Icon src={iconPause} size={12} /> : <span role="timer">{left}</span>}
    </span>
  )
}
