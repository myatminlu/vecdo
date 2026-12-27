import type { Project } from '@vecdo/protocol'
import { useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { useEveryMinute } from '../state/same.ts'
import { HandRow, HandRows } from './HandRows.tsx'
import { useHowLong } from './HowLongPick.tsx'
import { type HowLong, withLater } from './hand-overs.ts'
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
  const [first] = useState<HowLong | null>(() => (again && project.handedUntil ? null : 'open'))
  const { until, picker } = useHowLong(first, now)
  const hand = async () => until !== undefined && (await onHand(until))
  if (again) {
    return (
      <Confirm
        title={`How long does Vecdo Bot lead ${project.name}?`}
        action="Change"
        look="primary"
        ready={until !== undefined}
        onConfirm={hand}
        onClose={onClose}
      >
        <p>Now until {project.handedUntil ? untilWord(project.handedUntil, now) : 'you take it back'}.</p>
        {picker}
      </Confirm>
    )
  }
  return (
    <Confirm
      title={`Hand ${project.name} to Vecdo Bot?`}
      action="Hand over"
      cancel="Not now"
      look="primary"
      ready={until !== undefined}
      onConfirm={hand}
      onClose={onClose}
    >
      <HandRows picked={picker} answering={answering} full={project.access === 'full'}>
        <HandRow name="Tasks">{withLater(tasks, kept)}.</HandRow>
      </HandRows>
      <p>You can take it back at any time, all of it or one task alone.</p>
    </Confirm>
  )
}
