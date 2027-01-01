import { TaskMark } from '../parts/TaskMark.tsx'
import styles from './NeedsLine.module.css'

/** What needs the user, for the one line that there is room for. */
export interface Needs {
  /** How many tasks need them, as in the Decision Box of the sidebar. */
  count: number
  /** The title of the first one of these on the Board (`firstNeed`). */
  first: string
}

/**
 * Right above the message box of Vecdo Bot: how many tasks need the user, and which one is the first. All that these ask
 * stands beside the chat since 2026-12-30 and no more in it, so this line sees to it that nobody misses them: it is there as
 * long as one needs them, also while that list is closed or folded. A press shows them there.
 */
export const NeedsLine = ({ needs, onSee }: { needs: Needs | null; onSee: () => void }) => (
  <div className={styles.needs} role="status">
    {needs && (
      <button type="button" className={styles.line} title="Show them beside the chat" onClick={onSee}>
        <TaskMark is="needs" colour="var(--status-waiting)" says="" />
        <span className={styles.count}>{needs.count === 1 ? '1 task needs you' : `${needs.count} tasks need you`}</span>
        <span className={styles.first}>{needs.first}</span>
        <span className={styles.see}>See</span>
      </button>
    )}
  </div>
)
