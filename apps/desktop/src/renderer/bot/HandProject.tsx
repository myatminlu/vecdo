import type { Project } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { useEveryMinute } from '../state/same.ts'
import styles from './HandOver.module.css'
import { HowLongPick } from './HowLongPick.tsx'
import { type HowLong, untilOf, withLater } from './hand-overs.ts'
import { untilWord } from './plan.ts'

/**
 * What the user reads before a whole project comes under Vecdo Bot, as the owner chose it on 2026-12-23: which tasks,
 * how long, what the bot does with them and what stays theirs. For one that is handed over already, only how long.
 */
export function HandProject({
  project,
  tasks,
  kept,
  answering,
  onHand,
  onClose,
}: {
  project: Project
  /** How many tasks it has that are not archived. */
  tasks: number
  /** How many of them the user keeps for themselves until now. */
  kept: number
  /** Whether the bot answers the questions of its tasks. */
  answering: boolean
  onHand: (until: number | null) => Promise<unknown>
  onClose: () => void
}) {
  // What is signed is the time that stands there, so it moves on with the clock.
  useEveryMinute()
  const now = Date.now()
  // As it was when it opened: the word that it is handed over comes before the answer that closes the dialog.
  const [again] = useState(() => !!project.handedAt)
  // Where a time counts already, the user chooses another one: none stands there chosen as if it were that one.
  const [how, setHow] = useState<HowLong | null>(again && project.handedUntil ? null : 'open')
  const picked = <HowLongPick value={how} now={now} onChange={setHow} />
  const hand = async () => how && (await onHand(untilOf(how, now)))
  if (again) {
    return (
      <Confirm
        title={`How long does Vecdo Bot lead ${project.name}?`}
        action="Change"
        look="primary"
        ready={how !== null}
        onConfirm={hand}
        onClose={onClose}
      >
        <p>Now until {project.handedUntil ? untilWord(project.handedUntil, now) : 'you take it back'}.</p>
        {picked}
      </Confirm>
    )
  }
  const those = kept === 1 ? 'the one that you keep' : `the ${kept} that you keep`
  return (
    <Confirm
      title={`Hand ${project.name} to Vecdo Bot?`}
      action="Hand over"
      cancel="Not now"
      look="primary"
      onConfirm={hand}
      onClose={onClose}
    >
      <dl className={styles.rows}>
        <Row name="Tasks">
          {withLater(tasks)}
          {kept > 0 && `, also ${those} for yourself until now`}.
        </Row>
        <Row name="How long" wide>
          {picked}
        </Row>
        <Row name="From now on">
          {answering
            ? 'It watches them, writes to them and answers what can be undone.'
            : 'It watches them and writes to them. What they ask stays yours.'}
        </Row>
        <Row name="Stays yours">Money, passwords, sign-ins, production, releases and the main branch.</Row>
        {project.access === 'full' && (
          <Row name="Full access">
            While the bot leads them, its agents keep a guard. Docker and simulators are closed to them, and what needs
            those they ask you.
          </Row>
        )}
      </dl>
      <p>You can take it back at any time, all of it or one task alone.</p>
    </Confirm>
  )
}

function Row({ name, wide = false, children }: { name: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? styles.wideRow : styles.row}>
      <dt className={styles.name}>{name}</dt>
      <dd className={styles.text}>{children}</dd>
    </div>
  )
}
