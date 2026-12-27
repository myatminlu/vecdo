import type { ChatEvent } from '@vecdo/protocol'
import { useContext } from 'react'
import { Button } from '../parts/parts.tsx'
import { HandOvers } from './hand-overs.ts'
import styles from './LearnedLine.module.css'
import { useSaying } from './LearnedLine.tsx'

type Said = Extract<ChatEvent['event'], { type: 'handed' }>

/**
 * In the chat of Vecdo Bot, about what the user handed over: that its time is over, what happened since the last summary
 * while they were not asked, or, every seven days, which whole projects it still leads because they have no end. Each of
 * those can be taken back here, as long as it is handed over. What is said of everything at once is an `EverythingLine`.
 */
export function HandedLine({
  did,
  text,
  projectIds,
  last,
}: Pick<Said, 'did' | 'text' | 'projectIds'> & {
  /** Those of its projects that no later line is about. */
  last: readonly string[]
}) {
  const here = useContext(HandOvers)
  const projects = did === 'week' && here ? projectIds.flatMap((id) => here.project(id) ?? []) : []
  const still = projects.filter(({ led }) => led)
  const over = did === 'week' && here && still.length === 0
  return (
    <div className={styles.line}>
      <span className={styles.chip}>{did === 'day' ? 'summary' : did === 'left' ? 'left out' : 'handed over'}</span>
      <span className={styles.words}>
        {text}
        {over && (
          <span className={styles.state}>
            {` Not any more: ${projectIds.length > 1 ? 'they are' : 'it is'} yours again.`}
          </span>
        )}
      </span>
      {still
        .filter(({ id }) => last.includes(id))
        .map(({ id, name }) => (
          <TakeProjectBack key={id} projectId={id} label={projectIds.length > 1 ? `Take back ${name}` : 'Take back'} />
        ))}
    </div>
  )
}

/** All tasks of the project are the user's again, at once. They work on. */
function TakeProjectBack({ projectId, label }: { projectId: string; label: string }) {
  const here = useContext(HandOvers)
  const { busy, problem, say } = useSaying()
  if (!here) return null
  return (
    <span className={styles.back} data-copy="skip">
      <Button
        look="ghost"
        disabled={busy}
        title={problem ?? 'All its tasks are yours again, and work on as your own.'}
        onClick={() => say(() => here.handProject(projectId, false))}
      >
        {problem ? 'Try again' : label}
      </Button>
    </span>
  )
}
