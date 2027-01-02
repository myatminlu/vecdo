import type { PullIs, TaskPull } from '@vecdo/protocol'
import { bridge } from '../engine.ts'
import { pullTip, pullWords, useAsked, useLinkedPull } from '../state/pulls.ts'
import styles from './Pull.module.css'

/** Two points on a line, from which each kind of pull request goes on in its own way. */
const LINE = 'M3 1.4a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8zM3 7.8a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z'
const END = 'M9 7.8a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z'

/** A shape of its own for each, so that nobody has to tell them by the colour. */
const SHAPES: Record<PullIs | 'unknown', string> = {
  unknown: 'M6 1.6a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 0 0 0-8.8z',
  draft: `${LINE}M3 6v.01${END}M9 1.9v.01M9 4.2v.01M9 6.2v.01`,
  none: `${LINE}M3 4.2v3.6${END}M9 7.8V4.4q0-1.6-1.6-1.6H6M7.3 1.4 5.9 2.8l1.4 1.4`,
  running: 'M10.2 6A4.2 4.2 0 1 1 8.8 2.9M10.3 1.4v2.4H7.9',
  green: 'M2.5 6.3 5 8.6l4.5-5',
  red: 'M6 1.6a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 0 0 0-8.8zM6 3.7v2.7M6 8.2v.01',
  conflicts: 'M6 1.7 10.9 10.1H1.1zM6 4.9v2.2M6 8.5v.01',
  merged: `${LINE}M3 4.2v3.6M9.2 5.2a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8zM3 4.2c0 1.6 1.8 2.4 4.8 2.4`,
  closed: 'M9.2 2.8 2.8 9.2M2.8 2.8l6.4 6.4',
}

type Shown = Pick<TaskPull, 'is' | 'asOf'> | null

const lookOf = (pull: Shown) => ({
  'data-is': pull?.is ?? ('unknown' as const),
  'data-old': pull?.asOf === undefined ? undefined : '',
})

/**
 * How a pull request stands, the same mark wherever one shows: a shape and a colour and never a word, which would take
 * the room of what stands beside it, as the owner asked on 2026-12-30. What it means is in the tip of what holds it and
 * for who hears the screen (`pullWords`), or in `label` where nothing else says it. Without its colour it is what GitHub
 * said a while ago, and may be otherwise now. `null`: Vecdo does not know how it is.
 */
export function PullMark({
  pull,
  size = 12,
  inWords = false,
  label,
}: {
  pull: Shown
  size?: number
  /** It stands in a sentence, before a number or words, and is as large as these, whatever `size` says. */
  inWords?: boolean
  label?: string
}) {
  const look = lookOf(pull)
  return (
    <svg
      className={inWords ? styles.inWords : styles.mark}
      {...look}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={SHAPES[look['data-is']]} />
    </svg>
  )
}

/** Opens the page of a pull request in the browser of the user, by the address that GitHub gave. */
export function openPull(url: string): void {
  if (bridge) void bridge.open(url)
  else window.open(url, '_blank', 'noopener')
}

/**
 * A pull request as its number, like "#12", with its mark: the same one in a chat, in a list and beside a task. It opens
 * the page of that on GitHub. `copied`: what a copy of the text around it has in its place.
 */
export function PullChip({ url, number, copied }: { url: string; number: number; copied?: string }) {
  const pull = useLinkedPull(url) ?? { number, now: null }
  const [at, asked] = useAsked()
  return (
    <a
      className={styles.chip}
      {...lookOf(pull.now)}
      href={url}
      title={pullTip(pull, url, at)}
      aria-label={pullWords(pull, at)}
      data-copy-text={copied}
      onPointerEnter={asked}
      onFocus={asked}
      onClick={(event) => {
        event.preventDefault()
        openPull(url)
      }}
    >
      <PullMark pull={pull.now} inWords />#{number}
    </a>
  )
}

/**
 * The same where it stands on something that is pressed itself, like a card of the Board, whose words name it: it opens
 * nothing.
 */
export function PullTag({ pull }: { pull: TaskPull }) {
  const [at, asked] = useAsked()
  return (
    <span
      className={styles.tag}
      {...lookOf(pull)}
      title={pullTip({ number: pull.number, now: pull }, pull.url, at)}
      onPointerEnter={asked}
    >
      <PullMark pull={pull} inWords />#{pull.number}
    </span>
  )
}
