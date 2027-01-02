import type { DoneAsking } from '@vecdo/protocol'
import { useRef } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { standsWords } from '../parts/task-marks.ts'
import list from '../selection/dialogs.module.css'
import { TaskLine } from '../selection/dialogs.tsx'
import type { Task } from '../shell/plan.ts'
import styles from './DoneDialog.module.css'
import { type ToldOf, toldOf } from './plan.ts'
import { answersMean, answersOf, belowWords, dialogTitle, endsWords } from './words.ts'

/**
 * Before tasks are marked as done in which something runs, or whose own tasks are not done: what ends, what goes on, and
 * the two answers. A task in which nothing runs never asks, because an Undo brings all of it back.
 *
 * The keys start on the way out: the press that opened it can be followed by an Enter that was meant for something else.
 */
export function DoneDialog({
  asking,
  tasks,
  onAll,
  onLess,
  onClose,
}: {
  asking: DoneAsking
  tasks: readonly Task[]
  onAll: () => Promise<void>
  /** The other answer, where there is one. */
  onLess: (() => void) | null
  /** `answered`: with one of the answers, and not because they want none of it. */
  onClose: (answered: boolean) => void
}) {
  const told = toldOf(asking, tasks)
  const { chosen, runs, below } = told
  const answers = answersOf(told)
  const answered = useRef(false)
  const line = ({ task, ends }: ToldOf) => (
    <TaskLine key={task.chat.id} task={task}>
      {ends.length > 0 ? (
        ends.map((what) => (
          <div key={what} className={list.about}>
            {what}
          </div>
        ))
      ) : (
        <div className={list.about}>{standsWords(task.chat)}</div>
      )}
    </TaskLine>
  )
  return (
    <Confirm
      title={dialogTitle(told)}
      look="primary"
      enter="cancel"
      action={answers.all}
      onConfirm={async () => {
        await onAll()
        answered.current = true
      }}
      says={JSON.stringify(asking.asks)}
      other={
        onLess
          ? {
              label: answers.less,
              onClick: () => {
                answered.current = true
                onLess()
              },
            }
          : undefined
      }
      onClose={() => onClose(answered.current)}
    >
      {runs.length > 0 && (
        <>
          <p>{endsWords(told)}</p>
          {chosen.length === 1 ? (
            <ul className={styles.ends}>
              {runs.flatMap(({ ends }) => ends.map((what) => <li key={what}>{what}</li>))}
            </ul>
          ) : (
            <ul className={list.tasks}>{runs.map(line)}</ul>
          )}
        </>
      )}
      {below.length > 0 && (
        <>
          <p>{belowWords(told)}</p>
          <ul className={list.tasks}>{below.map(line)}</ul>
        </>
      )}
      {onLess && <p>{answersMean(told)}</p>}
      <p>What was done so far stays as it is.</p>
    </Confirm>
  )
}
