import { ago, atTime, type Project, stateOf } from '@vecdo/protocol'
import { HiddenMark } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf } from '../parts/task-marks.ts'
import { isSecondHalf } from '../parts/useMeant.ts'
import { hiddenWords } from '../shell/hiding.ts'
import type { BoxEntry } from '../shell/lead.ts'
import styles from './DecisionsPage.module.css'

/**
 * What needs the user, all of the Decision Box of the sidebar in one list with room for its words, also the older ones that
 * are folded there: what holds an agent up first. It is answered in the chat of its task, which a click opens. "Put away"
 * is for a question that they do not want to answer: its task counts as done then, and its chat still has it.
 */
export function NeedsYou({
  box,
  projects,
  onOpen,
  onPutAway,
}: {
  box: readonly BoxEntry[]
  projects: readonly Project[]
  onOpen: (workspaceId: string) => void
  onPutAway?: ((chatId: string, at: number) => void) | undefined
}) {
  if (box.length === 0)
    return (
      <p className={styles.empty}>
        Nothing needs you. A task that asks you something, or cannot go on without you, stands here until you have dealt
        with it.
      </p>
    )
  return (
    <section className={styles.group} aria-label="Needs you">
      <div className={styles.gap} />
      {box.map(({ task, task: { workspace, chat }, need, updatedAt, left }) => {
        const asked = left === undefined ? undefined : stateOf(chat).asks
        const project = projects.find(({ id }) => id === workspace.projectId)
        const since = atTime(updatedAt).replace(/^(?:at|on) /, '')
        return (
          <div key={workspace.id} className={styles.botRow}>
            <button
              type="button"
              className={styles.rowOfTwo}
              title={[chat.title, project?.name, need, `Since ${since}`].filter(Boolean).join('\n')}
              onClick={() => onOpen(workspace.id)}
            >
              <TaskMark is={left === undefined ? 'needs' : markOf(chat)} colour="var(--status-waiting)" />
              <span className={styles.twoLines}>
                <span className={styles.whatNeeds}>{chat.title}</span>
                <span className={styles.whatAsks}>
                  {need}
                  {left !== undefined && left > 1 && ` +${left - 1}`}
                </span>
              </span>
              {project && <span className={`${styles.result} ${styles.whereNeeds}`}>{project.name}</span>}
              {/* One that the user hid is here only because it needs them. */}
              <HiddenMark words={hiddenWords(task)} />
              <span className={styles.time}>{ago(updatedAt)}</span>
            </button>
            {onPutAway &&
              (asked ? (
                <button
                  type="button"
                  className={styles.remove}
                  title="Take it out of the Decision Box. It stays in the chat."
                  aria-label={`Put away what ${chat.title} asks`}
                  onClick={(event) => {
                    if (!isSecondHalf(event)) onPutAway(chat.id, asked.at)
                  }}
                >
                  Put away
                </button>
              ) : (
                <span className={styles.noRemove}>Put away</span>
              ))}
          </div>
        )
      })}
    </section>
  )
}
