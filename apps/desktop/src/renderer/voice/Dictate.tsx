import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import iconCheck from '../assets/icon-check-16.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconMic from '../assets/icon-mic.svg'
import { Icon } from '../parts/parts.tsx'
import { VoiceContext } from './context.ts'
import type { Box, Dictating, VoiceControl, VoiceState } from './control.ts'
import { Bars, Clock, Trouble } from './parts.tsx'
import styles from './Voice.module.css'

/** Held longer than this, letting go of the button finishes: hold it and speak, or press it, speak and press again. */
const HOLD_MS = 400

const NOTHING: VoiceState = { dictating: [], problem: null }
const NEVER = () => () => {}

/** What a composer has of the microphone. */
export interface Dictate {
  /** Over the controls, while the user speaks or when something went wrong. */
  strip: ReactNode
  /** The microphone among the controls. */
  button: ReactNode
  /** The user speaks into this composer. */
  on: boolean
  /** The user has said all, like with Enter: the words come in, and are not sent yet. */
  finish: () => void
}

/**
 * The microphone of a composer. `draft`: what the words of this composer are kept under, so that what was said arrives
 * there when the composer shows another chat meanwhile. `null` when the user has none, or turned it off.
 */
export function useDictate({
  draft,
  put,
  keep,
  focus,
  element,
}: {
  draft: string | null
  put: (words: string) => void
  keep: ((words: string) => void) | null
  focus: () => void
  element: () => HTMLElement | null
}): Dictate | null {
  const voice = useContext(VoiceContext)
  const control = voice?.control ?? null
  const state = useSyncExternalStore(control?.subscribe ?? NEVER, control?.state ?? (() => NOTHING))
  const latest = useRef({ put, keep, focus, element })
  latest.current = { put, keep, focus, element }
  const [box, setBox] = useState<Box | null>(null)
  // Another draft is another box, also in the same place of the screen. What was said for the one before goes there.
  useEffect(() => {
    if (!control) return
    const { keep: kept } = latest.current
    const made: Box = {
      ...{ put: (words) => latest.current.put(words), keep: draft === null ? null : kept },
      ...{ focus: () => latest.current.focus(), element: () => latest.current.element() },
    }
    setBox(made)
    const leave = control.enter(made)
    return () => {
      setBox(null)
      leave()
    }
  }, [control, draft])
  if (!voice || !box || !voice.settings.dictate) return null
  const dictating = state.dictating.findLast((one) => one.box === box) ?? null
  const problem = state.problem?.box === box ? state.problem : null
  return {
    on: dictating !== null,
    finish: () => voice.control.finish(box),
    strip: dictating ? (
      <Strip control={voice.control} dictating={dictating} />
    ) : problem ? (
      <Trouble
        voice={voice}
        problem={problem}
        onAgain={() => voice.control.dictate(box)}
        onClose={() => voice.control.dismiss()}
      />
    ) : null,
    // Once the user finished, the next press begins the next thing, also while the last words still come.
    button: (
      <DictateButton control={voice.control} box={box} live={dictating !== null && dictating.phase !== 'finishing'} />
    ),
  }
}

function DictateButton({ control, box, live }: { control: VoiceControl; box: Box; live: boolean }) {
  /** The press that began it, or that will finish it. */
  const press = useRef<{ at: number; began: boolean } | null>(null)
  return (
    <button
      type="button"
      className={live ? `${styles.button} ${styles.live}` : styles.button}
      aria-label={live ? 'Finish dictating' : 'Dictate'}
      aria-pressed={live}
      title={live ? 'Finish. The words go into the message.' : 'Dictate: speak, and it becomes text. You send it.'}
      data-shortcut="⇧⌘M"
      // The cursor stays in the words, where the new ones go.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        // Letting go counts wherever the pointer is then.
        event.currentTarget.setPointerCapture(event.pointerId)
        press.current = { at: event.timeStamp, began: !live }
        if (!live) control.dictate(box)
      }}
      onPointerUp={(event) => {
        const { at, began } = press.current ?? { at: 0, began: true }
        if (press.current && (!began || event.timeStamp - at > HOLD_MS)) control.finish(box)
        press.current = null
      }}
      onPointerCancel={() => {
        press.current = null
      }}
      // With the keyboard, or by a screen reader.
      onClick={(event) => event.detail === 0 && control.toggle(box)}
    >
      <Icon src={iconMic} colour={live ? 'var(--brand-ember)' : undefined} />
    </button>
  )
}

/** What is heard while the user speaks. */
function Strip({ control, dictating }: { control: VoiceControl; dictating: Dictating }) {
  const { box, phase, heard, since } = dictating
  const words = useRef<HTMLSpanElement>(null)
  // The end of a long sentence shows, which is what was just said.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new words are what move it
  useLayoutEffect(() => {
    if (words.current) words.current.scrollLeft = words.current.scrollWidth
  }, [heard])
  const finishing = phase === 'finishing'
  const waits = phase === 'opening' ? 'Opening the microphone…' : finishing ? '' : 'Listening…'
  return (
    // The cursor stays in the words, where the new ones go.
    <fieldset className={styles.strip} aria-label="Dictating" onMouseDown={(event) => event.preventDefault()}>
      <Bars control={control} />
      <span ref={words} className={heard ? styles.heard : `${styles.heard} ${styles.waits}`}>
        {heard || waits}
      </span>
      {finishing ? <span className={styles.time}>Writing it…</span> : <Clock since={since} />}
      <button type="button" className={styles.act} title="Throw away what you said" onClick={() => control.cancel(box)}>
        <Icon src={iconClose} size={12} colour="currentColor" />
        <span className={styles.actName}>Cancel</span>
      </button>
      {!finishing && (
        <button
          type="button"
          className={styles.act}
          title="The words go into the message. You send it."
          onClick={() => control.finish(box)}
        >
          <Icon src={iconCheck} size={14} colour="currentColor" />
          <span className={styles.actName}>Done</span>
        </button>
      )}
    </fieldset>
  )
}
