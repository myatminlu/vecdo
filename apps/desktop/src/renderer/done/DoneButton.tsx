import { MARK_DONE } from '@vecdo/protocol'
import { type MouseEvent, useContext } from 'react'
import iconEnough from '../assets/icon-enough.svg'
import { Button, Icon } from '../parts/parts.tsx'
import type { Task } from '../shell/plan.ts'
import styles from './DoneButton.module.css'
import { canMark, doneMeans } from './plan.ts'
import { type MarkHow, MarksDone } from './useMarkDone.tsx'

export interface Look extends Pick<MarkHow, 'here'> {
  /**
   * Hears the press. What it gives is called once the task is marked, like to give the keys to something else than a button
   * that is gone.
   */
  onPress?: (() => () => void) | undefined
  /** `icon`: only the check in its circle, for a row or another place without room for words. */
  look?: 'words' | 'icon'
  /** Another look for one with `icon`, like that of the other buttons of its row. */
  className?: string | undefined
}

/**
 * Marks a task as done, the same wherever a task is shown: nothing goes on there and nothing is asked any more, no agent
 * starts for it, and the window says so with Undo. Where something runs in it, or its own tasks are not done, it asks once
 * first. It is there only where that means something (`canMark`), so whoever shows a task puts it there without a rule of
 * their own, and a list whose rows come and go puts one `useMeant` on the part that has them.
 */
export function DoneButton({ task, ...look }: { task: Task } & Look) {
  return canMark(task) ? <MarkDone chatId={task.chat.id} title={task.chat.title} {...look} /> : null
}

/** The same for a place that knows by itself that it means something there, like the last answer of a chat. */
export function MarkDone({
  chatId,
  title,
  look = 'words',
  className,
  here = false,
  onPress,
}: { chatId: string; title: string } & Look) {
  const marks = useContext(MarksDone)
  if (!marks) return null
  const busy = marks.busy.has(chatId)
  const button = {
    // In its own chat nobody has to hear which one it is.
    'aria-label': here ? MARK_DONE : `Mark “${title}” as done`,
    // Never off meanwhile, which would take the keys from it: a second press asks for nothing (`useMarkDone`).
    'aria-busy': busy || undefined,
    title: look === 'icon' ? `${MARK_DONE}\n${doneMeans()}` : doneMeans(),
    onClick: (event: MouseEvent) => marks.press(chatId, event, { here, onMarked: onPress?.() }),
  }
  if (look === 'icon')
    return (
      <button type="button" className={className ?? styles.icon} {...button}>
        <Icon src={iconEnough} />
      </button>
    )
  return (
    <Button look="secondary" {...button}>
      <span className={styles.words}>
        <Icon src={iconEnough} colour="var(--text-soft)" />
        {MARK_DONE}
      </span>
    </Button>
  )
}
