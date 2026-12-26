import { GOES_ON_SOON, waitsForUser } from '@vecdo/protocol'
import { dayLabel } from '../decisions/plan.ts'
import type { Task } from '../shell/plan.ts'

// The page of a project: its tasks by day, like the Decision Box. No React here, so that tests can check it.

/** The tasks of a project by the day they last did something, the newest first, with what waits for the user. */
export function tasksByDay(tasks: Task[], now = Date.now()): { day: string; tasks: Task[] }[] {
  const days: { day: string; tasks: Task[] }[] = []
  for (const task of tasks.toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt)) {
    const day = dayLabel(task.chat.updatedAt, now)
    const last = days.at(-1)
    if (last?.day === day) last.tasks.push(task)
    else days.push({ day, tasks: [task] })
  }
  return days
}

/** What a task does now, for its row: like the dots of the sidebar, in words. */
export function stateOf(task: Task): { text: string; tone: 'waiting' | 'running' | 'failed' | 'quiet' } {
  const { status } = task.chat
  if (waitsForUser(task.chat)) return { text: 'Waits for you', tone: 'waiting' }
  if (task.chat.lined) return { text: GOES_ON_SOON, tone: 'quiet' }
  if (status === 'running') return { text: 'Working', tone: 'running' }
  if (status === 'failed') return { text: 'Stopped by a problem', tone: 'failed' }
  if (status === 'stopped') return { text: 'Stopped', tone: 'quiet' }
  if (status === 'interrupted') return { text: 'Interrupted', tone: 'quiet' }
  if (status === 'paused') return { text: 'Paused', tone: 'waiting' }
  return { text: '', tone: 'quiet' }
}
