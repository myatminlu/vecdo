import { taskParts } from '@vecdo/protocol'
import { type ReactNode, useContext } from 'react'
import iconArchive from '../assets/icon-archive-12.svg'
import { linkSays, OpensTask, saysName, useLinkedTask } from '../state/linked-tasks.ts'
import { tipOf } from '../state/named-tasks.ts'
import { Icon } from './parts.tsx'
import styles from './TaskLink.module.css'
import { TaskMark } from './TaskMark.tsx'

/**
 * The name of a task in the words of an agent, in a sentence, a list, a table or a card, as the owner asked on 2027-01-01:
 * with the mark of how it stands now, and a press brings its chat in from the right. It only shows that. Words that do not
 * say how it is called now have its name beside them. Of an id that leads to no task, or to more than one, the words stay,
 * as any others. A copy and a reply have the words as they were written, without the mark and the id.
 */
export function TaskLink({ id, words, children = words }: { id: string; words: string; children?: ReactNode }) {
  const linked = useLinkedTask(id)
  const open = useContext(OpensTask)
  if (!linked || !open) return <span>{children}</span>
  const { workspaceId, task } = linked
  const isAway = task.where.includes('Archived')
  return (
    <a
      className={styles.task}
      href={`vecdo:task/${id}`}
      draggable={false}
      title={tipOf(task)}
      aria-label={linkSays(words, linked)}
      data-task={workspaceId}
      onClick={(event) => {
        event.preventDefault()
        open(workspaceId)
      }}
    >
      <span className={styles.mark} data-copy="skip">
        <span className={styles.box}>
          {isAway ? (
            <Icon src={iconArchive} size={12} colour="var(--text-quiet)" />
          ) : (
            <TaskMark is={task.is} colour="var(--status-running)" done="var(--status-done)" says="" />
          )}
        </span>
        {'\u2060'}
      </span>
      <span className={styles.words}>{children}</span>
      {!saysName(words, task.title) && (
        <span className={styles.name} data-copy="skip">
          {task.title}
        </span>
      )}
    </a>
  )
}

/** Words as they were written, where the names of tasks in them are links. `plain` draws the words between these. */
export const withTasks = (
  text: string,
  plain: (text: string, key: string) => ReactNode = (words) => words,
): ReactNode[] =>
  taskParts(text).map((part, at) => {
    // The parts of a text never move.
    const key = `t${at}`
    return part.task ? <TaskLink key={key} id={part.task} words={part.text} /> : plain(part.text, key)
  })
