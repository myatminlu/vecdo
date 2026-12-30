import type { ServiceState } from '@vecdo/protocol'
import { useState } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconClock from '../assets/icon-clock-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconSkipped from '../assets/icon-skipped-12.svg'
import { StillV } from '../parts/PixelV.tsx'
import { Icon } from '../parts/parts.tsx'
import styles from './DockerLine.module.css'
import type { DockerNote } from './transcript.ts'

/** What its icon says to a screen reader. */
const SAYS: Record<ServiceState, string> = { waits: 'Waiting', runs: 'Under way', ready: 'Ready', lacks: 'Missing' }

function Mark({ state }: { state: ServiceState }) {
  if (state === 'runs') return <span className={styles.runs} role="img" aria-label={SAYS.runs} />
  const [icon, colour] =
    state === 'ready'
      ? [iconDone, 'var(--status-done)']
      : [state === 'waits' ? iconClock : iconSkipped, 'var(--status-waiting)']
  return (
    <span role="img" aria-label={SAYS[state]}>
      <Icon src={icon} size={12} colour={colour} />
    </span>
  )
}

/**
 * How it is with the Docker that a turn waits for: one line, which changes in its place, with an icon in the colour of
 * its state and a few words, as the owner wants it since 2026-12-30. All that Vecdo said of it shows while the mouse is
 * on the line, and what these words do not say under it once it is opened, also with the keyboard.
 */
export function DockerLine({ note: { state, line, text, over } }: { note: DockerNote }) {
  const [open, setOpen] = useState(false)
  const said = text.split('\n')
  const more = said.filter((one) => one !== `${line}.`).join('\n')
  const mark = <span className={styles.icon}>{over ? <StillV /> : <Mark state={state} />}</span>
  if (!more) {
    return (
      <div className={styles.head} data-copy-text={text}>
        {mark}
        <span className={styles.words}>{line}</span>
        <span className={styles.rule} />
      </div>
    )
  }
  return (
    <div className={styles.block} data-copy-text={text}>
      <button
        type="button"
        className={styles.head}
        aria-expanded={open}
        title={open ? undefined : text}
        onClick={() => setOpen(!open)}
      >
        {mark}
        <span className={open ? styles.words : styles.few}>{line}</span>
        <span className={open ? styles.chevronOpen : styles.chevron}>
          <Icon src={iconChevronRight} size={12} />
        </span>
        <span className={styles.rule} />
      </button>
      {open && <div className={styles.more}>{more}</div>}
    </div>
  )
}
