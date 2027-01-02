import { latestOf } from '@vecdo/protocol'
import { dayLabel } from '../decisions/plan.ts'
import { byLatest, type Task } from '../shell/plan.ts'

// The page of a project: its tasks by day, like the Decision Box. No React here, so that tests can check it.

/** The tasks of a project by the day they last did something, the newest first, with what waits for the user. */
export function tasksByDay(tasks: Task[], now = Date.now()): { day: string; tasks: Task[] }[] {
  const days: { day: string; tasks: Task[] }[] = []
  for (const task of tasks.toSorted(byLatest)) {
    const day = dayLabel(latestOf(task.chat), now)
    const last = days.at(-1)
    if (last?.day === day) last.tasks.push(task)
    else days.push({ day, tasks: [task] })
  }
  return days
}
